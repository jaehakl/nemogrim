import asyncio
from io import BytesIO

from PIL import Image, ImageDraw

from ..schemas import (
    Beat,
    Character,
    CurrentScene,
    ImageOptions,
    Memory,
    QuickStartDraft,
    QuickStartRequest,
    Scene,
    StoryContext,
    StorySettings,
    World,
)
from ..settings import Settings
from .provider import Delta, ImageResult, Progress, dimensions


class MockProvider:
    def __init__(self, settings: Settings):
        self.settings = settings

    async def health(self):
        return {"launchers": [], "launchers_online": 0, "ai_worker_available": True}

    async def discover_catalog(self, refresh=False):
        def catalog(name):
            return {"default_model": name, "models": [{"name": name}]}

        return {
            "provider": "mock",
            "llm": catalog("mock-llm"),
            "qwen_image": catalog("mock-image"),
            "launchers": [],
            "error": None,
        }

    def session_status(self):
        return {
            "keep_warm_sessions": False,
            "idle_ttl_seconds": self.settings.session_idle_ttl_seconds,
            "slots": {
                key: {
                    "job_id": None,
                    "busy": False,
                    "last_used_at": None,
                    "model_last_used": None,
                    "error": None,
                    "open": False,
                }
                for key in ("llm", "image")
            },
        }

    async def release_sessions(self, slot="all"):
        pass

    async def close(self):
        pass

    async def quickstart(self, request: QuickStartRequest) -> QuickStartDraft:
        title = request.premise[:24]
        return QuickStartDraft(
            title=title,
            premise=request.premise,
            opening_input_suggestion="두 사람이 편지를 발견한다.",
            context=StoryContext(
                world=World(
                    title=title,
                    premise=request.premise,
                    style_anchor=request.style_preset,
                    tone="서정적",
                ),
                characters=[
                    Character(id="a", name="서연", personality="신중함", visual_anchor="검은 단발"),
                    Character(
                        id="b", name="지훈", personality="다정함", visual_anchor="갈색 곱슬머리"
                    ),
                ],
                current_scene=CurrentScene(
                    location="대합실", weather="비", present_character_ids=["a", "b"]
                ),
            ),
        )

    async def generate_scene(
        self,
        context: StoryContext,
        user_input: str,
        auto: bool,
        history: list[dict],
        settings: StorySettings,
        on_delta: Delta | None = None,
    ) -> Scene:
        await asyncio.sleep(0.02)
        actor = context.characters[0] if context.characters else Character(name="여행자")
        summary = user_input.strip() or ("편지를 펼치다" if history else "편지의 발견")
        location = context.current_scene.location or "대합실"
        scene = Scene(
            summary=summary,
            beats=[
                Beat(kind="narration", text_ko=f"{location}에 빗소리가 번졌다."),
                Beat(
                    kind="dialogue",
                    speaker_id=actor.id,
                    speaker_name=actor.name or actor.id,
                    text_ko="이걸 봐.",
                    delivery_cue_ko="나지막하게",
                ),
                Beat(kind="narration", text_ko="접힌 종이 사이로 낯익은 글씨가 비쳤다."),
                Beat(
                    kind="dialogue",
                    speaker_name="역무원",
                    text_ko="그 편지를 어디서 찾았죠?",
                    delivery_cue_ko="다급하게",
                ),
            ],
            image_prompt=f"16:9 visual novel CG, {context.world.style_anchor}, {actor.visual_anchor}, {location}, rain, letter, {summary}",
            negative_prompt="text, watermark",
            context_diff=StoryContext(
                current_scene=CurrentScene(ongoing_situation=summary, atmosphere="긴장"),
                memory=Memory(
                    long_term_summary=(context.memory.long_term_summary + " " + summary).strip()[
                        -600:
                    ]
                ),
            ),
        )
        if on_delta is not None:
            on_delta(scene.model_dump_json())
        return scene

    async def generate_image(
        self, prompt: str, negative: str, options: ImageOptions, on_progress: Progress | None = None
    ) -> ImageResult:
        w, h = dimensions(options, self.settings)
        for step in range(1, 4):
            await asyncio.sleep(0.02)
            if on_progress:
                on_progress(
                    {"phase": "sampling", "step": step, "total_steps": 3, "elapsed_ms": step * 20}
                )
        image = Image.new("RGB", (w, h), "#34476a")
        draw = ImageDraw.Draw(image)
        draw.ellipse((w * 0.58, h * 0.14, w * 0.58 + h * 0.35, h * 0.49), fill="#f6e1ba")
        draw.polygon(
            [(0, h * 0.8), (w * 0.36, h * 0.42), (w, h * 0.9), (w, h), (0, h)], fill="#18283b"
        )
        stream = BytesIO()
        image.save(stream, "PNG")
        return ImageResult(
            stream.getvalue(),
            {"width": w, "height": h, "model": options.image_model or "mock-image"},
        )
