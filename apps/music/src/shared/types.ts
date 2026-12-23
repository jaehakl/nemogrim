export interface Track {
  /** 유튜브 videoId */
  id: string
  title: string
  artists: string[]
  album: string | null
  durationMs: number | null
  thumb: string | null
  /** 지역 제한이나 삭제로 재생할 수 없으면 false */
  available: boolean
}

export interface LibraryTrack extends Track {
  memo: string
  tags: string[]
  /** 1회로 센 재생의 시작 시각(오름차순) */
  playedAt: number[]
  listenedMs: number
  /** 앱에서 재생을 시작한 횟수와 그중 건너뛴 횟수. 가져온 기록은 들은 시간을 몰라 넣지 않는다. */
  starts: number
  skips: number
  /** 마지막으로 재생을 시작한 시각. 바로 넘긴 재생도 포함한다. */
  lastStartedAt: number | null
  /** 추천으로 마지막에 재생한 시각 */
  suggestedAt: number | null
  /** 추천으로 처음 들었고 아직 재생목록, 태그, 메모 어디에도 담지 않은 곡. 재생 기록에만 보인다. */
  suggestedOnly: boolean
}

/** 목록 안의 곡 하나. 같은 곡이 두 번 있어도 setId는 다르다. */
export interface Entry {
  setId: string
  trackId: string
}

export interface Playlist {
  id: string
  title: string
  kind: 'liked' | 'account'
  editable: boolean
  /** 유튜브에서 '직접 정렬'인 목록만 순서를 바꿀 수 있다. */
  reorderable: boolean
  folderId: number | null
  thumb: string | null
  syncedAt: number | null
  items: Entry[]
}

export interface Folder {
  id: number
  title: string
}

export type SortKey = 'position' | 'title' | 'artist' | 'album' | 'durationMs' | 'plays' | 'lastPlayedAt' | 'listenedMs' | 'skipRate'

export interface Sort {
  key: SortKey
  descending: boolean
}

export type Condition =
  | { field: 'tag'; op: 'is' | 'not'; value: string }
  | { field: 'title' | 'artist' | 'album'; op: 'is' | 'not'; value: string }
  | { field: 'playlist'; op: 'is' | 'not'; value: string }
  | { field: 'minutes'; op: 'min' | 'max'; value: number }
  /** days가 0이면 전체 기간 */
  | { field: 'plays'; op: 'min' | 'max'; value: number; days: number }
  /** is: 최근 value일 안에 들음, not: 그동안 듣지 않음 */
  | { field: 'played'; op: 'is' | 'not'; value: number }
  | { field: 'skipRate'; op: 'min' | 'max'; value: number }

export interface Rule {
  match: 'all' | 'any'
  conditions: Condition[]
  sort: Sort
  limit: number | null
}

export interface SmartPlaylist {
  id: number
  title: string
  folderId: number | null
  rule: Rule
  /** 결과를 반영하는 전용 계정 목록 */
  linkedId: string | null
}

export interface Library {
  tracks: LibraryTrack[]
  playlists: Playlist[]
  folders: Folder[]
  smart: SmartPlaylist[]
  /** 되돌릴 수 있는 마지막 편집 */
  undo: string | null
}

export interface Account {
  status: 'checking' | 'signedOut' | 'ready' | 'unavailable'
  syncing: boolean
  error: string | null
  syncedAt: number | null
}

export type Repeat = 'off' | 'all' | 'one'

export interface QueueItem {
  key: number
  track: Track
  /** 유튜브 뮤직이 추천한 곡 */
  suggested: boolean
  /** 대기열이 모자라 자동으로 이어 붙인 곡 */
  auto: boolean
}

export interface PlayerState {
  status: 'stopped' | 'loading' | 'playing' | 'paused'
  queue: QueueItem[]
  currentKey: number | null
  volume: number
  shuffle: boolean
  repeat: Repeat
  /** 대기열이 끝나면 추천곡을 이어서 재생한다. */
  autoplay: boolean
  ad: boolean
}

export interface Progress {
  positionMs: number
  durationMs: number
}

export type SpectrumMode = 'bars' | 'wave' | 'off'

export interface WindowState {
  managerVisible: boolean
  shaded: boolean
  scale: 1 | 2
  alwaysOnTop: boolean
}

export interface SearchPage {
  tracks: Track[]
  next: string | null
}

/** 유튜브 뮤직 홈의 카드 하나. id는 song이면 videoId, 나머지는 재생목록 ID */
export interface HomeItem {
  kind: 'mix' | 'playlist' | 'album' | 'song'
  id: string
  title: string
  detail: string
  thumb: string | null
}

export interface HomeSection {
  title: string
  items: HomeItem[]
}

export interface Home {
  /** 운동, 집중 같은 분위기. params는 유튜브에 그대로 돌려주는 값 */
  filters: { title: string; params: string }[]
  sections: HomeSection[]
}

export type SearchKind = 'songs' | 'videos'

export interface Ranked {
  id: string
  name: string
  detail: string
  plays: number
  listenedMs: number
}

export interface Stats {
  plays: number
  listenedMs: number
  tracks: number
  skipRate: number | null
  /** 가져온 기록 중 이 기간에 들어 있는 횟수. 들은 시간에는 포함되지 않는다. */
  importedPlays: number
  topTracks: Ranked[]
  topArtists: Ranked[]
  topAlbums: Ranked[]
  /** 하루 또는 한 달 단위의 재생 횟수와 들은 시간 */
  timeline: { label: string; plays: number; listenedMs: number }[]
  timelineUnit: 'day' | 'month'
  /** [요일 0=일][시] 재생 횟수 */
  hours: number[][]
  /** 자주 들었지만 90일 넘게 안 들은 곡 */
  forgotten: { id: string; name: string; detail: string; plays: number; lastPlayedAt: number }[]
  mostSkipped: { id: string; name: string; detail: string; starts: number; skips: number }[]
}

export interface TakeoutResult {
  added: number
  duplicates: number
  ignored: number
}
