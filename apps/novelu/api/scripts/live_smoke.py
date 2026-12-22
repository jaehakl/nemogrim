"""Run from apps/novelu/api with poetry run python scripts/live_smoke.py."""

import asyncio
import sys
from io import BytesIO
from pathlib import Path
from time import perf_counter

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ai.gpstation_provider import GpStationProvider
from app.errors import ProviderError, failure_message
from app.schemas import StoryContext, StorySettings, World
from app.settings import GPU_RESOURCES, Settings


async def main():
    config = Settings(
        ai_provider="gpstation",
        keep_warm_sessions=True,
        llm_resources=GPU_RESOURCES,
        image_resources=GPU_RESOURCES,
    )
    provider = GpStationProvider(config)

    def report(*values):
        message = " ".join(map(str, values))
        if config.gpstation_api_token:
            message = message.replace(config.gpstation_api_token, "[redacted]")
        print(message, flush=True)

    try:
        health = await provider.health()
        report(
            "Launchers",
            [(x["launcher_name"], x["status"], x["slave_app_ids"]) for x in health["launchers"]],
        )
        catalog = await provider.discover_catalog()
        for key in ("llm", "qwen_image"):
            report(key, [m["name"] for m in catalog[key]["models"]])
        if catalog["error"]:
            report(catalog["error"])
        if not health["ai_worker_available"]:
            raise ProviderError("온라인 AI 런처가 없습니다.")

        context = StoryContext(
            world=World(
                title="폐역의 편지",
                premise="오래된 역에서 두 친구가 만난다.",
                style_anchor="서정적인 수채화풍 애니메이션",
            )
        )
        options = StorySettings()
        scene = await provider.generate_scene(
            context, "비 내리는 승강장에서 서연과 지훈이 편지를 펼친다.", False, [], options
        )
        report(scene.summary, len(scene.beats), "beats")
        report(scene.image_prompt)
        start = perf_counter()
        result = await provider.generate_image(scene.image_prompt, scene.negative_prompt, options)
        output = config.data_dir / "smoke_cg.png"
        output.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(BytesIO(result.data), formats=["PNG"]) as image:
            image.verify()
            report(image.size, f"{perf_counter() - start:.2f}s")
        output.write_bytes(result.data)
        report(output)
    finally:
        report(provider.session_status())
        try:
            await provider.release_sessions("all")
        finally:
            await provider.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as error:  # noqa: BLE001 - avoid printing raw server responses or credentials
        sys.exit(failure_message(error))
