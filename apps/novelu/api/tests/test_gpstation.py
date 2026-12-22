import asyncio
import json
import logging
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from gpstation_master import (
    CallResult,
    GpStationJobSession,
    JobEvent,
    LauncherView,
    ReceivedFile,
    RunJobSessionResult,
)
from pydantic import ValidationError

from app.ai.gpstation_provider import GpStationProvider, choose_model
from app.schemas import ImageOptions, QuickStartRequest, StoryContext, StorySettings
from app.settings import GPU_RESOURCES

DRAFT = {
    "title": "밤",
    "premise": "비",
    "context": {"world": {"title": "밤"}},
    "opening_input_suggestion": "시작",
}
SCENE = {
    "summary": "편지",
    "beats": [{"kind": "narration", "text_ko": "비가 왔다."}],
    "image_prompt": "16:9 rain",
    "context_diff": {"current_scene": {"weather": "비"}},
}


class Peer:
    """Use the SDK's real session dispatch logic with an in-memory peer."""

    execution = None
    closed = False
    error = None

    def __init__(self, client):
        self.client = client

    async def call(self, call_id, handler, payload, timeout, event, attachments):
        if handler.endswith(".models"):
            self.client.model_calls.append((handler, call_id, timeout))
            return self.client.models(handler)
        self.client.calls.append((handler, payload, call_id))
        if self.error:
            raise self.error
        if handler in {"ai.llm", "ai.chat"}:
            if self.client.block:
                self.client.started.set()
                await self.client.resume.wait()
            out = self.client.outputs.pop(0)
            if event and isinstance(out, dict):
                raw = out.get("answer") or out.get("text")
                if isinstance(raw, str) and raw:
                    event(JobEvent(type="ai.chat.delta", payload={"delta": raw[:12]}))
                    if len(raw) > 12:
                        event(JobEvent(type="ai.chat.delta", payload={"delta": raw[12:]}))
            return CallResult(out, [])
        assert handler == "ai.qwen_image.t2i"
        event(JobEvent(type="other", payload={"step": 0}))
        event(
            JobEvent(
                type="ai.qwen_image.progress",
                payload={
                    "phase": "sample",
                    "step": 1,
                    "total_steps": 8,
                    "elapsed_ms": 50,
                    "private": "omitted",
                },
            )
        )
        return CallResult(
            {"images": [{"seed": 123}]},
            [ReceivedFile("img", self.client.png, len(self.client.png))],
        )

    async def finish(self, job_id, timeout):
        self.client.finished.append(job_id)
        self.closed = True

    async def close(self):
        self.closed = True


class Client:
    png = b"png"

    def __init__(self):
        self.runs = []
        self.model_calls = []
        self.calls = []
        self.finished = []
        self.killed = []
        self.outputs = []
        self.block = False
        self.closed = False
        self.started = asyncio.Event()
        self.resume = asyncio.Event()

    async def list_launchers(self):
        return [
            LauncherView("1", "u", "station", "online", ["ai"], "", ""),
            LauncherView("2", "u", "offline", "offline", ["ai"], "", ""),
        ]

    def models(self, handler):
        if handler == "ai.llm.models":
            models = [{"name": "other"}, {"name": "QWEN-4"}, {"name": "gemma-4-it"}]
        else:
            assert handler == "ai.qwen_image.models"
            models = [
                {
                    "name": "Qwen-Image-2.1-Turbo",
                    "capabilities": {
                        "sampling": {"mode": "fixed_sigmas"},
                        "negative_prompt_requires_cfg": True,
                    },
                },
                {"name": "custom", "capabilities": {"negative_prompt_requires_cfg": False}},
            ]
        if handler == "ai.llm.models":
            models = [{"name": "other"}, {"name": "QWEN-4"}, {"name": "gemma-4-it"}]
            return CallResult({"default_model": "QWEN-4", "models": models}, [])
        return CallResult({"default_model": "Qwen-Image-2.1-Turbo", "models": models}, [])

    async def run_job(self, handler, payload, **kw):
        self.runs.append((handler, kw))
        assert kw["slave_app_id"] == "ai"
        job_id = str(len(self.runs))
        if "on_job_created" in kw:
            kw["on_job_created"](SimpleNamespace(id=job_id))
        event = kw.get("on_event")
        session = GpStationJobSession(job_id, Peer(self), kw["timeout_seconds"], event)
        result = await session.call(handler, payload, on_event=event)
        if kw["auto_finish"]:
            await session.finish()
            return result
        return RunJobSessionResult(result.payload, result.files, session)

    async def kill_job(self, job_id):
        self.killed.append(job_id)

    async def close(self):
        self.closed = True


