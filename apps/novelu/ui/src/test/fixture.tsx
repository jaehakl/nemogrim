import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import type { StoryWithBranches, Turn, Beat, Branch } from '../api/types'
import { App } from '../App'
import { manualDraft, newCharacter } from '../lib/story'

export class Events extends EventTarget {
  static latest: Events | undefined
  static OPEN = 1
  static CLOSED = 2
  readyState = 1
  onerror?: () => void
  close = vi.fn()
  constructor(public url: string) {
    super()
    Events.latest = this
  }
  send(name: string, data: object = {}) {
    act(() => {
      this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }))
    })
  }
}

export function fixture() {
  Events.latest = undefined
  vi.stubGlobal('EventSource', Events)
  const draft = manualDraft('폐역에서의 만남', '수채화')
  draft.title = '폐역의 편지'
  draft.opening_input_suggestion = '봉투를 열어본다'
  draft.context.characters = [
    { ...newCharacter(), name: '서연', id: 'a', is_temporary: true, visual_anchor: '단발' },
  ]
  draft.context.current_scene.location = '승강장'
  const branch: Branch = {
    id: 'b',
    story_id: 's',
    name: '메인',
    root_turn_id: 'root',
    head_turn_id: 't2',
    created_at: '',
  }
  const story: StoryWithBranches = {
    id: 's',
    active_branch_id: 'b',
    branches: [branch],
    title: draft.title,
    premise: draft.premise,
    settings: {
      display_mode: 'complete',
      scene_length: 'normal',
      llm_model: null,
      image_model: null,
      steps: null,
      width: null,
      height: null,
      writing_style: '',
      true_cfg_scale: null,
    },
    created_at: '',
    updated_at: '',
  }
  const base: Beat = {
    id: 'n',
    turn_id: 't2',
    kind: 'narration',
    order_index: 0,
    text_ko: '비가 내렸다.',
    speaker_id: null,
    speaker_name: null,
    delivery_cue_ko: null,
  }
  const head: Turn = {
    ...branch,
    id: 't2',
    turn_index: 2,
    branch_id: branch.id,
    parent_turn_id: 't1',
    summary: '빗속의 대화',
    user_input: '둘이 만난다',
    is_auto_continue: false,
    status: 'completed',
    image_status: 'completed',
    image_url: '/api/media/turns/t2/image',
    image_meta: { seed: 123 },
    image_prompt: 'rain',
    negative_prompt: 'text',
    context_snapshot: draft.context,
    context_diff: [
      {
        section: 'current_scene',
        field: 'location',
        target_id: null,
        before: '역',
        after: '승강장',
        label: '장소',
      },
    ],
    beats: [
      base,
      {
        ...base,
        id: 'd',
        order_index: 1,
        kind: 'dialogue',
        speaker_id: 'a',
        speaker_name: '서연',
        text_ko: '기억해?',
        delivery_cue_ko: '나직하게',
      },
      { ...base, id: 'end', order_index: 2, text_ko: '기차가 떠났다.' },
    ],
  }
  const past: Turn = {
    ...head,
    id: 't1',
    parent_turn_id: 'root',
    turn_index: 1,
    summary: '만남',
    user_input: '편지를 전달한다',
    image_url: '/api/media/turns/t1/image',
    beats: [{ ...base, id: 'old', turn_id: 't1', text_ko: '첫 만남이었다.' }],
  }
  const turns = [past, head]
  const catalog = { default_model: '모델A', models: [{ name: '모델A' }] }
  const slot = { open: true, busy: false, model_last_used: '모델A' }
  const sessions = { slots: { llm: slot, image: slot }, keep_warm_sessions: true, idle_ttl_seconds: 300 }
  const job = { job_id: 'j', turn_id: 't3', branch_id: 'b' }
  const hub = {
    ...story,
    latest_turn: head,
    active_branch_name: '메인',
    turn_count: 2,
    branch_count: 1,
    thumbnail_url: head.image_url,
  }
  const routes: Record<string, unknown> = {
    'GET /stories': [hub],
    'GET /stories/s': story,
    'PATCH /stories/s': story,
    'GET /branches/b/turns': turns,
    'GET /branches/b/replay': turns,
    'GET /health': { ai_provider: 'gpstation', status: 'ok', gpstation_configured: true },
    'GET /ai/catalog': {
      llm: catalog,
      qwen_image: catalog,
      launchers: [{ name: '컴퓨터', status: 'online' }],
    },
    'GET /ai/sessions': sessions,
    'POST /ai/sessions/release': sessions,
    'POST /stories/quickstart-draft': draft,
    'POST /stories': { story, active_branch: branch, initial_job: job },
    'POST /stories/s/turns': job,
    'POST /jobs/j/cancel': { status: 'cancelled' },
    'PATCH /turns/t2/context': head,
    'PATCH /beats/d': head.beats[1],
    'PATCH /turns/t1': past,
    'POST /turns/t1/regenerate-image': { job_id: 'img', turn_id: 't1' },
  }
  const calls: { key: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      const key = options.method + ' ' + url.slice(4)
      calls.push({ key, body: options.body ? JSON.parse(String(options.body)) : null })
      if (!(key in routes)) throw new Error('미등록 요청 ' + key)
      return Response.json(routes[key])
    }),
  )
  function open(path = '/stories/s') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }
  return {
    open,
    routes,
    story,
    head,
    past,
    turns,
    branch,
    calls,
    body: (key: string) => calls.find((c) => c.key === key)?.body,
  }
}

export const button = (name: string) => screen.getByRole('button', { name })
export const click = (name: string) => fireEvent.click(button(name))
export const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
export const key = (key: string) => fireEvent.keyDown(window, { key })
