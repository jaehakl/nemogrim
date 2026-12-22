from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Kind = Literal["narration", "dialogue"]
SlotName = Literal["llm", "image", "all"]


def new_id() -> str:
    return str(uuid4())


class Item(BaseModel):
    id: Text = Field(default_factory=new_id)


class Note(Item):
    text: Text
    pinned: bool = False


class World(BaseModel):
    title: str = ""
    genre: str = ""
    tone: str = ""
    premise: str = ""
    style_anchor: str = ""
    style_anchor_pinned: bool = True
    rules: list[Note] = []


class Character(Item):
    name: str = ""
    role: str = ""
    is_temporary: bool = False
    personality: str = ""
    speech_style: str = ""
    visual_anchor: str = ""
    visual_anchor_pinned: bool = True
    current_outfit: str = ""
    current_emotion: str = ""
    current_location: str = ""
    recent_knowledge: str = ""
    pinned_fields: list[str] = []


class Relationship(Item):
    source_id: str = ""
    target_id: str = ""
    label: str = ""
    summary: str = ""
    recent_change: str = ""
    pinned: bool = False


class CurrentScene(BaseModel):
    location: str = ""
    time_of_day: str = ""
    weather: str = ""
    lighting_mood: str = ""
    atmosphere: str = ""
    present_character_ids: list[str] = []
    ongoing_situation: str = ""


class Memory(BaseModel):
    long_term_summary: str = ""
    facts: list[Note] = []


class StoryContext(BaseModel):
    world: World = Field(default_factory=World)
    characters: list[Character] = []
    relationships: list[Relationship] = []
    current_scene: CurrentScene = Field(default_factory=CurrentScene)
    memory: Memory = Field(default_factory=Memory)

    @model_validator(mode="after")
    def unique_ids(self) -> Self:
        for items in (self.characters, self.relationships, self.world.rules, self.memory.facts):
            if len({item.id for item in items}) != len(items):
                raise ValueError("같은 목록에 중복된 ID가 있습니다.")
        return self


class ContextChange(BaseModel):
    section: Literal["world", "characters", "relationships", "current_scene", "memory"]
    target_id: str | None = None
    field: str
    before: Any
    after: Any
    label: str


class Beat(BaseModel):
    kind: Kind
    speaker_id: Text | None = None
    speaker_name: Text | None = None
    text_ko: Text
    delivery_cue_ko: str | None = None

    @model_validator(mode="after")
    def check_speaker(self) -> Self:
        if self.kind == "narration":
            self.speaker_id = self.speaker_name = self.delivery_cue_ko = None
        elif not (self.speaker_id or self.speaker_name):
            raise ValueError("대사에는 화자가 필요합니다.")
        return self


class Scene(BaseModel):
    summary: Text
    beats: list[Beat] = Field(min_length=1)
    image_prompt: Text
    negative_prompt: str = ""
    # Sparse proposal. Only explicitly supplied fields participate in merging.
    context_diff: StoryContext = Field(default_factory=StoryContext)


class QuickStartRequest(BaseModel):
    premise: Text
    style_preset: str = "서정적 애니메이션풍"
    llm_model: str | None = None
    image_model: str | None = None


class QuickStartDraft(BaseModel):
    title: Text
    premise: Text
    context: StoryContext
    opening_input_suggestion: Text


class ImageOptions(BaseModel):
    image_model: str | None = None
    width: int | None = None
    height: int | None = None
    steps: int | None = Field(None, gt=0)
    true_cfg_scale: float | None = Field(None, ge=0, allow_inf_nan=False)


class StorySettings(ImageOptions):
    model_config = ConfigDict(extra="allow")
    llm_model: str | None = None
    scene_length: Literal["short", "normal", "long"] = "normal"
    writing_style: str = ""
    display_mode: Literal["complete", "text_first"] = "complete"


class StoryCreate(BaseModel):
    title: Text
    premise: Text
    context: StoryContext
    settings: StorySettings = Field(default_factory=StorySettings)
    auto_start_first_turn: bool = False
    first_turn_input: str = ""


class StoryPatch(BaseModel):
    title: Text | None = None
    active_branch_id: Text | None = None
    settings: StorySettings | None = None


class BranchPatch(BaseModel):
    name: Text


class TurnCreate(BaseModel):
    user_input: str = ""
    is_auto_continue: bool = False
    branch_id: Text | None = None
    from_turn_id: Text | None = None
    branch_name: Text | None = None


class TurnPatch(BaseModel):
    summary: str | None = None
    image_prompt: Text | None = None
    negative_prompt: str | None = None


class Regenerate(BaseModel):
    as_new_branch: bool = False
    branch_name: Text | None = None


class ImageRequest(ImageOptions):
    image_prompt: Text | None = None
    negative_prompt: str | None = None


class BeatPatch(BaseModel):
    kind: Kind | None = None
    speaker_id: Text | None = None
    speaker_name: Text | None = None
    text_ko: Text | None = None
    delivery_cue_ko: str | None = None


class ContextEdit(BaseModel):
    context: StoryContext


class ReleaseSessions(BaseModel):
    slot: SlotName = "all"


class ReadModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str


class BranchDetail(ReadModel):
    story_id: str
    name: str
    root_turn_id: str
    head_turn_id: str
    created_at: datetime


class StoryDetail(ReadModel):
    title: str
    premise: str
    active_branch_id: str
    settings: StorySettings
    created_at: datetime
    updated_at: datetime


class BeatDetail(Beat, ReadModel):
    turn_id: str
    order_index: int


class TreeNode(ReadModel):
    parent_turn_id: str | None
    branch_id: str
    turn_index: int
    summary: str
    status: str
    image_status: str
    image_url: str | None
    created_at: datetime


class TurnDetail(TreeNode):
    story_id: str
    user_input: str
    is_auto_continue: bool
    image_prompt: str
    negative_prompt: str
    image_meta: dict[str, Any]
    beats: list[BeatDetail]
    context_snapshot: StoryContext
    context_diff: list[ContextChange]


class JobDetail(ReadModel):
    story_id: str | None
    turn_id: str | None
    job_type: str
    status: str
    stage: str
    progress: dict[str, Any]
    error: str | None
    created_at: datetime
    updated_at: datetime


class ImageAccepted(BaseModel):
    job_id: str
    turn_id: str


class TurnAccepted(ImageAccepted):
    branch_id: str


class StoryCreated(BaseModel):
    story: StoryDetail
    active_branch: BranchDetail
    initial_job: TurnAccepted | None = None


class HubEntry(StoryDetail):
    turn_count: int
    branch_count: int
    active_branch_name: str
    thumbnail_url: str | None
    latest_turn: TreeNode | None


class StoryWithBranches(StoryDetail):
    branches: list[BranchDetail]


class BranchTree(BaseModel):
    active_branch_id: str
    branches: list[BranchDetail]
    nodes: list[TreeNode]


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    ai_provider: str
    gpstation_configured: bool
    db_ok: bool
    launchers_online: int
    ai_worker_available: bool


class ModelList(BaseModel):
    default_model: str | None
    models: list[dict[str, Any]]


class Catalog(BaseModel):
    provider: str
    llm: ModelList
    qwen_image: ModelList
    launchers: list[dict[str, Any]]
    error: str | None


class SlotStatus(BaseModel):
    open: bool
    job_id: str | None
    last_used_at: float | None
    busy: bool
    model_last_used: str | None
    error: str | None
    resources: dict[str, Any] | None = None


class SessionStatus(BaseModel):
    keep_warm_sessions: bool
    idle_ttl_seconds: int
    slots: dict[Literal["llm", "image"], SlotStatus]
