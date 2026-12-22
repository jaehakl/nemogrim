import type { Edit, Favorite, ImportResult, Library, Video } from '@shared/types'
import { api } from '../lib/api'
import { createStore } from '../lib/store'
import { toast } from './feedback'

export interface LibraryState extends Library {
  loaded: boolean
  videoById: ReadonlyMap<number, Video>
  favoriteById: ReadonlyMap<number, Favorite>
  editById: ReadonlyMap<number, Edit>
}

export const library = createStore<LibraryState>({
  loaded: false, videos: [], favorites: [], edits: [],
  videoById: new Map(), favoriteById: new Map(), editById: new Map(),
})

/** 바뀌지 않은 항목은 이전 객체를 그대로 써서 목록 전체가 다시 그려지지 않게 한다. */
function reuse<T extends { id: number }>(next: T[], previous: ReadonlyMap<number, T>): T[] {
  return next.map((item) => {
    const old = previous.get(item.id)
    return old && JSON.stringify(old) === JSON.stringify(item) ? old : item
  })
}

const byId = <T extends { id: number }>(items: T[]) => new Map(items.map((item) => [item.id, item]))

let latest = 0

export async function refreshLibrary(): Promise<void> {
  const request = ++latest
  const next = await api.getLibrary()
  if (request !== latest) return
  const state = library.get()
  const videos = reuse(next.videos, state.videoById)
  const favorites = reuse(next.favorites, state.favoriteById)
  const edits = reuse(next.edits, state.editById)
  library.set({
    loaded: true, videos, favorites, edits,
    videoById: byId(videos), favoriteById: byId(favorites), editById: byId(edits),
  })
}

export function reportImport(result: ImportResult | null): void {
  if (!result) return
  const parts = [`${result.added}개 추가`]
  if (result.duplicates) parts.push(`${result.duplicates}개는 이미 있음`)
  if (result.failures.length) parts.push(`${result.failures.length}개 실패`)
  toast(parts.join(' · '))
  if (result.failures.length) toast(result.failures.slice(0, 3).join('\n'), { tone: 'error' })
}