@pytest.fixture
async def provider(config):
    ai = GpStationProvider(config, Client())
    yield ai
    await ai.close()


async def test_health_catalog_cache_and_refresh(provider, caplog):
    caplog.set_level(logging.INFO)
    client = provider.client
    client.list_launchers = AsyncMock(wraps=client.list_launchers)
    health, first = await asyncio.gather(provider.health(), provider.discover_catalog())
    assert health["launchers_online"] == 1
    assert first["error"] is None
    assert await provider.discover_catalog() == first
    client.list_launchers.assert_awaited_once()
    assert len(client.runs) == 1
    handler, options = client.runs[0]
    assert handler == "ai.llm.models" and options["auto_finish"] is False
    assert options["resources"] == {"gpu_use": 0, "cpu_count": 0}
    timeout = provider.settings.catalog_timeout_seconds
    assert client.model_calls == [
        ("ai.llm.models", "1", timeout),
        ("ai.qwen_image.models", "1:2", timeout),
    ]
    assert client.finished == ["1"]
    assert "catalog discovery started" in caplog.text
    assert "catalog discovery finished success=True elapsed=" in caplog.text
    await provider.discover_catalog(refresh=True)
    assert client.list_launchers.await_count == 2
    assert len(client.runs) == 2 and client.finished == ["1", "2"]
    assert choose_model({"models": [], "default_model": "fallback"}, False) == "fallback"
    assert (
        choose_model(
            {"models": [{"name": "gemma-4"}, {"name": "Qwen-4"}], "default_model": "Qwen-4"}, False
        )
        == "Qwen-4"
    )
    assert choose_model({"models": [{"name": "Qwen-4"}]}, False) == "Qwen-4"


async def test_health_expiry_and_failed_refresh(provider):
    launchers = AsyncMock(side_effect=[[], [], TimeoutError(), []])
    provider.client.list_launchers = launchers
    with patch("app.ai.gpstation_provider.time") as clock:
        clock.monotonic.return_value = 100
        await provider.health()
        clock.monotonic.return_value = 129.9
        await provider.health()
        assert launchers.await_count == 1
        clock.monotonic.return_value = 130
        await provider.health()
        assert launchers.await_count == 2
        assert (await provider.health(force=True))["error"]
        assert (await provider.health()).get("error") is None
        assert launchers.await_count == 4


async def test_catalog_image_failure_finishes_session_and_preserves_cache(provider):
    good = await provider.discover_catalog()
    client = provider.client
    models = client.models

    def fail_image(handler):
        if handler == "ai.qwen_image.models":
            raise TimeoutError()
        return models(handler)

    client.models = fail_image
    failed = await provider.discover_catalog(refresh=True)
    assert failed["error"] and failed["llm"] == good["llm"]
    assert failed["qwen_image"]["models"] == []
    assert client.finished == ["1", "2"]
    assert await provider.discover_catalog() == good


async def test_catalog_finish_failure_closes_and_kills(provider, monkeypatch):
    monkeypatch.setattr(Peer, "finish", AsyncMock(side_effect=TimeoutError()))
    close = AsyncMock()
    monkeypatch.setattr(Peer, "close", close)
    assert (await provider.discover_catalog())["error"]
    close.assert_awaited_once()
    assert provider.client.killed == ["1"]
    assert provider.catalog is None


async def test_prewarm_once_in_background_and_cancel_on_close(provider):
    started = asyncio.Event()
    stopped = asyncio.Event()

    async def prewarm(*, slave_app_id):
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            stopped.set()

    client = provider.client
    client.prewarm_job_connection = AsyncMock(side_effect=prewarm)
    await asyncio.wait_for(provider.health(), 2)
    await asyncio.wait_for(started.wait(), 2)
    await provider.health(force=True)
    await provider.close()
    client.prewarm_job_connection.assert_awaited_once_with(slave_app_id="ai")
    assert stopped.is_set() and client.closed


async def test_prewarm_failure_is_optional(provider):
    prewarm = AsyncMock(side_effect=RuntimeError("prewarm failed"))
    provider.client.prewarm_job_connection = prewarm
    assert (await provider.discover_catalog())["error"] is None
    prewarm.assert_awaited_once_with(slave_app_id="ai")
    assert provider._prewarm_task.exception() is None


