import type {
  Clip, Edit, Environment, ExportJob, ExportOptions, Favorite, ImportResult, ItemType, Library,
  SubtitleData, SubtitleSource, VideoUsage,
} from './types'

/** renderer가 main에 요청할 수 있는 전체 목록. main과 preload가 이 계약을 함께 쓴다. */
export interface Commands {
  getEnvironment(): Environment
  getLibrary(): Library

  addPaths(paths: string[]): ImportResult
  pickFiles(): ImportResult | null
  pickFolder(): ImportResult | null
  updateVideo(id: number, patch: { title?: string; memo?: string }): void
  relinkVideo(id: number): boolean
  retryVideo(id: number): void
  revealVideo(id: number): void
  videoUsage(ids: number[]): VideoUsage
  savePosition(id: number, positionMs: number): void
  markPlayed(id: number): void
  requireTranscode(id: number): void

  createFavorite(input: Omit<Favorite, 'id' | 'createdAt'>): number
  updateFavorite(id: number, patch: Partial<Omit<Favorite, 'id' | 'videoId' | 'createdAt'>>): void

  createEdit(input: { title?: string; clips: Clip[] }): Edit
  updateEdit(id: number, patch: { title?: string; memo?: string; clips?: Clip[] }): void
  duplicateEdit(id: number): number

  changeTags(type: ItemType, ids: number[], change: { add?: string[]; remove?: string[] }): void
  deleteItems(type: ItemType, ids: number[]): void

  listSubtitles(videoId: number): SubtitleSource[]
  readSubtitle(videoId: number, key: string): SubtitleData
  readSubtitleFile(path: string): SubtitleData
  pickSubtitle(): SubtitleData | null
  saveSnapshot(videoId: number, timeMs: number): string

  startExport(editId: number, options: ExportOptions): ExportJob | null
  cancelExport(jobId: string): void
  revealExport(jobId: string): void

  setFullscreen(on: boolean): void
  setMiniWindow(on: boolean): void
}

export const COMMANDS = [
  'getEnvironment', 'getLibrary', 'addPaths', 'pickFiles', 'pickFolder', 'updateVideo', 'relinkVideo',
  'retryVideo', 'revealVideo', 'videoUsage', 'savePosition', 'markPlayed', 'requireTranscode',
  'createFavorite', 'updateFavorite', 'createEdit', 'updateEdit', 'duplicateEdit', 'changeTags',
  'deleteItems', 'listSubtitles', 'readSubtitle', 'readSubtitleFile', 'pickSubtitle', 'saveSnapshot',
  'startExport', 'cancelExport', 'revealExport', 'setFullscreen', 'setMiniWindow',
] as const satisfies readonly (keyof Commands)[]

export interface Events {
  libraryChanged: undefined
  exportProgress: ExportJob
  fullscreenChanged: boolean
}

export const EVENTS = ['libraryChanged', 'exportProgress', 'fullscreenChanged'] as const satisfies readonly (keyof Events)[]

export type AsyncCommands = {
  [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<ReturnType<Commands[K]>>
}

export type Api = AsyncCommands & {
  /** 드롭하거나 선택한 File의 실제 디스크 경로 */
  pathForFile(file: File): string
  on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void
}

/** IPC 오류 메시지에 Electron이 접두어를 붙이지 않도록 결과를 감싸서 보낸다. */
export type Reply = { ok: true; value: unknown } | { ok: false; message: string }
