export interface Note {
  id: string
  text: string
  pinned: boolean
}

export interface World {
  title: string
  genre: string
  tone: string
  premise: string
  style_anchor: string
  style_anchor_pinned: boolean
  rules: Note[]
}

export interface Character {
  id: string
  name: string
  role: string
  is_temporary: boolean
  personality: string
  speech_style: string
  visual_anchor: string
  visual_anchor_pinned: boolean
  current_outfit: string
  current_emotion: string
  current_location: string
  recent_knowledge: string
  pinned_fields: string[]
}

export interface Relationship {
  id: string
  source_id: string
  target_id: string
  label: string
  summary: string
  recent_change: string
  pinned: boolean
}

export interface StoryContext {
  world: World
  characters: Character[]
  relationships: Relationship[]
  current_scene: {
    location: string
    time_of_day: string
    weather: string
    lighting_mood: string
    atmosphere: string
    present_character_ids: string[]
    ongoing_situation: string
  }
  memory: { long_term_summary: string; facts: Note[] }
}

export interface ContextChange {
  section: keyof StoryContext
  target_id: string | null
  field: string
  before: unknown
  after: unknown
  label: string
}

export interface Beat {
  id: string
  turn_id: string
  order_index: number
  kind: 'narration' | 'dialogue'
  speaker_id: string | null
  speaker_name: string | null
  text_ko: string
  delivery_cue_ko: string | null
}

export interface Models {
  llm_model: string | null
  image_model: string | null
}

export interface StorySettings extends Models {
  width: number | null
  height: number | null
  steps: number | null
  true_cfg_scale: number | null
  scene_length: 'short' | 'normal' | 'long'
  writing_style: string
  display_mode: 'complete' | 'text_first'
}

export interface Draft {
  title: string
  premise: string
  context: StoryContext
  opening_input_suggestion: string
}

export interface Story {
  id: string
  title: string
  premise: string
  active_branch_id: string
  settings: StorySettings
  created_at: string
  updated_at: string
}

export interface Branch {
  id: string
  name: string
  story_id: string
  root_turn_id: string
  head_turn_id: string
  created_at: string
}

export interface StoryWithBranches extends Story {
  branches: Branch[]
}

export interface TreeNode {
  id: string
  parent_turn_id: string | null
  branch_id: string
  turn_index: number
  summary: string
  status: 'completed' | 'generating' | 'partial_failed' | 'failed' | 'cancelled'
  image_status: 'none' | 'pending' | 'generating' | 'completed' | 'failed' | 'cancelled'
  image_url: string | null
  created_at: string
}

export interface BranchTree {
  active_branch_id: string
  branches: Branch[]
  nodes: TreeNode[]
}

export interface HubEntry extends Story {
  turn_count: number
  branch_count: number
  active_branch_name: string
  thumbnail_url: string | null
  latest_turn: TreeNode | null
}

export interface Turn extends TreeNode {
  story_id: string
  user_input: string
  is_auto_continue: boolean
  image_prompt: string
  negative_prompt: string
  image_meta: Record<string, unknown>
  beats: Beat[]
  context_snapshot: StoryContext
  context_diff: ContextChange[]
}

export interface ImageAccepted {
  job_id: string
  turn_id: string
}
export interface TurnAccepted extends ImageAccepted {
  branch_id: string
}
export interface StoryCreated {
  story: Story
  active_branch: Branch
  initial_job?: TurnAccepted | null
}

export interface Job {
  id: string
  story_id: string | null
  turn_id: string | null
  job_type: 'turn' | 'regenerate' | 'image'
  status: 'pending' | 'generating' | 'completed' | 'cancelled' | 'failed'
  stage: 'pending' | 'llm' | 'image' | 'completed' | 'cancelled' | 'failed'
  progress: { step?: number; total_steps?: number }
  error: string | null
  created_at: string
  updated_at: string
}

export interface Health {
  status: 'ok' | 'degraded'
  ai_provider: string
  gpstation_configured: boolean
  db_ok: boolean
  launchers_online: number
  ai_worker_available: boolean
}

export interface ModelList {
  default_model: string | null
  models: { name: string }[]
}

export interface Catalog {
  provider: string
  llm: ModelList
  qwen_image: ModelList
  launchers: Record<string, unknown>[]
  error: string | null
}

export type Slot = 'llm' | 'image'
export interface SlotStatus {
  open: boolean
  job_id: string | null
  last_used_at: number | null
  busy: boolean
  model_last_used: string | null
  error: string | null
  resources?: Record<string, unknown> | null
}
export interface Sessions {
  keep_warm_sessions: boolean
  idle_ttl_seconds: number
  slots: Record<Slot, SlotStatus>
}