async def test_worker_timing_logs_omit_prompts_and_credentials(provider, caplog):
    caplog.set_level(logging.INFO)
    provider.settings.gpstation_api_token = "fake-secret"
    provider.client.outputs = [DRAFT, DRAFT]
    for _ in range(2):
        await provider.quickstart(QuickStartRequest(premise="private prompt"))
        await provider.generate_image("private prompt", "", ImageOptions())
    for warm in (False, True):
        assert f"ai.chat completed warm={warm} model=QWEN-4 job_id=2 elapsed=" in caplog.text
        assert (
            f"ai.qwen_image.t2i completed warm={warm} model=Qwen-Image-2.1-Turbo "
            "job_id=3 dimensions=160x96 elapsed=" in caplog.text
        )
    await provider.generate_image("private prompt", "", ImageOptions(image_model="fake-secret"))
    assert "private prompt" not in caplog.text and "fake-secret" not in caplog.text


@pytest.mark.parametrize("broken", ["bad json", '{"title":"no context"}'])
async def test_repair_stays_on_same_slot(provider, broken):
    client = provider.client
    client.outputs = [
        {"model": "gemma-4-it", "answer": broken},
        {"text": "설명\n```json\n" + json.dumps(DRAFT) + "\n```"},
        {"model": "gemma-4-it", "answer": json.dumps(SCENE)},
    ]
    result = await provider.quickstart(QuickStartRequest(premise="눈"))
    assert result.title == "밤"
    scene = await provider.generate_scene(StoryContext(), "", True, [], StorySettings())
    assert scene.context_diff.current_scene.weather == "비"
    assert len(client.runs) == 2
    assert [c[2] for c in client.calls] == ["2", "2:2", "2:3"]
    payload = client.calls[0][1]
    assert payload["model"] == "QWEN-4" and payload["response_format"] == "text"
    assert payload["think"] is False and payload["thinking_effort"] == "low"
    assert "기존 출력" in client.calls[1][1]["prompt"]
    assert client.runs[-1][1]["resources"] == GPU_RESOURCES


async def test_repair_limited_and_worker_errors_not_retried(provider):
    provider.client.outputs = [{}, {}]
    with pytest.raises(ValidationError):
        await provider.quickstart(QuickStartRequest(premise="눈"))
    assert len(provider.client.calls) == 2
    provider.slots["llm"].session._peer.error = RuntimeError("model failed")
    with pytest.raises(RuntimeError):
        await provider.quickstart(QuickStartRequest(premise="눈"))
    assert len(provider.client.calls) == 3 and len(provider.client.runs) == 2


async def test_image_caps_progress_and_reconnect(provider):
    c = provider.client
    first, second = [], []
    result = await provider.generate_image(
        "rain", "letters", ImageOptions(width=9999, height=15, steps=5), first.append
    )
    payload = c.calls[-1][1]
    assert payload == {
        "model": "Qwen-Image-2.1-Turbo",
        "prompts": ["rain"],
        "format": "png",
        "width": 2752,
        "height": 32,
    }
    assert result.data == b"png" and result.metadata["seed"] == 123
    await provider.generate_image("rain", "letters", ImageOptions(true_cfg_scale=2), second.append)
    assert first == second == [{"phase": "sample", "step": 1, "total_steps": 8, "elapsed_ms": 50}]
    assert (
        c.calls[-1][1]["negative_prompts"] == ["letters"] and c.calls[-1][1]["true_cfg_scale"] == 2
    )
    slot = provider.slots["image"]
    slot.session._peer.error = ConnectionError("data channel closed")
    await provider.generate_image("rain", "letters", ImageOptions(image_model="custom", steps=5))
    assert c.finished == ["1", "2"] and slot.job_id == "3" and len(c.runs) == 3
    assert c.calls[-1][1]["steps"] == 5 and c.calls[-1][1]["negative_prompts"] == ["letters"]
    assert c.runs[-1][1]["resources"] == GPU_RESOURCES


async def test_independent_slots_serial_release_idle_reap_and_close(provider):
    c = provider.client
    c.outputs = [DRAFT]
    c.block = True
    running = asyncio.create_task(provider.quickstart(QuickStartRequest(premise="밤")))
    await asyncio.wait_for(c.started.wait(), 2)
    release = asyncio.create_task(provider.release_sessions("llm"))
    await asyncio.wait_for(provider.discover_catalog(refresh=True), 2)
    await asyncio.wait_for(provider.generate_image("rain", "", ImageOptions()), 2)
    status = provider.session_status()["slots"]
    assert status["llm"]["busy"] and status["image"]["open"] and not release.done()
    c.resume.set()
    await running
    await release
    assert c.finished == ["1", "3", "2"]
    slot = provider.slots["image"]
    await provider._release(slot, idle_only=True)
    assert slot.session
    slot.last_used_at = time.time() - 901
    await provider._release(slot, idle_only=True)
    assert slot.session is None
    await provider.generate_image("rain", "", ImageOptions())
    await provider.close()
    assert len(c.finished) == 5 and c.closed


