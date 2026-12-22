import asyncio
import json
import logging
from collections import OrderedDict, deque
from contextlib import suppress
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path

from PIL import Image
from sqlalchemy.orm import sessionmaker

from ..ai.provider import ImageResult, Provider
from ..db import RUNNING, GenerationJob, Story, Turn, TurnBeat, now
from ..errors import failure_message
from ..paths import media_dir, media_file
from ..schemas import BeatDetail, ImageRequest, JobDetail, StoryContext, StorySettings
from .context_engine import merge_context
from .story_service import require, timeline

TERMINAL = {"job_completed", "job_failed", "job_cancelled"}
logger = logging.getLogger("novelu.orchestrator")


@dataclass
class Stream:
    events: deque = field(default_factory=lambda: deque(maxlen=2048))
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    sequence: int = 0


class JobEventBus:
    """Single event-loop publisher. Each subscriber has its own replay cursor."""

    def __init__(self):
        self.streams: dict[str, Stream] = {}
        self.finished = OrderedDict()

    def publish(self, job_id: str, name: str, data: dict):
        stream = self.streams.setdefault(job_id, Stream())
        stream.sequence += 1
        body = json.dumps({"job_id": job_id, **data}, ensure_ascii=False)
        stream.events.append((stream.sequence, name, body))
        stream.changed.set()
        stream.changed = asyncio.Event()
        if name in TERMINAL:
            self.finished[job_id] = None
            if len(self.finished) > 128:
                oldest, _ = self.finished.popitem(last=False)
                self.streams.pop(oldest, None)

    def subscribe(self, job: JobDetail, cursor=0):
        if job.id not in self.streams:
            # A previous connection may have used a higher sequence before restart.
            cursor = 0
            state = job.model_dump(mode="json")
            self.publish(job.id, "job_state", state)
            if job.status not in RUNNING:
                self.publish(job.id, "job_" + job.status, state)
        return self._read(self.streams[job.id], cursor)

    async def _read(self, stream: Stream, cursor: int):
        while True:
            signal = stream.changed
            for seq, name, body in list(stream.events):
                if seq > cursor:
                    yield f"id: {seq}\nevent: {name}\ndata: {body}\n\n"
                    cursor = seq
                if name in TERMINAL:
                    return
            try:
                await asyncio.wait_for(signal.wait(), 15)
            except TimeoutError:
                yield ": keep-alive\n\n"


def save_image(directory: Path, job_id: str, result: ImageResult) -> str:
    with Image.open(BytesIO(result.data), formats=["PNG", "JPEG"]) as image:
        extension = ".jpg" if image.format == "JPEG" else ".png"
        result.metadata.update(width=image.width, height=image.height)
        image.verify()
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / (job_id + extension)
    target.write_bytes(result.data)
    return target.name


