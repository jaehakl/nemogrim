import type { SearchKind, SearchPage, Track } from '@shared/types'

export interface RemotePlaylist {
  id: string
  title: string
  kind: 'liked' | 'account'
  editable: boolean
  thumb: string | null
}

export interface RemoteContent {
  reorderable: boolean
  entries: { setId: string; track: Track }[]
}

export type EditAction =
  | { type: 'add'; trackId: string }
  | { type: 'remove'; setId: string; trackId: string }
  | { type: 'move'; setId: string; before: string | null }
  | { type: 'rename'; title: string }

/** 앱이 유튜브 뮤직에 요청하는 전부. 테스트에서는 가짜로 바꿔 끼운다. */
export interface YoutubeApi {
  playlists(): Promise<RemotePlaylist[]>
  content(playlistId: string): Promise<RemoteContent>
  search(query: string, kind: SearchKind, next?: string): Promise<SearchPage>
  create(title: string): Promise<string>
  remove(playlistId: string): Promise<void>
  edit(playlistId: string, actions: EditAction[]): Promise<void>
}
