import asyncio
import json
from io import BytesIO

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import text

from app.db import GenerationJob, Turn
from app.main import create_app


def create(client, **kwargs):
    payload = {"title": "기억", "premise": "편지가 도착했다", "context": {}, **kwargs}
    res = client.post("/api/stories", json=payload)
    assert res.status_code == 201, res.text
    return res.json()


def events(client, job, expected="completed"):
    url = f"/api/jobs/{job['job_id']}"
    response = client.get(url + "/events")
    assert response.headers["content-type"].startswith("text/event-stream")
    names = [line[7:] for line in response.text.splitlines() if line.startswith("event: ")]
    assert names[0] == "job_state" and names[-1] == "job_" + expected, response.text
    assert client.get(url).json()["status"] == expected
    return names


def generate(client, story, **kwargs):
    response = client.post(f"/api/stories/{story}/turns", json=kwargs)
    assert response.status_code == 202, response.text
    job = response.json()
    events(client, job)
    return client.get("/api/turns/" + job["turn_id"]).json()


def test_health_config_and_cors(client):
    assert client.get("/api/health").json()["db_ok"]
    assert client.get("/api/ai/catalog").json() == client.post("/api/ai/catalog/refresh").json()
    assert client.get("/api/ai/sessions").json()["slots"].keys() == {"llm", "image"}
    assert client.post("/api/ai/sessions/release", json={"slot": "all"}).status_code == 200
    assert client.post("/api/ai/sessions/release", json={"slot": "other"}).status_code == 422
    res = client.options(
        "/api/stories",
        headers={"Origin": "http://localhost:5176", "Access-Control-Request-Method": "POST"},
    )
    assert res.headers["access-control-allow-origin"] == "http://localhost:5176"
    assert client.get("/openapi.json").status_code == 200


def test_draft_first_turn_sse_crud_and_media(client, config):
    draft = client.post(
        "/api/stories/quickstart-draft", json={"premise": "비 오는 밤", "style_preset": "수채화"}
    ).json()
    assert draft["context"]["world"]["style_anchor"] == "수채화"
    assert len(draft["context"]["characters"]) == 2
    result = create(
        client,
        context=draft["context"],
        auto_start_first_turn=True,
        first_turn_input=draft["opening_input_suggestion"],
        settings={"llm_model": "chosen"},
    )
    story = result["story"]["id"]
    job = result["initial_job"]
    assert events(client, job) == [
        "job_state",
        "stage_changed",
        "llm_delta",
        "llm_scene_ready",
        "stage_changed",
        "image_progress",
        "image_progress",
        "image_progress",
        "image_ready",
        "job_completed",
    ]
    sse = client.get(f"/api/jobs/{job['job_id']}/events", headers={"Last-Event-ID": "5"}).text
    assert sse.startswith("id: 6") and "llm_scene_ready" not in sse
    assert json.loads(sse.splitlines()[2][6:])["step"] == 1
    turn = client.get("/api/turns/" + job["turn_id"]).json()
    assert turn["status"] == "completed" and turn["turn_index"] == 1
    assert turn["context_diff"] and turn["image_status"] == "completed"
    assert {b["kind"] for b in turn["beats"]} == {"narration", "dialogue"}
    assert [b["order_index"] for b in turn["beats"]] == list(range(4))
    assert client.get(turn["image_url"]).content.startswith(b"\x89PNG")
    hub = client.get("/api/stories").json()[0]
    assert (
        hub["thumbnail_url"] == turn["image_url"] and hub["turn_count"] == hub["branch_count"] == 1
    )
    url = "/api/stories/" + story
    updated = client.patch(url, json={"title": "비", "settings": {"scene_length": "long"}}).json()
    assert (
        updated["settings"]["llm_model"] == "chosen"
        and updated["settings"]["scene_length"] == "long"
    )
    assert client.get(url).json()["title"] == "비"
    assert client.delete(url).status_code == 204
    assert not (config.data_dir / "media" / story).exists()
    assert client.get(turn["image_url"]).status_code == 404
    assert client.get("/api/jobs/" + job["job_id"]).status_code == 404
    assert client.get("/api/stories").json() == []
    with client.app.state.sessions() as db:
        assert db.execute(text("PRAGMA foreign_key_check")).all() == []
        assert db.scalar(text("SELECT count(*) FROM turn_beats")) == 0


