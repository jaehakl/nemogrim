import asyncio
import json
import logging
import re
import sys
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import asdict, dataclass, field
from functools import cached_property
from typing import Any

from aiortc import RTCConfiguration
from gpstation_master import (
    GpStationClient,
    GpStationError,
    GpStationJobSession,
    GpStationTransportError,
    JobEvent,
    parse_rtc_ice_servers_json,
)
from httpx import HTTPError
from pydantic import BaseModel, ValidationError

from ..errors import ProviderError, failure_message
from ..schemas import (
    ImageOptions,
    QuickStartDraft,
    QuickStartRequest,
    Scene,
    SlotName,
    StoryContext,
    StorySettings,
)
from ..settings import Settings
from .prompts import draft_prompt, scene_prompt
from .provider import Delta, ImageResult, Progress, dimensions

logger = logging.getLogger("uvicorn.error.gpstation")


@dataclass
class Slot:
    resources: dict
    timeout: float
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    session: GpStationJobSession | None = None
    job_id: str | None = None
    last_used_at: float | None = None
    busy: bool = False
    model_last_used: str | None = None
    error: str | None = None
    progress: Progress | None = None
    delta: Delta | None = None

    @cached_property
    def session_event(self):
        # The SDK compares callbacks by identity when dispatching warm calls.
        return self.on_event

    def on_event(self, event: JobEvent):
        if (
            self.progress
            and event.type == "ai.qwen_image.progress"
            and isinstance(event.payload, dict)
        ):
            self.progress(
                {
                    k: event.payload[k]
                    for k in ("phase", "step", "total_steps", "elapsed_ms")
                    if k in event.payload
                }
            )
        elif self.delta and event.type == "ai.chat.delta" and isinstance(event.payload, dict):
            chunk = event.payload.get("delta")
            if isinstance(chunk, str) and chunk:
                self.delta(chunk)

    def status(self):
        return {
            "job_id": self.job_id,
            "busy": self.busy,
            "last_used_at": self.last_used_at,
            "model_last_used": self.model_last_used,
            "error": self.error,
            "open": self.session is not None and not self.session.closed,
            "resources": self.resources,
        }


def parse_output[T: BaseModel](payload: Any, schema: type[T], *, salvage_scene=False) -> T:
    if isinstance(payload, dict):
        for key in ("answer", "text", "content", "response", "output", "result", "json"):
            if key in payload and payload[key] is not None:
                payload = payload[key]
                break
    if isinstance(payload, str):
        payload = re.sub(r"<think>.*?</think>", "", payload, flags=re.DOTALL)
        payload = re.sub(r"<\|channel>thought.*?<channel\|>", "", payload, flags=re.DOTALL)
        start, end = payload.find("{"), payload.rfind("}")
        if 0 <= start < end:
            payload = payload[start : end + 1]
        payload = json.loads(payload)
    try:
        return schema.model_validate(payload)
    except ValidationError:
        if (
            salvage_scene
            and schema is Scene
            and isinstance(payload, dict)
            and "context_diff" in payload
        ):
            return schema.model_validate({k: v for k, v in payload.items() if k != "context_diff"})
        raise


def choose_model(catalog: dict, image: bool) -> str:
    default = (catalog.get("default_model") or "").strip()
    if default:
        return default
    names = [m["name"] for m in catalog["models"]]
    patterns = ["qwenimage21"] if image else ["qwen", "gemma4"]
    for pattern in patterns:
        for name in names:
            if pattern in re.sub(r"[^a-z0-9]", "", name.lower()):
                return name
    return names[0] if names else ""


def connection_lost(exc: Exception) -> bool:
    return isinstance(exc, (ConnectionError, GpStationTransportError)) or any(
        term in str(exc).lower()
        for term in (
            "closed",
            "disconnected",
            "connection lost",
            "connection reset",
            "data channel is",
            "connection failed",
        )
    )


