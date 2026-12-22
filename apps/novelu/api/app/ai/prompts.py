import json

from ..schemas import QuickStartRequest, StoryContext, StorySettings


def encode(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


DRAFT_FORMAT = """출력 형식 (JSON 객체 하나만 출력, 마크다운/설명 금지):
{
  "title": "스토리 제목",
  "premise": "2~3문장의 한국어 줄거리 전제",
  "opening_input_suggestion": "첫 장면에서 바로 시작할 행동/상황 한 문장",
  "context": {
    "world": {
      "title": "세계관 이름",
      "genre": "장르",
      "tone": "분위기와 문체",
      "premise": "세계관 요약",
      "style_anchor": "요청된 화풍 기반의 일관된 그림체 묘사",
      "style_anchor_pinned": true,
      "rules": [{"id": "rule-1", "text": "핵심 규칙", "pinned": false}]
    },
    "characters": [
      {
        "id": "char-1",
        "name": "인물 이름",
        "role": "역할",
        "is_temporary": false,
        "personality": "성격",
        "speech_style": "말투",
        "visual_anchor": "머리·눈·체형 등 변하지 않는 외형 묘사",
        "visual_anchor_pinned": true,
        "current_outfit": "현재 복장",
        "current_emotion": "현재 감정",
        "current_location": "현재 위치",
        "recent_knowledge": "현재 알고 있는 정보",
        "pinned_fields": []
      }
    ],
    "relationships": [
      {
        "id": "rel-1",
        "source_id": "char-1",
        "target_id": "char-2",
        "label": "관계명",
        "summary": "관계 설명",
        "recent_change": "",
        "pinned": false
      }
    ],
    "current_scene": {
      "location": "첫 장면 장소",
      "time_of_day": "시간대",
      "weather": "날씨",
      "lighting_mood": "조명 분위기",
      "atmosphere": "현장 분위기",
      "present_character_ids": ["char-1", "char-2"],
      "ongoing_situation": "현재 상황"
    },
    "memory": {
      "long_term_summary": "초기 배경 요약",
      "facts": [{"id": "fact-1", "text": "중요 사실", "pinned": false}]
    }
  }
}"""

SCENE_FORMAT = """출력 형식 (JSON 객체 하나만 출력, 마크다운/설명 금지):
{
  "summary": "이번 장면을 한 줄로 요약한 순수 한국어 문장",
  "beats": [
    {"kind": "narration", "text_ko": "1~3문장의 순수 한국어 지문"},
    {
      "kind": "dialogue",
      "speaker_id": "기존 캐릭터 id 또는 새 고유 id",
      "speaker_name": "화자 이름",
      "text_ko": "따옴표나 지문 없이 화자의 순수 한국어 대사만",
      "delivery_cue_ko": "낮게 속삭이며"
    }
  ],
  "image_prompt": "Detailed English prompt for Qwen-Image 2.1 (16:9 wide cinematic visual novel CG, style anchor, location, lighting, each present character's visual anchor, current outfit, pose, gaze and expression, no text or subtitles)",
  "negative_prompt": "text, watermark, subtitles, speech bubble, blurry",
  "context_diff": {
    "characters": [{"id": "기존 id", "current_emotion": "변경된 감정"}],
    "current_scene": {"location": "변경된 경우에만 기재", "ongoing_situation": "현재 상황 갱신"},
    "memory": {
      "long_term_summary": "지금까지의 누적 줄거리 간결 요약",
      "facts": [{"id": "fact-new", "text": "새로 생긴 핵심 단서나 사건", "pinned": false}]
    }
  }
}"""


def draft_prompt(request: QuickStartRequest) -> tuple[str, str]:
    system = (
        "당신은 한국어 비주얼노벨의 시작 설정을 설계하는 작가입니다.\n"
        "- 반드시 순수 한국어(한글)로만 작성하세요. 중국어 한자나 불필요한 영어 단어를 절대 섞지 마세요.\n"
        "- 주요 등장인물 2명의 고유 id, 이름, 성격, 말투, 고정 외형(visual_anchor), 현재 복장, 관계, 첫 장면 환경을 구체적으로 작성하세요.\n"
        "- style_anchor_pinned와 visual_anchor_pinned는 true로 유지하세요.\n"
        "- 반드시 아래 JSON 형식에 맞는 유효한 JSON 객체 하나만 출력하세요.\n\n"
        + DRAFT_FORMAT
    )
    return system, encode({"premise": request.premise, "style_preset": request.style_preset})


def scene_prompt(
    context: StoryContext, user_input: str, auto: bool, history: list[dict], settings: StorySettings
) -> tuple[str, str]:
    length_guide = {
        "short": "3~5개 비트(대사 1~3개)",
        "normal": "4~8개 비트(대사 2~4개)",
        "long": "7~12개 비트(대사 3~6개)",
    }.get(settings.scene_length, "4~8개 비트(대사 2~4개)")
    system = (
        "당신은 한국어 비주얼노벨의 작가이자 장면 감독입니다.\n"
        "- 기존 컨텍스트와 직전 장면을 자연스럽게 이어, 한 장의 CG로 표현할 수 있는 다음 장면을 쓰세요.\n"
        "- 사용자가 지시한 등장인물의 행동, 대사, 사건, 분위기를 임의로 회피하거나 설교하지 말고 충실하게 장면에 반영하세요. 자동 진행(is_auto_continue=true)이면 직전 흐름을 자연스럽게 이어 가세요.\n"
        "- [언어 규칙 — 매우 중요] summary, beats[].text_ko, beats[].delivery_cue_ko, context_diff의 모든 텍스트는 반드시 100% 자연스러운 순수 한국어(한글)로만 작성하세요. 중국어 간체/번체 한자나 불필요한 영어 단어를 절대 섞지 마세요.\n"
        "- 영어는 오직 image_prompt와 negative_prompt 필드에만 사용하세요.\n"
        f"- 분량은 {length_guide}로 구성하세요. narration은 지문만, dialogue는 순수 발화만 text_ko에 넣고 speaker_id, speaker_name, delivery_cue_ko를 채우세요.\n"
        "- image_prompt는 Qwen-Image 2.1용 영어 묘사입니다. 16:9 wide cinematic visual novel CG 한 장으로, 작품 화풍 앵커, 현재 장소·시간·날씨·조명, 현장에 있는 인물의 고정 외형 앵커·현재 복장·포즈·표정·시선을 구체적으로 담고 글자/자막은 배제하세요.\n"
        "- context_diff에는 이번 장면에서 실제로 바뀐 항목만 부분 객체로 반환하세요. 잠긴(pinned) 항목은 수정하지 마세요.\n"
        "- 반드시 아래 JSON 형식에 맞는 유효한 JSON 객체 하나만 출력하세요.\n\n"
        + SCENE_FORMAT
    )
    return system, encode(
        {
            "context": context.model_dump(),
            "recent_turns": history,
            "user_input": user_input,
            "is_auto_continue": auto,
            "scene_length": settings.scene_length,
            "writing_style": settings.writing_style,
        }
    )