def test_branch_history_editor_and_deleting_original(client, config):
    result = create(client)
    story = result["story"]["id"]
    original = result["active_branch"]["id"]
    assert client.get(f"/api/branches/{original}/turns").json() == []
    a = generate(client, story, user_input="시작")
    b = generate(client, story, user_input="숨긴다")
    context = a["context_snapshot"]
    context["characters"][0]["is_temporary"] = False
    context["world"]["tone"] = "차분"
    assert (
        client.patch(f"/api/turns/{a['id']}/context", json={"context": context}).status_code == 200
    )
    c = generate(client, story, user_input="읽는다", from_turn_id=a["id"], branch_name="다른 결말")
    assert c["parent_turn_id"] == a["id"] and c["turn_index"] == 2 and c["branch_id"] != original
    assert c["context_snapshot"]["world"]["tone"] == "차분"
    assert not c["context_snapshot"]["characters"][0]["is_temporary"]
    assert client.get("/api/turns/" + b["id"]).json() == b
    branch = c["branch_id"]
    branch_url = "/api/branches/" + branch
    assert client.patch(branch_url, json={"name": "진실"}).json()["name"] == "진실"
    d = generate(client, story)
    assert d["is_auto_continue"] and d["turn_index"] == 3
    tree = client.get(f"/api/stories/{story}/branches").json()
    assert tree["active_branch_id"] == branch and len(tree["nodes"]) == 5
    assert [x["id"] for x in client.get(branch_url + "/replay").json()] == [
        a["id"],
        c["id"],
        d["id"],
    ]
    assert (
        client.patch(f"/api/stories/{story}", json={"active_branch_id": original}).status_code
        == 200
    )
    assert client.delete("/api/branches/" + original).status_code == 204
    assert client.get("/api/turns/" + b["id"]).status_code == 404
    assert client.get(a["image_url"]).status_code == 200
    assert len(list((config.data_dir / "media" / story).iterdir())) == 3
    assert client.get(f"/api/stories/{story}").json()["active_branch_id"] == branch
    assert [x["id"] for x in client.get(branch_url + "/turns").json()] == [
        a["id"],
        c["id"],
        d["id"],
    ]
    assert client.delete(branch_url).status_code == 409
    assert client.delete(f"/api/stories/{story}").status_code == 204


def test_cross_story_ids_rejected(client):
    one = create(client)
    two = create(client)
    url = "/api/stories/" + one["story"]["id"]
    branch = two["active_branch"]
    assert client.patch(url, json={"active_branch_id": branch["id"]}).status_code == 404
    for body in [{"branch_id": branch["id"]}, {"from_turn_id": branch["head_turn_id"]}]:
        assert client.post(url + "/turns", json=body).status_code == 404