async def test_cancel_discards_session(provider):
    c = provider.client
    c.outputs = [DRAFT]
    await provider.quickstart(QuickStartRequest(premise="밤"))
    c.block = True
    task = asyncio.create_task(provider.quickstart(QuickStartRequest(premise="두 번째")))
    await asyncio.wait_for(c.started.wait(), 2)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert c.killed == ["2"] and provider.slots["llm"].session is None


async def test_ephemeral_mode(config):
    config.keep_warm_sessions = False
    c = Client()
    ai = GpStationProvider(config, c)
    c.outputs = [DRAFT, DRAFT]
    for _ in range(2):
        await ai.quickstart(QuickStartRequest(premise="밤"))
    assert c.finished == ["1", "2", "3"] and ai.slots["llm"].session is None
    await ai.close()


async def test_malformed_context_after_repair_preserves_script(provider):
    provider.client.outputs = [
        {"answer": json.dumps({**SCENE, "context_diff": {"characters": "invalid"}})}
    ] * 2
    result = await provider.generate_scene(StoryContext(), "", True, [], StorySettings())
    assert len(provider.client.calls) == 2
    assert result.summary == SCENE["summary"]
    assert "context_diff" not in result.model_fields_set


async def test_smoke_exercises_both_slots_without_network(config, monkeypatch, capsys):
    from io import BytesIO

    from PIL import Image

    from scripts import live_smoke

    config.gpstation_api_token = "fake-smoke-token"
    client = Client()
    provider = GpStationProvider(config, client)
    client.outputs = [{"answer": json.dumps({**SCENE, "summary": config.gpstation_api_token})}]
    image = BytesIO()
    Image.new("RGB", (64, 32)).save(image, format="PNG")
    client.png = image.getvalue()
    monkeypatch.setattr(live_smoke, "Settings", lambda **kw: config)
    monkeypatch.setattr(live_smoke, "GpStationProvider", lambda settings: provider)
    await live_smoke.main()
    assert (config.data_dir / "smoke_cg.png").read_bytes() == image.getvalue()
    assert client.closed and sorted(client.finished) == ["1", "2", "3"]
    output = capsys.readouterr().out
    assert "fake-smoke-token" not in output and "64, 32" in output


async def test_ready_and_busy_launchers_count_as_online(config):
    class ReadyClient(Client):
        async def list_launchers(self):
            return [
                LauncherView("1", "u", "dell", "ready", ["ai"], "", ""),
                LauncherView("2", "u", "worker2", "busy", ["ai"], "", ""),
                LauncherView(
                    "3", "u", "gone", "ready", ["ai"], "", "", disconnected_at="2026-01-01"
                ),
            ]

    ai = GpStationProvider(config, ReadyClient())
    try:
        health = await ai.health()
        assert health["launchers_online"] == 2 and health["ai_worker_available"] is True
    finally:
        await ai.close()


async def test_failed_catalog_not_cached_and_omits_custom_steps(config):
    class FlakyCatalogClient(Client):
        fail_models = True

        async def run_job(self, handler, payload, **kw):
            if handler.endswith(".models") and self.fail_models:
                raise TimeoutError("catalog timeout")
            return await super().run_job(handler, payload, **kw)

    c = FlakyCatalogClient()
    ai = GpStationProvider(config, c)
    try:
        bad = await ai.discover_catalog()
        assert bad["error"] and ai.catalog is None
        await ai.generate_image("rain", "", ImageOptions(steps=5))
        assert "steps" not in c.calls[-1][1]
        c.fail_models = False
        good = await ai.discover_catalog()
        assert good["error"] is None and ai.catalog is not None
    finally:
        await ai.close()


async def test_cancelled_finish_still_closes_and_kills_session(config):
    c = Client()
    ai = GpStationProvider(config, c)
    c.outputs = [DRAFT]
    await ai.quickstart(QuickStartRequest(premise="밤"))
    slot = ai.slots["llm"]
    started = asyncio.Event()

    async def slow_finish(job_id, timeout):
        started.set()
        await asyncio.Event().wait()

    slot.session._peer.finish = slow_finish
    task = asyncio.create_task(ai._finish(slot))
    await asyncio.wait_for(started.wait(), 2)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert slot.session is None and c.killed == ["2"]
    await ai.close()