class Orchestrator:
    def __init__(self, sessions: sessionmaker, provider: Provider, data_dir: Path):
        self.sessions = sessions
        self.provider = provider
        self.data_dir = data_dir
        self.bus = JobEventBus()
        self.tasks: dict[str, asyncio.Task] = {}

    def start(self, job: GenerationJob, options: ImageRequest | None = None):
        self.bus.publish(job.id, "job_state", JobDetail.model_validate(job).model_dump(mode="json"))
        task = asyncio.create_task(self._run(job.id, options))
        self.tasks[job.id] = task
        task.add_done_callback(lambda _: self.tasks.pop(job.id, None))

    async def cancel(self, job_id: str):
        task = self.tasks.get(job_id)
        if task and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            # A task cancelled before its first instruction never enters _run.
            self._stop(job_id, "cancelled", None)

    async def close(self):
        await asyncio.gather(*(self.cancel(key) for key in list(self.tasks)))

    def _stop(self, job_id: str, status: str, error: str | None):
        with self.sessions.begin() as db:
            job = db.get(GenerationJob, job_id)
            if not job or job.status not in RUNNING:
                return
            failed_stage = job.stage
            turn = require(db, Turn, job.turn_id)
            job.status = job.stage = status
            job.error = error
            if failed_stage == "image" or not turn.image_path:
                turn.image_status = status
            elif turn.image_path:
                turn.image_status = "completed"
            if turn.beats and turn.image_status == "completed":
                turn.status = "completed"
            elif turn.beats:
                turn.status = "partial_failed"
            else:
                turn.status = status
            user_input = turn.user_input
        self.bus.publish(
            job_id,
            "job_" + status,
            {"turn_id": turn.id, "status": status, "error": error, "user_input": user_input},
        )

    def _progress(self, job_id: str, data: dict):
        with self.sessions.begin() as db:
            job = db.get(GenerationJob, job_id)
            if not job or job.status not in RUNNING:
                return
            job.progress = data
        self.bus.publish(job_id, "image_progress", {"turn_id": job.turn_id, **data})

    async def _scene(self, job_id: str, settings: StorySettings):
        with self.sessions.begin() as db:
            job = require(db, GenerationJob, job_id)
            job.status = "generating"
            job.stage = "llm"
            turn = require(db, Turn, job.turn_id)
            parent = require(db, Turn, turn.parent_turn_id)
            context = StoryContext.model_validate(turn.context_snapshot or parent.context_snapshot)
            history = [
                {
                    "summary": t.summary,
                    "beats": [
                        BeatDetail.model_validate(b).model_dump(
                            exclude={"id", "turn_id", "order_index"}
                        )
                        for b in t.beats
                    ],
                }
                for t in timeline(db, parent.id, 3)
            ]
        self.bus.publish(job_id, "stage_changed", {"turn_id": turn.id, "stage": "llm"})
        scene = await self.provider.generate_scene(
            context,
            turn.user_input,
            turn.is_auto_continue,
            history,
            settings,
            on_delta=lambda delta: self.bus.publish(
                job_id, "llm_delta", {"turn_id": turn.id, "delta": delta}
            ),
        )
        snapshot, diff = merge_context(context, scene.context_diff, scene.beats)
        with self.sessions.begin() as db:
            turn = require(db, Turn, job.turn_id)
            turn.summary = scene.summary
            turn.image_prompt = scene.image_prompt
            turn.negative_prompt = scene.negative_prompt
            turn.context_snapshot = snapshot.model_dump()
            turn.context_diff = [change.model_dump() for change in diff]
            turn.beats.clear()
            db.flush()
            turn.beats = [
                TurnBeat(order_index=i, **beat.model_dump()) for i, beat in enumerate(scene.beats)
            ]
            db.flush()
            beats = [BeatDetail.model_validate(b).model_dump() for b in turn.beats]
        self.bus.publish(
            job_id,
            "llm_scene_ready",
            {
                "turn_id": turn.id,
                "summary": turn.summary,
                "beats": beats,
                "context_diff": turn.context_diff,
                "context_warning": None
                if "context_diff" in scene.model_fields_set
                else "컨텍스트 변경을 확인하지 못해 이전 설정을 유지했습니다.",
                "image_prompt": turn.image_prompt,
            },
        )

    async def _run(self, job_id: str, options: ImageRequest | None):
        try:
            with self.sessions() as db:
                job = require(db, GenerationJob, job_id)
                story = require(db, Story, job.story_id)
                settings = StorySettings.model_validate(story.settings)
                image_only = job.job_type == "image"
            if not image_only:
                await self._scene(job_id, settings)
            if options:
                settings = settings.model_copy(
                    update=options.model_dump(
                        exclude_none=True, exclude={"image_prompt", "negative_prompt"}
                    )
                )
            with self.sessions.begin() as db:
                job = require(db, GenerationJob, job_id)
                job.status = "generating"
                job.stage = "image"
                turn = require(db, Turn, job.turn_id)
                turn.image_status = "generating"
            self.bus.publish(job_id, "stage_changed", {"turn_id": turn.id, "stage": "image"})
            result = await self.provider.generate_image(
                turn.image_prompt,
                turn.negative_prompt,
                settings,
                lambda data: self._progress(job_id, data),
            )
            directory = media_dir(self.data_dir, turn.story_id)
            filename = save_image(directory, job_id, result)
            try:
                with self.sessions.begin() as db:
                    job = require(db, GenerationJob, job_id)
                    turn = require(db, Turn, job.turn_id)
                    old = turn.image_path
                    turn.image_path = filename
                    turn.image_meta = result.metadata
                    turn.status = turn.image_status = "completed"
                    job.status = job.stage = "completed"
                    require(db, Story, turn.story_id).updated_at = now()
            except Exception:
                (directory / filename).unlink(missing_ok=True)
                raise
            self.bus.publish(
                job_id,
                "image_ready",
                {"turn_id": turn.id, "image_url": turn.image_url, "image_meta": turn.image_meta},
            )
            self.bus.publish(job_id, "job_completed", {"turn_id": turn.id, "status": job.status})
            if old:
                with suppress(OSError):
                    media_file(self.data_dir, turn.story_id, old).unlink(missing_ok=True)
        except asyncio.CancelledError:
            self._stop(job_id, "cancelled", None)
            raise
        except Exception as exc:  # noqa: BLE001 - persist a terminal state for every background failure
            logger.error("Job %s failed: %s: %s", job_id, type(exc).__name__, exc)
            self._stop(job_id, "failed", failure_message(exc))