def test_inline_edits_image_only_and_turn_regeneration(client):
    story = create(client)["story"]["id"]
    t = generate(client, story, user_input="창문을 닫아")
    url = "/api/turns/" + t["id"]
    beat_url = "/api/beats/" + t["beats"][1]["id"]
    assert (
        client.patch(beat_url, json={"speaker_id": None, "speaker_name": None}).status_code == 422
    )
    assert (
        client.patch(beat_url, json={"text_ko": "그만해.", "delivery_cue_ko": "차갑게"}).json()[
            "text_ko"
        ]
        == "그만해."
    )
    assert client.patch(beat_url, json={"kind": "narration"}).json()["speaker_name"] is None
    edited = client.patch(
        url, json={"image_prompt": "window", "summary": "수정", "negative_prompt": "watermark"}
    ).json()
    image = client.post(
        url + "/regenerate-image",
        json={"width": 254, "height": -1, "image_prompt": "rain", "negative_prompt": ""},
    )
    assert image.status_code == 202
    assert "llm_scene_ready" not in events(client, image.json())
    new = client.get(url).json()
    assert new["beats"] == edited["beats"] and new["summary"] == "수정"
    assert new["image_prompt"] == "rain" and new["negative_prompt"] == ""
    assert new["context_snapshot"] == t["context_snapshot"]
    assert Image.open(BytesIO(client.get(new["image_url"]).content)).size == (256, 32)
    regen = client.post(url + "/regenerate").json()
    assert regen["turn_id"] == t["id"] and "llm_scene_ready" in events(client, regen)
    assert client.get(url).json()["beats"][0]["id"] != t["beats"][0]["id"]
    child = generate(client, story)
    assert client.post(url + "/regenerate").status_code == 409
    fork = client.post(url + "/regenerate", json={"as_new_branch": True}).json()
    events(client, fork)
    assert fork["branch_id"] != t["branch_id"] and fork["turn_id"] != t["id"]
    assert (
        client.get("/api/turns/" + fork["turn_id"]).json()["parent_turn_id"] == t["parent_turn_id"]
    )
    assert client.get("/api/turns/" + child["id"]).json() == child


@pytest.mark.parametrize("stage", ["scene", "image"])
def test_partial_failure_and_retry(client, monkeypatch, stage):
    async def fail(*args):
        raise RuntimeError("secret must never be returned")

    with monkeypatch.context() as patch:
        patch.setattr(client.app.state.provider, "generate_" + stage, fail)
        job = create(client, auto_start_first_turn=True, first_turn_input="보존")["initial_job"]
        events(client, job, "failed")
    assert "secret" not in client.get("/api/jobs/" + job["job_id"]).text
    url = "/api/turns/" + job["turn_id"]
    turn = client.get(url).json()
    assert turn["user_input"] == "보존"
    if stage == "image":
        assert turn["status"] == "partial_failed" and turn["beats"]
        events(client, client.post(url + "/regenerate-image").json())
        assert client.get(url).json()["beats"] == turn["beats"]
    else:
        assert turn["status"] == "failed" and not turn["beats"]
        events(client, client.post(url + "/regenerate").json())


async def test_async_cancel_and_concurrent_conflicts(config, monkeypatch):
    app = create_app(config)
    started = asyncio.Event()

    async def wait(*args, **kwargs):
        started.set()
        await asyncio.Event().wait()

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test/api/"
        ) as client,
    ):
        monkeypatch.setattr(app.state.provider, "generate_scene", wait)
        story = (
            await client.post("stories", json={"title": "밤", "premise": "새벽", "context": {}})
        ).json()["story"]
        url = "stories/" + story["id"]
        job = (await client.post(url + "/turns", json={"user_input": "기다려"})).json()
        await asyncio.wait_for(started.wait(), 2)
        assert (await client.post(url + "/turns", json={})).status_code == 409
        assert (await client.delete(url)).status_code == 409
        job_url = "jobs/" + job["job_id"]
        assert (await client.post(job_url + "/cancel")).json()["status"] == "cancelled"
        assert "job_cancelled" in (await client.get(job_url + "/events")).text
        assert (await client.get("turns/" + job["turn_id"])).json()["user_input"] == "기다려"


