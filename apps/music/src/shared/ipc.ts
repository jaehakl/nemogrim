import type {
  Account, Home, HomeItem, Library, PlayerState, Progress, Repeat, Rule, SearchKind, SearchPage, SpectrumMode, Stats, TakeoutResult, WindowState,
} from './types'

/** renderer가 main에 요청할 수 있는 전체 목록. main과 preload가 이 계약을 함께 쓴다. */
export interface Commands {
  getLibrary(): Library
  getAccount(): Account
  getPlayer(): { state: PlayerState; progress: Progress }
  getWindows(): WindowState
  getStats(days: number | null): Stats

  login(): void
  logout(): void
  sync(): void
  syncPlaylist(id: string): void
  search(query: string, kind: SearchKind, next?: string): SearchPage
  /** 유튜브 뮤직 홈의 추천. filter는 Home.filters의 params */
  getHome(filter?: string): Home

  playTracks(trackIds: string[], index: number): void
  /** 이 곡부터 비슷한 곡을 계속 재생한다. */
  startRadio(trackId: string): void
  playHome(item: HomeItem): void
  enqueue(trackIds: string[], place: 'next' | 'last'): void
  playKey(key: number): void
  removeKeys(keys: number[]): void
  moveKeys(keys: number[], before: number | null): void
  play(): void
  pause(): void
  toggle(): void
  stop(): void
  next(): void
  previous(): void
  seek(positionMs: number): void
  setVolume(volume: number): void
  setShuffle(on: boolean): void
  setRepeat(repeat: Repeat): void
  setAutoplay(on: boolean): void
  setSpectrum(mode: SpectrumMode): void

  createPlaylist(title: string, trackIds: string[]): string
  renamePlaylist(id: string, title: string): void
  deletePlaylist(id: string): void
  addToPlaylist(id: string, trackIds: string[], allowDuplicates: boolean): number
  removeFromPlaylist(id: string, setIds: string[]): void
  transfer(from: string, setIds: string[], to: string): void
  moveItems(id: string, setIds: string[], before: string | null): void
  saveOrder(id: string, setIds: string[]): void
  undo(): string

  createFolder(title: string): number
  renameFolder(id: number, title: string): void
  deleteFolder(id: number): void
  setFolder(target: { playlistId?: string; smartId?: number }, folderId: number | null): void
  changeTags(trackIds: string[], change: { add?: string[]; remove?: string[] }): void
  setMemo(trackId: string, memo: string): void

  saveSmart(input: { id?: number; title: string; rule: Rule }): number
  deleteSmart(id: number): void
  /** 전용 계정 목록을 새로 만들어 연결한다. */
  linkSmart(id: number): void
  unlinkSmart(id: number): void
  pushSmart(id: number): number

  importTakeout(): TakeoutResult | null

  dragWindow(moving: boolean): void
  toggleManager(): void
  hideWindow(): void
  minimizeWindow(): void
  maximizeWindow(): void
  setShaded(on: boolean): void
  setScale(scale: 1 | 2): void
  setAlwaysOnTop(on: boolean): void
}

export const COMMANDS = [
  'getLibrary', 'getAccount', 'getPlayer', 'getWindows', 'getStats', 'login', 'logout', 'sync', 'syncPlaylist', 'search', 'getHome',
  'playTracks', 'startRadio', 'playHome', 'enqueue', 'playKey', 'removeKeys', 'moveKeys', 'play', 'pause', 'toggle', 'stop', 'next', 'previous',
  'seek', 'setVolume', 'setShuffle', 'setRepeat', 'setAutoplay', 'setSpectrum',
  'createPlaylist', 'renamePlaylist', 'deletePlaylist', 'addToPlaylist', 'removeFromPlaylist', 'transfer', 'moveItems',
  'saveOrder', 'undo', 'createFolder', 'renameFolder', 'deleteFolder', 'setFolder', 'changeTags', 'setMemo',
  'saveSmart', 'deleteSmart', 'linkSmart', 'unlinkSmart', 'pushSmart', 'importTakeout',
  'dragWindow', 'toggleManager', 'hideWindow', 'minimizeWindow', 'maximizeWindow', 'setShaded', 'setScale', 'setAlwaysOnTop',
] as const satisfies readonly (keyof Commands)[]

export interface Events {
  libraryChanged: undefined
  accountChanged: Account
  playerChanged: PlayerState
  progress: Progress
  spectrum: number[]
  windowsChanged: WindowState
  problem: string
}

export const EVENTS = [
  'libraryChanged', 'accountChanged', 'playerChanged', 'progress', 'spectrum', 'windowsChanged', 'problem',
] as const satisfies readonly (keyof Events)[]

export type AsyncCommands = {
  [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<ReturnType<Commands[K]>>
}

export type Api = AsyncCommands & {
  on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void
}

/** IPC 오류 메시지에 Electron이 접두어를 붙이지 않도록 결과를 감싸서 보낸다. */
export type Reply = { ok: true; value: unknown } | { ok: false; message: string }
