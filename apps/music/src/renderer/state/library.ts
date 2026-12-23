import type { Account, Library, LibraryTrack, Playlist, SmartPlaylist, Track } from '@shared/types'
import { api } from '../lib/api'
import { createStore } from '../lib/store'
import { attempt } from './feedback'

export interface LibraryState extends Library {
  loaded: boolean
  trackById: ReadonlyMap<string, LibraryTrack>
  playlistById: ReadonlyMap<string, Playlist>
  smartById: ReadonlyMap<number, SmartPlaylist>
}

export const library = createStore<LibraryState>({
  loaded: false, tracks: [], playlists: [], folders: [], smart: [], undo: null,
  trackById: new Map(), playlistById: new Map(), smartById: new Map(),
})

export const account = createStore<Account>({ status: 'checking', syncing: false, error: null, syncedAt: null })

const byId = <K, T extends { id: K }>(items: T[]) => new Map(items.map((item) => [item.id, item]))

/** 바뀌지 않은 항목은 이전 객체를 그대로 써서 목록 전체가 다시 그려지지 않게 한다. */
function reuse<K, T extends { id: K }>(next: T[], previous: ReadonlyMap<K, T>): T[] {
  return next.map((item) => {
    const old = previous.get(item.id)
    return old && JSON.stringify(old) === JSON.stringify(item) ? old : item
  })
}

let latest = 0

export async function refreshLibrary(): Promise<void> {
  const request = ++latest
  const next = await api.getLibrary()
  if (request !== latest) return
  const state = library.get()
  const tracks = reuse(next.tracks, state.trackById)
  const playlists = reuse(next.playlists, state.playlistById)
  const smart = reuse(next.smart, state.smartById)
  library.set({
    loaded: true, tracks, playlists, smart, folders: next.folders, undo: next.undo,
    trackById: byId(tracks), playlistById: byId(playlists), smartById: byId(smart),
  })
}

/** 검색 결과처럼 아직 저장되지 않은 곡도 같은 모양으로 다룬다. */
export const asLibraryTrack = (track: Track): LibraryTrack =>
  library.get().trackById.get(track.id) ?? {
    ...track, memo: '', tags: [], playedAt: [], listenedMs: 0, starts: 0, skips: 0, lastStartedAt: null, suggestedAt: null, suggestedOnly: false,
  }

export function connectLibrary(): void {
  api.on('libraryChanged', () => attempt(refreshLibrary))
  attempt(refreshLibrary)
}

export function connectAccount(): void {
  let received = false
  api.on('accountChanged', (value) => {
    received = true
    account.set(value)
  })
  attempt(async () => {
    const value = await api.getAccount()
    if (!received) account.set(value)
  })
}
