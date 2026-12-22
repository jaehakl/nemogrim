from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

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

Progress = Callable[[dict], None]
Delta = Callable[[str], None]


@dataclass
class ImageResult:
    data: bytes
    metadata: dict


def dimensions(options: ImageOptions, config: Settings) -> tuple[int, int]:
    def clamp(value: int | None, default: int) -> int:
        size = default if value is None else value
        size = max(32, min(2752, size))
        return (size + 16) // 32 * 32

    return clamp(options.width, config.default_image_width), clamp(
        options.height, config.default_image_height
    )


class Provider(Protocol):
    async def health(self) -> dict: ...
    async def discover_catalog(self, refresh: bool = False) -> dict: ...
    def session_status(self) -> dict: ...
    async def release_sessions(self, slot: SlotName = "all") -> None: ...
    async def close(self) -> None: ...
    async def quickstart(self, request: QuickStartRequest) -> QuickStartDraft: ...
    async def generate_scene(
        self,
        context: StoryContext,
        user_input: str,
        auto: bool,
        history: list[dict],
        settings: StorySettings,
        on_delta: Delta | None = None,
    ) -> Scene: ...
    async def generate_image(
        self, prompt: str, negative: str, options: ImageOptions, on_progress: Progress | None = None
    ) -> ImageResult: ...
