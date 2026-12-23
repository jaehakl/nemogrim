import type { Home, SearchKind, SearchPage, Track } from '@shared/types'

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

/** 이어서 재생할 곡을 찾는 기준. next는 앞선 응답의 값 */
export type UpNextRequest = { videoId: string } | { playlistId: string } | { next: string }

export interface UpNext {
  tracks: Track[]
  next: string | null
}

/** 유튜브가 계속 이어 주는 목록. 나머지는 끝이 있는 재생목록이다. */
export const isMix = (playlistId: string) => /^RD(TMAK|AM|EM)/.test(playlistId)

/** 앱이 유튜브 뮤직에 요청하는 전부. 테스트에서는 가짜로 바꿔 끼운다. */
export interface YoutubeApi {
  playlists(): Promise<RemotePlaylist[]>
  content(playlistId: string): Promise<RemoteContent>
  search(query: string, kind: SearchKind, next?: string): Promise<SearchPage>
  upNext(request: UpNextRequest): Promise<UpNext>
  home(filter?: string): Promise<Home>
  create(title: string): Promise<string>
  remove(playlistId: string): Promise<void>
  edit(playlistId: string, actions: EditAction[]): Promise<void>
}
