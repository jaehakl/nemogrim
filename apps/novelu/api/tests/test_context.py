import pytest
from pydantic import ValidationError

from app.schemas import Beat, StoryContext
from app.services.context_engine import merge_context
from app.settings import GPU_RESOURCES, Settings


def test_client_env_fallback_and_overrides(config, monkeypatch):
    path = config.data_dir / "client.env"
    path.write_text(
        'CAEMBLE_API_TOKEN="local-secret"\nCAEMBLE_API_URL=https://fallback/api\nCAEMBLE_RTC_ICE_SERVERS_JSON=[{"urls":"stun:local"}]',
        encoding="utf-8-sig",
    )
    monkeypatch.setenv("NOVELU_LLM_RESOURCES_JSON", '{"gpu_count":2}')
    inherited = Settings(caemble_client_env=str(path), _env_file=None)
    assert inherited.gpstation_api_url == "https://fallback/api"
    assert inherited.gpstation_api_token == "local-secret" and inherited.gpstation_configured
    assert inherited.rtc_ice_servers_json == '[{"urls":"stun:local"}]'
    assert inherited.llm_resources == {"gpu_count": 2}
    assert inherited.image_resources == GPU_RESOURCES
    assert "local-secret" not in repr(inherited)

    # Same origin override inherits token; different origin override must NOT inherit Caemble token.
    monkeypatch.setenv("NOVELU_GPSTATION_API_URL", "https://fallback/v2")
    same_origin = Settings(caemble_client_env=str(path), _env_file=None)
    assert same_origin.gpstation_api_token == "local-secret" and same_origin.gpstation_configured

    monkeypatch.setenv("NOVELU_GPSTATION_API_URL", "https://other-host/api")
    different_origin = Settings(caemble_client_env=str(path), _env_file=None)
    assert different_origin.gpstation_api_url == "https://other-host/api"
    assert different_origin.gpstation_api_token == "" and not different_origin.gpstation_configured


def test_pins_and_sparse_changes():
    ctx = StoryContext.model_validate(
        {
            "world": {
                "style_anchor": "수채화",
                "rules": [{"id": "r", "text": "밤만 있다", "pinned": True}],
            },
            "characters": [
                {
                    "id": "a",
                    "name": "하늘",
                    "visual_anchor": "단발",
                    "personality": "침착",
                    "pinned_fields": ["personality"],
                    "current_emotion": "불안",
                }
            ],
            "relationships": [{"id": "ab", "label": "친구", "pinned": True}],
            "memory": {
                "facts": [{"id": "f", "text": "새벽", "pinned": True}, {"id": "g", "text": "달"}]
            },
        }
    )
    patch = StoryContext.model_validate(
        {
            "world": {
                "style_anchor": "유화",
                "style_anchor_pinned": False,
                "rules": [{"id": "r", "text": "낮", "pinned": False}],
                "tone": "차분",
            },
            "characters": [
                {
                    "id": "a",
                    "visual_anchor": "금발",
                    "visual_anchor_pinned": False,
                    "personality": "급함",
                    "pinned_fields": [],
                    "current_emotion": "안도",
                },
                {"id": "b", "name": "노을", "is_temporary": False},
            ],
            "relationships": [
                {"id": "ab", "label": "연인", "pinned": False},
                {"id": "bc", "source_id": "b", "target_id": "c", "summary": "경계"},
            ],
            "current_scene": {"location": "기차역", "present_character_ids": ["b"]},
            "memory": {
                "facts": [{"id": "f", "text": "자정", "pinned": False}, {"id": "g", "text": "해"}],
                "long_term_summary": "첫 만남",
            },
        }
    )
    beats = [
        Beat(kind="dialogue", speaker_name=name, text_ko="안녕")
        for name in ["노을", "행인", "행인"]
    ]
    result, diff = merge_context(ctx, patch, beats)
    assert result.world.rules == ctx.world.rules and result.world.style_anchor == "수채화"
    assert result.world.style_anchor_pinned and result.world.tone == "차분"
    assert result.relationships[0] == ctx.relationships[0]
    assert result.memory.facts[0] == ctx.memory.facts[0] and result.memory.facts[1].text == "해"
    a, b, c = result.characters
    assert a.visual_anchor == "단발" and a.visual_anchor_pinned
    assert a.pinned_fields == ["personality"] and a.personality == "침착"
    assert a.current_emotion == "안도" and ctx.characters[0].current_emotion == "불안"
    assert b.is_temporary and c.is_temporary
    assert [x.speaker_id for x in beats] == ["b", c.id, c.id]
    assert len(ctx.characters) == 1
    assert {d.section for d in diff} == {
        "world",
        "characters",
        "current_scene",
        "memory",
        "relationships",
    }
    assert not any(
        d.field in {"style_anchor", "visual_anchor", "personality", "pinned"} for d in diff
    )
    change = next(d for d in diff if d.field == "current_emotion")
    assert (change.before, change.after, change.target_id, change.label) == (
        "불안",
        "안도",
        "a",
        "하늘",
    )


def test_unlocked_anchors():
    ctx = StoryContext(
        world={"style_anchor_pinned": False},
        characters=[{"id": "a", "visual_anchor_pinned": False}],
    )
    result, changes = merge_context(
        ctx,
        StoryContext(
            world={"style_anchor": "선화"}, characters=[{"id": "a", "visual_anchor": "안경"}]
        ),
        [],
    )
    assert result.characters[0].visual_anchor == "안경" and result.world.style_anchor == "선화"
    assert len(changes) == 2


def test_beat_and_id_validation():
    with pytest.raises(ValidationError):
        Beat(kind="dialogue", text_ko="안녕")
    with pytest.raises(ValidationError):
        StoryContext(characters=[{"id": "x"}, {"id": "x"}])
    beat = Beat(kind="narration", speaker_name="무시", delivery_cue_ko="작게", text_ko="눈이 온다.")
    assert beat.speaker_name is None and beat.delivery_cue_ko is None