class GpStationProvider:
    health_ttl_seconds = 30.0

    def __init__(self, settings: Settings, client: GpStationClient | None = None):
        self.settings = settings
        self.client = client
        self.slots = {
            "llm": Slot(settings.llm_resources, settings.llm_timeout_seconds),
            "image": Slot(settings.image_resources, settings.image_timeout_seconds),
        }
        self.catalog = None
        self.catalog_lock = asyncio.Lock()
        self._health_lock = asyncio.Lock()
        self._health_cache: dict | None = None
        self._health_expires_at = 0.0
        self._prewarm_task: asyncio.Task | None = None
        self.reaper: asyncio.Task | None = None

    def _client(self) -> GpStationClient:
        if self.client is None:
            s = self.settings
            if not s.gpstation_configured:
                raise ProviderError("GPStation API 주소와 토큰을 설정하세요.")
            rtc = None
            if s.rtc_ice_servers_json:
                rtc = RTCConfiguration(
                    iceServers=parse_rtc_ice_servers_json(s.rtc_ice_servers_json)
                )
            self.client = GpStationClient(
                s.gpstation_api_url, s.gpstation_api_token, rtc_configuration=rtc
            )
        if self._prewarm_task is None and hasattr(self.client, "prewarm_job_connection"):
            with suppress(RuntimeError):  # No running loop during synchronous setup.
                loop = asyncio.get_running_loop()
                self._prewarm_task = loop.create_task(self._prewarm(self.client))
        return self.client

    async def _prewarm(self, client: GpStationClient):
        with suppress(Exception):
            await client.prewarm_job_connection(slave_app_id="ai")

    async def health(self, force: bool = False) -> dict:
        async with self._health_lock:
            if (
                not force
                and self._health_cache is not None
                and time.monotonic() < self._health_expires_at
            ):
                return self._health_cache
            result = await self._fetch_health()
            if result.get("error") is None:
                self._health_cache = result
                self._health_expires_at = time.monotonic() + self.health_ttl_seconds
            else:
                self._health_cache = None
            return result

    async def _fetch_health(self) -> dict:
        try:
            launchers = [asdict(view) for view in await self._client().list_launchers()]
        except (
            ProviderError,
            GpStationError,
            HTTPError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
        ) as exc:
            return {
                "launchers": [],
                "launchers_online": 0,
                "ai_worker_available": False,
                "error": failure_message(exc),
            }
        online = [
            view
            for view in launchers
            if str(view.get("status", "")).lower() in {"ready", "busy", "online"}
            and not view.get("disconnected_at")
        ]
        return {
            "launchers": launchers,
            "launchers_online": len(online),
            "ai_worker_available": any("ai" in view["slave_app_ids"] for view in online),
        }

    async def _discover_models(self) -> dict:
        slot = Slot(
            resources={"gpu_use": 0, "cpu_count": 0},
            timeout=self.settings.catalog_timeout_seconds,
        )
        models = {
            "llm": {"models": [], "default_model": None},
            "qwen_image": {"models": [], "default_model": None},
        }
        try:
            llm = await self._client().run_job(
                "ai.llm.models",
                {},
                slave_app_id="ai",
                auto_finish=False,
                timeout_seconds=slot.timeout,
                resources=slot.resources,
            )
            slot.session = llm.session
            models["llm"] = self._model_list(llm.payload)
            image = await slot.session.call(
                "ai.qwen_image.models", {}, timeout_seconds=slot.timeout
            )
            models["qwen_image"] = self._model_list(image.payload)
        except (
            ProviderError,
            RuntimeError,
            HTTPError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
        ) as exc:
            slot.error = failure_message(exc)
        finally:
            await self._finish(slot)
        return {**models, "error": slot.error}

    @staticmethod
    def _model_list(payload: dict) -> dict:
        if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
            raise ProviderError("모델 목록의 형식이 올바르지 않습니다.")
        return {"default_model": payload.get("default_model"), "models": payload["models"]}

    async def discover_catalog(self, refresh: bool = False) -> dict:
        async with self.catalog_lock:
            if self.catalog is not None and not refresh:
                return self.catalog
            started = time.monotonic()
            logger.info("GPStation WebRTC catalog discovery started refresh=%s", refresh)
            health, models = await asyncio.gather(
                self.health(force=refresh), self._discover_models()
            )
            errors = filter(None, (health.get("error"), models["error"]))
            catalog = {"provider": "gpstation", "launchers": health["launchers"], **models}
            catalog["error"] = " ".join(dict.fromkeys(errors)) or None
            if not catalog["error"]:
                self.catalog = catalog
            logger.info(
                "GPStation WebRTC catalog discovery finished success=%s elapsed=%.3fs",
                not catalog["error"],
                time.monotonic() - started,
            )
            return catalog

    def session_status(self):
        return {
            "keep_warm_sessions": self.settings.keep_warm_sessions,
            "idle_ttl_seconds": self.settings.session_idle_ttl_seconds,
            "slots": {name: slot.status() for name, slot in self.slots.items()},
        }

    async def _finish(self, slot: Slot):
        session = slot.session
        if not session:
            slot.job_id = None
            return
        try:
            async with asyncio.timeout(10):
                await session.finish()
        except BaseException as exc:
            if not isinstance(exc, asyncio.CancelledError):
                slot.error = failure_message(exc)
            with suppress(BaseException):
                await asyncio.shield(session.close())
            with suppress(BaseException):
                await asyncio.shield(self._kill(session.job_id))
            if isinstance(exc, asyncio.CancelledError):
                raise
        finally:
            if slot.session is session:
                slot.session = None
                slot.job_id = None

    async def _kill(self, job_id):
        if job_id:
            with suppress(Exception):
                async with asyncio.timeout(5):
                    await self._client().kill_job(job_id)

    async def _release(self, slot: Slot, idle_only=False):
        if idle_only and slot.lock.locked():
            return
        async with slot.lock:
            if idle_only and (
                slot.last_used_at is None
                or time.time() - slot.last_used_at <= self.settings.session_idle_ttl_seconds
            ):
                return
            await self._finish(slot)

    async def release_sessions(self, slot: SlotName = "all"):
        selected = self.slots.values() if slot == "all" else [self.slots[slot]]
        await asyncio.gather(*(self._release(item) for item in selected))

    async def _reap(self):
        while True:
            await asyncio.sleep(30)
            await asyncio.gather(
                *(self._release(slot, idle_only=True) for slot in self.slots.values())
            )

    async def close(self):
        if self._prewarm_task:
            self._prewarm_task.cancel()
            await asyncio.gather(self._prewarm_task, return_exceptions=True)
        if self.reaper:
            self.reaper.cancel()
            await asyncio.gather(self.reaper, return_exceptions=True)
            self.reaper = None
        await self.release_sessions()
        self._prewarm_task = None
        if self.client:
            await self.client.close()

    @asynccontextmanager
    async def _use(
        self,
        name: str,
        model: str,
        progress: Progress | None = None,
        delta: Delta | None = None,
    ):
        slot = self.slots[name]
        async with slot.lock:
            slot.busy = True
            slot.progress = progress
            slot.delta = delta
            slot.error = None
            slot.model_last_used = model or None
            try:
                yield slot
            except asyncio.CancelledError:
                await self._kill(slot.job_id)
                await self._finish(slot)
                raise
            except Exception as exc:
                slot.error = failure_message(exc)
                raise
            finally:
                slot.busy = False
                slot.progress = None
                slot.delta = None
                slot.last_used_at = time.time()
                if slot.session is None:
                    slot.job_id = None

    def _log_field(self, value: str) -> str:
        token = self.settings.gpstation_api_token
        if token and token in value:
            return "[redacted]"
        return " ".join(value.split())

    async def _call(self, slot: Slot, handler: str, payload: dict):
        started = time.monotonic()
        # run_job retains its callback as the session default. Reuse that exact
        # callable so the SDK dispatches once, always to the current job.
        if slot.session and slot.session.closed:
            await self._finish(slot)
        warm_candidate = slot.session is not None and not slot.session.closed
        logger.info(
            "GPStation WebRTC %s start warm=%s model=%s",
            handler,
            warm_candidate,
            self._log_field(payload.get("model") or "default"),
        )
        result = None
        if slot.session:
            try:
                result = await slot.session.call(
                    handler, payload, timeout_seconds=slot.timeout, on_event=slot.session_event
                )
            except Exception as exc:
                if not (slot.session.closed or connection_lost(exc)):
                    raise
                await self._finish(slot)
        warm = result is not None
        if not warm:
            result = await self._run_job(slot, handler, payload)

        size = ""
        if handler == "ai.qwen_image.t2i":
            size = f" dimensions={payload['width']}x{payload['height']}"
        logger.info(
            "GPStation WebRTC %s completed warm=%s model=%s job_id=%s%s elapsed=%.3fs",
            handler,
            warm,
            self._log_field(payload.get("model") or "default"),
            self._log_field(slot.job_id or "unknown"),
            size,
            time.monotonic() - started,
        )
        return result

    async def _run_job(self, slot: Slot, handler: str, payload: dict):
        keep_warm = self.settings.keep_warm_sessions

        def created(job):
            slot.job_id = job.id

        result = await self._client().run_job(
            handler,
            payload,
            slave_app_id="ai",
            timeout_seconds=slot.timeout,
            auto_finish=not keep_warm,
            resources=slot.resources,
            on_event=slot.session_event,
            on_job_created=created,
        )
        if keep_warm:
            slot.session = result.session
            slot.job_id = result.session.job_id
            if not self.reaper:
                self.reaper = asyncio.create_task(self._reap())
        return result

    async def _llm[T: BaseModel](
        self,
        prompts: tuple[str, str],
        schema: type[T],
        model: str | None,
        on_delta: Delta | None = None,
    ) -> T:
        s = self.settings
        model = (
            model
            or s.default_llm_model
            or choose_model((await self.discover_catalog())["llm"], False)
        )
        system, user = prompts
        payload = {
            "system_prompt": system,
            "prompt": user,
            "max_tokens": s.llm_max_tokens,
            "temperature": s.llm_temperature,
            "think": s.llm_think,
            "thinking_effort": s.llm_thinking_effort,
            "response_format": "text",
        }
        if model:
            payload["model"] = model
        streamed = False

        def emit_delta(chunk: str) -> None:
            nonlocal streamed
            streamed = True
            safe = chunk
            token = self.settings.gpstation_api_token
            if token and token in safe:
                safe = safe.replace(token, "[redacted]")
            with suppress(OSError):
                sys.stdout.write(safe)
                sys.stdout.flush()
            if on_delta is not None:
                on_delta(safe)

        async with self._use("llm", model, delta=emit_delta) as slot:
            with suppress(OSError):
                sys.stdout.write(f"\n--- [LLM RAW START model={self._log_field(model or 'default')}] ---\n")
                sys.stdout.flush()
            result = await self._call(slot, "ai.chat", payload)
            if not streamed and isinstance(result.payload, dict):
                raw = result.payload.get("answer") or result.payload.get("text")
                if isinstance(raw, str) and raw:
                    emit_delta(raw)
            with suppress(OSError):
                sys.stdout.write("\n--- [LLM RAW END] ---\n")
                sys.stdout.flush()
            try:
                return parse_output(result.payload, schema)
            except ValueError as exc:
                logger.warning(
                    "GPStation WebRTC ai.chat JSON parse failed (%s); retrying repair on model=%s",
                    type(exc).__name__,
                    self._log_field(model or "default"),
                )
                broken = json.dumps(result.payload, ensure_ascii=False)
                repair = f"다음 오류를 고쳐 스키마에 맞는 JSON 객체만 출력하세요.\n{exc}\n기존 출력\n{broken}"
                streamed = False
                if on_delta is not None:
                    on_delta("\n--- [JSON 복구 재요청] ---\n")
                with suppress(OSError):
                    sys.stdout.write("\n--- [LLM RAW REPAIR START] ---\n")
                    sys.stdout.flush()
                result = await self._call(slot, "ai.chat", {**payload, "prompt": repair})
                if not streamed and isinstance(result.payload, dict):
                    raw = result.payload.get("answer") or result.payload.get("text")
                    if isinstance(raw, str) and raw:
                        emit_delta(raw)
                with suppress(OSError):
                    sys.stdout.write("\n--- [LLM RAW REPAIR END] ---\n")
                    sys.stdout.flush()
                return parse_output(result.payload, schema, salvage_scene=True)

    async def quickstart(self, request: QuickStartRequest) -> QuickStartDraft:
        return await self._llm(draft_prompt(request), QuickStartDraft, request.llm_model)

    async def generate_scene(
        self,
        context: StoryContext,
        user_input: str,
        auto: bool,
        history: list[dict],
        settings: StorySettings,
        on_delta: Delta | None = None,
    ) -> Scene:
        prompts = scene_prompt(context, user_input, auto, history, settings)
        return await self._llm(prompts, Scene, settings.llm_model, on_delta=on_delta)

    async def generate_image(
        self, prompt: str, negative: str, options: ImageOptions, on_progress: Progress | None = None
    ) -> ImageResult:
        catalog = (await self.discover_catalog())["qwen_image"]
        model = (
            options.image_model or self.settings.default_image_model or choose_model(catalog, True)
        )
        info = next((entry for entry in catalog["models"] if entry["name"] == model), {})
        caps = info.get("capabilities") or {}
        sampling = caps.get("sampling") or {}
        width, height = dimensions(options, self.settings)
        payload = {"prompts": [prompt], "width": width, "height": height, "format": "png"}
        if model:
            payload["model"] = model
        custom = bool(info) and sampling.get(
            "supports_custom_steps", caps.get("supports_custom_steps", True)
        )
        if options.steps and custom and sampling.get("mode") != "fixed_sigmas":
            payload["steps"] = options.steps
        cfg = options.true_cfg_scale
        requires_cfg = caps.get(
            "negative_prompt_requires_cfg", sampling.get("negative_prompt_requires_cfg", True)
        )
        if cfg is not None and cfg > 1:
            payload["true_cfg_scale"] = cfg
        if (
            caps.get("supports_negative_prompt", True)
            and negative.strip()
            and (not requires_cfg or (cfg is not None and cfg > 1))
        ):
            payload["negative_prompts"] = [negative]
        async with self._use("image", model, on_progress) as slot:
            result = await self._call(slot, "ai.qwen_image.t2i", payload)
            if not result.files or not result.files[0].data:
                raise ProviderError("이미지 파일을 받지 못했습니다.")
            metadata = (result.payload.get("images") or [{}])[0]
            return ImageResult(
                result.files[0].data, {"model": model, "width": width, "height": height, **metadata}
            )
