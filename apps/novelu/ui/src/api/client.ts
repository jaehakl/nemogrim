import type {
  Beat,
  Branch,
  BranchTree,
  Catalog,
  Draft,
  Health,
  HubEntry,
  ImageAccepted,
  Job,
  Models,
  Sessions,
  Slot,
  StoryContext,
  StoryCreated,
  StorySettings,
  StoryWithBranches,
  Turn,
  TurnAccepted,
} from './types'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (response.status === 204) return undefined as T
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = body?.detail
    throw new ApiError(
      response.status,
      typeof detail === 'string'
        ? detail
        : response.status === 422
          ? '입력 내용을 확인해 주세요.'
          : '요청을 처리하지 못했습니다 (' + response.status + ').',
    )
  }
  return response.json()
}

export type Prompts = Pick<Turn, 'image_prompt' | 'negative_prompt'>
export type BeatEdit = Omit<Beat, 'id' | 'turn_id' | 'order_index'>
export const api = {
  hub: () => request<HubEntry[]>('/stories'),
  draft: (input: Models & { premise: string; style_preset: string }) =>
    request<Draft>('/stories/quickstart-draft', 'POST', input),
  create: ({ title, premise, context, opening_input_suggestion }: Draft, settings: Models) =>
    request<StoryCreated>('/stories', 'POST', {
      title,
      premise,
      context,
      settings,
      auto_start_first_turn: true,
      first_turn_input: opening_input_suggestion,
    }),
  story: (id: string) => request<StoryWithBranches>('/stories/' + id),
  update: (id: string, body: { active_branch_id?: string; settings?: StorySettings }) =>
    request<StoryWithBranches>('/stories/' + id, 'PATCH', body),
  remove: (id: string) => request<void>('/stories/' + id, 'DELETE'),
  tree: (id: string) => request<BranchTree>('/stories/' + id + '/branches'),
  rename: (id: string, name: string) => request<Branch>('/branches/' + id, 'PATCH', { name }),
  deleteBranch: (id: string) => request<void>('/branches/' + id, 'DELETE'),
  history: (id: string, replay: boolean) =>
    request<Turn[]>('/branches/' + id + (replay ? '/replay' : '/turns')),
  turn: (id: string) => request<Turn>('/turns/' + id),
  append: (id: string, branch_id: string, user_input: string, from_turn_id?: string) =>
    request<TurnAccepted>('/stories/' + id + '/turns', 'POST', {
      branch_id,
      user_input,
      is_auto_continue: !user_input.trim(),
      from_turn_id,
    }),
  regenerate: (id: string, as_new_branch = false) =>
    request<TurnAccepted>('/turns/' + id + '/regenerate', 'POST', { as_new_branch }),
  image: (id: string) => request<ImageAccepted>('/turns/' + id + '/regenerate-image', 'POST', {}),
  prompts: (id: string, prompts: Prompts) => request<Turn>('/turns/' + id, 'PATCH', prompts),
  context: (id: string, context: StoryContext) =>
    request<Turn>('/turns/' + id + '/context', 'PATCH', { context }),
  beat: (id: string, body: BeatEdit) => request<Beat>('/beats/' + id, 'PATCH', body),
  job: (id: string) => request<Job>('/jobs/' + id),
  cancel: (id: string) => request<Job>('/jobs/' + id + '/cancel', 'POST'),
  health: () => request<Health>('/health'),
  catalog: () => request<Catalog>('/ai/catalog'),
  refresh: () => request<Catalog>('/ai/catalog/refresh', 'POST'),
  sessions: () => request<Sessions>('/ai/sessions'),
  release: (slot: Slot | 'all') => request<Sessions>('/ai/sessions/release', 'POST', { slot }),
}