def test_restart_recovery(client, config):
    completed = create(client, auto_start_first_turn=True)["initial_job"]
    events(client, completed)
    no_beats = create(client)["active_branch"]["root_turn_id"]
    with client.app.state.sessions.begin() as db:
        assert db.scalar(text("PRAGMA user_version")) == 1
        assert db.scalar(text("PRAGMA foreign_keys")) == 1
        assert db.scalar(text("PRAGMA journal_mode")) == "wal"
        db.get(GenerationJob, completed["job_id"]).status = "generating"
        pending = GenerationJob(job_type="turn", turn_id=no_beats)
        db.add(pending)
        for tid in (no_beats, completed["turn_id"]):
            db.get(Turn, tid).status = "generating"
    with TestClient(create_app(config)) as restarted:
        for job in [pending.id, completed["job_id"]]:
            assert (
                restarted.get("/api/jobs/" + job).json()["error"]
                == "서버가 재시작되어 작업이 중단되었습니다"
            )
            assert "job_failed" in restarted.get(f"/api/jobs/{job}/events").text
        assert restarted.get("/api/turns/" + no_beats).json()["status"] == "failed"
        assert (
            restarted.get("/api/turns/" + completed["turn_id"]).json()["status"] == "partial_failed"
        )


def test_ten_turns_and_nested_fork_history(client):
    result = create(client, context={"world": {"style_anchor": "수채화"}})
    story = result["story"]["id"]
    main = result["active_branch"]["id"]
    turns = [generate(client, story, user_input=f"장면 {i}") for i in range(1, 11)]
    assert turns[-1]["context_snapshot"]["world"]["style_anchor"] == "수채화"
    assert len(turns[-1]["context_snapshot"]["characters"]) == 2
    fork = generate(client, story, from_turn_id=turns[3]["id"], user_input="다른 길")
    generate(client, story, user_input="두 번째 갈림길")
    last = generate(client, story, from_turn_id=fork["id"], user_input="돌아간다")
    assert client.delete("/api/branches/" + fork["branch_id"]).status_code == 204
    replay = client.get("/api/branches/" + last["branch_id"] + "/replay").json()
    assert [t["id"] for t in replay] == [t["id"] for t in turns[:4]] + [fork["id"], last["id"]]
    assert client.get("/api/branches/" + main + "/turns").json() == turns


def test_not_configured_reports_degraded_without_secret(config):
    config.ai_provider = "gpstation"
    config.gpstation_api_url = ""
    config.gpstation_api_token = "sensitive-value"
    with TestClient(create_app(config)) as client:
        assert client.get("/api/health").json()["status"] == "degraded"
        catalog = client.get("/api/ai/catalog")
        assert catalog.json()["error"] and config.gpstation_api_token not in catalog.text
        response = client.post("/api/stories/quickstart-draft", json={"premise": "밤"})
        assert response.status_code == 502 and config.gpstation_api_token not in response.text


def test_regeneration_preserves_manual_context_and_existing_image_on_llm_failure(
    client, monkeypatch
):
    story = create(client)["story"]["id"]
    t = generate(client, story, user_input="창문을 닫아")
    url = "/api/turns/" + t["id"]
    ctx = t["context_snapshot"]
    ctx["world"]["style_anchor"] = "고정 수채화"
    ctx["world"]["style_anchor_pinned"] = True
    ctx["memory"]["facts"].append({"id": "manual-pin", "text": "반드시 유지할 단서", "pinned": True})
    assert client.patch(url + "/context", json={"context": ctx}).status_code == 200

    # Successful regeneration preserves manual edits & pinned facts.
    regen = client.post(url + "/regenerate").json()
    events(client, regen)
    after = client.get(url).json()
    assert after["context_snapshot"]["world"]["style_anchor"] == "고정 수채화"
    assert any(f["id"] == "manual-pin" for f in after["context_snapshot"]["memory"]["facts"])

    # Failed LLM regeneration keeps the already-completed image intact.
    async def fail_scene(*args):
        raise RuntimeError("llm failure")

    with monkeypatch.context() as patch:
        patch.setattr(client.app.state.provider, "generate_scene", fail_scene)
        failed = client.post(url + "/regenerate").json()
        events(client, failed, "failed")
    preserved = client.get(url).json()
    assert preserved["image_status"] == "completed" and preserved["status"] == "completed"
