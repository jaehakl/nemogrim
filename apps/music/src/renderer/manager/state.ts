import type { SearchKind, SmartPlaylist, Track } from '@shared/types'
import { createStore } from '../lib/store'

export type View =
  | { type: 'all' | 'search' | 'queue' | 'stats' }
  /** suggested면 추천으로 들은 곡만 보인다. */
  | { type: 'history'; suggested: boolean }
  | { type: 'playlist'; id: string }
  | { type: 'smart'; id: number }

export const viewKey = (view: View) => ('id' in view ? `${view.type}:${view.id}` : view.type)

/** 다른 목록에 넣을 곡. from이 있으면 옮기기도 할 수 있다. */
export interface PickerRequest {
  trackIds: string[]
  from: { playlistId: string; setIds: string[] } | null
  move: boolean
}

export const ui = createStore<{
  view: View
  picker: PickerRequest | null
  smart: Pick<SmartPlaylist, 'title' | 'rule'> & { id?: number } | null
  duplicates: string | 'all' | null
  /** 태그와 메모를 고칠 곡 */
  details: string[] | null
  /** 유튜브 뮤직 홈의 추천을 고르는 창 */
  home: boolean
}>({ view: { type: 'all' }, picker: null, smart: null, duplicates: null, details: null, home: false })

export const show = (view: View) => ui.set({ view })

export const search = createStore<{ query: string; kind: SearchKind; tracks: Track[]; next: string | null; loading: boolean; searched: boolean }>({
  query: '', kind: 'songs', tracks: [], next: null, loading: false, searched: false,
})

export const TRACK_MIME = 'application/x-nemogrim-tracks'
export const LIST_MIME = 'application/x-nemogrim-list'

export interface DraggedTracks {
  trackIds: string[]
  /** 재생목록에서 끌어온 경우의 출처 */
  from: { playlistId: string; setIds: string[] } | null
  /** 대기열에서 끌어온 경우의 항목 */
  queueKeys: number[] | null
}
