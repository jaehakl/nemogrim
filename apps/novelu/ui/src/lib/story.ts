import type { Character, Draft, StoryContext, TreeNode, Turn } from '../api/types'

export function newCharacter(): Character {
  return {
    id: crypto.randomUUID(),
    name: '',
    role: '',
    is_temporary: false,
    personality: '',
    speech_style: '',
    visual_anchor: '',
    visual_anchor_pinned: true,
    current_outfit: '',
    current_emotion: '',
    current_location: '',
    recent_knowledge: '',
    pinned_fields: [],
  }
}

export function manualDraft(premise: string, style_anchor: string): Draft {
  return {
    title: '',
    premise,
    opening_input_suggestion: '',
    context: {
      world: { title: '', genre: '', tone: '', premise, style_anchor, style_anchor_pinned: true, rules: [] },
      current_scene: {
        location: '',
        time_of_day: '',
        weather: '',
        lighting_mood: '',
        atmosphere: '',
        present_character_ids: [],
        ongoing_situation: '',
      },
      memory: { long_term_summary: '', facts: [] },
      relationships: [],
      characters: [],
    },
  }
}

export function withoutCharacter(context: StoryContext, id: string) {
  const scene = context.current_scene
  return {
    ...context,
    characters: context.characters.filter((c) => c.id !== id),
    relationships: context.relationships.filter((r) => r.source_id !== id && r.target_id !== id),
    current_scene: {
      ...scene,
      present_character_ids: scene.present_character_ids.filter((key) => key !== id),
    },
  }
}

export function toggle(values: string[], key: string) {
  return values.includes(key) ? values.filter((value) => value !== key) : [...values, key]
}

// The backend reuses the turn URL even when a new file has the very same seed.
const versions = new Map<string, string>()
export function markImage(id: string, job: string) {
  versions.set(id, job)
}

export function imageUrl(turn?: TreeNode | Turn | null) {
  if (!turn?.image_url) return undefined
  const version = versions.get(turn.id) ?? ('image_meta' in turn ? turn.image_meta?.seed : null)
  return version == null ? turn.image_url : turn.image_url + '?v=' + encodeURIComponent(String(version))
}
