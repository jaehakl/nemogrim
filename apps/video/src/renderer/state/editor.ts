import type { Clip, Edit } from '@shared/types'
import { api } from '../lib/api'
import { createStore } from '../lib/store'
import { toastError } from './feedback'

interface History {
  past: Clip[][]
  present: Clip[]
  future: Clip[][]
}

export interface EditorState {
  /** 타임라인에 열려 있는 편집본 */
  editId: number | null
  histories: Readonly<Record<number, History>>
  selected: ReadonlySet<string>
}

const HISTORY_LIMIT = 200
const NONE: ReadonlySet<string> = new Set()
const NO_CLIPS: Clip[] = []

export const editor = createStore<EditorState>({ editId: null, histories: {}, selected: NONE })

/** 편집본별 재생헤드. 원본을 보는 동안에도 삽입 위치로 쓴다. */
const playheads = new Map<number, number>()
export const playheadOf = (editId: number) => playheads.get(editId) ?? Infinity
export const setPlayhead = (editId: number, timeMs: number) => void playheads.set(editId, timeMs)

export const clipsOf = (state: EditorState, editId: number | null): Clip[] =>
  (editId === null ? undefined : state.histories[editId]?.present) ?? NO_CLIPS

export function openEdit(edit: Edit): void {
  const { editId, histories } = editor.get()
  if (editId === edit.id && histories[edit.id]) return
  editor.set({
    editId: edit.id,
    selected: NONE,
    histories: histories[edit.id] ? histories : { ...histories, [edit.id]: { past: [], present: edit.clips, future: [] } },
  })
}

export function closeEdit(): void {
  editor.set({ editId: null, selected: NONE })
}

export function selectClips(ids: Iterable<string>): void {
  editor.set({ selected: new Set(ids) })
}

/** 저장 요청이 순서대로 끝나도록 이어 붙인다. */
let saving: Promise<void> = Promise.resolve()

function store(editId: number, history: History): void {
  editor.set((state) => ({ histories: { ...state.histories, [editId]: history } }))
  saving = saving.then(() => api.updateEdit(editId, { clips: history.present })).catch(toastError)
}

export function commitClips(clips: Clip[]): void {
  const { editId, histories } = editor.get()
  if (editId === null || !histories[editId]) return
  const { past, present } = histories[editId]
  store(editId, { past: [...past, present].slice(-HISTORY_LIMIT), present: clips, future: [] })
}

export function undo(): void {
  const { editId, histories } = editor.get()
  const history = editId === null ? undefined : histories[editId]
  if (editId === null || !history?.past.length) return
  store(editId, {
    past: history.past.slice(0, -1), present: history.past.at(-1)!, future: [history.present, ...history.future],
  })
}

export function redo(): void {
  const { editId, histories } = editor.get()
  const history = editId === null ? undefined : histories[editId]
  if (editId === null || !history?.future.length) return
  store(editId, {
    past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1),
  })
}

/** 목록에서 지워진 영상과 편집본을 실행 취소 기록에서도 뺀다. DB에서는 이미 함께 지워졌다. */
export function pruneEditor(videoIds: ReadonlyMap<number, unknown>, editIds: ReadonlyMap<number, unknown>): void {
  const { histories, editId } = editor.get()
  const exists = (clip: Clip) => videoIds.has(clip.videoId)
  const intact = Object.entries(histories).every(([id, history]) =>
    editIds.has(Number(id)) && [history.present, ...history.past, ...history.future].every((clips) => clips.every(exists)))
  if (intact) return
  const keep = (clips: Clip[]) => (clips.every(exists) ? clips : clips.filter(exists))
  editor.set({
    editId: editId !== null && editIds.has(editId) ? editId : null,
    histories: Object.fromEntries(Object.entries(histories).filter(([id]) => editIds.has(Number(id))).map(([id, history]) =>
      [id, { past: history.past.map(keep), present: keep(history.present), future: history.future.map(keep) }])),
  })
}
