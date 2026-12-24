import type { Instrument, InstrumentPatch } from './instrument'
import type { Song } from './song'
import type {
  AddedSample, Environment, ExportKind, ModelSize, OpenedFile, OrchestraState, PdfOptions, PdfPage, SongFile, SongSummary,
  TranscribeOptions, TranscribeProgress, TranscriberState, TranscribeResult,
} from './types'

/** renderer가 main에 요청할 수 있는 전체 목록. main과 preload가 이 계약을 함께 쓴다. */
export interface Commands {
  getEnvironment(): Environment

  listSongs(): SongSummary[]
  readSong(id: number): SongFile
  createSong(title: string, song: Song): number
  saveSong(id: number, song: Song): void
  renameSong(id: number, title: string): void
  duplicateSong(id: number): number
  deleteSongs(ids: number[]): void

  /** 경로를 주지 않으면 고르는 창을 연다. */
  openScores(paths: string[] | null): OpenedFile[]
  /** 저장할 위치를 고른다. 고른 위치에만 쓸 수 있다. */
  chooseExport(kind: ExportKind, name: string): string | null
  writeExport(path: string, data: Uint8Array): void
  writePdf(path: string, pages: PdfPage[], options: PdfOptions): void
  revealExport(path: string): void

  listInstruments(): Instrument[]
  createInstrument(fields: { name: string; program: number; drums: boolean }): number
  updateInstrument(id: number, patch: InstrumentPatch): void
  deleteInstrument(id: number): void
  addSamples(id: number, paths: string[] | null): AddedSample[]
  readSample(folder: string, file: string): Uint8Array
  installOrchestra(): void
  cancelOrchestra(): void
  removeOrchestra(): void

  getTranscriber(): TranscriberState
  installTranscriber(): void
  cancelInstallTranscriber(): void
  removeTranscriber(): void
  setHuggingFaceToken(token: string): void
  openModelPage(model: ModelSize): void
  pickAudio(): string | null
  transcribe(path: string, options: TranscribeOptions): TranscribeResult
  cancelTranscribe(): void
  /** 원본 음원을 WAV로 바꿔 읽는다. */
  readReference(path: string): Uint8Array

  /** 저장을 마쳤으니 창을 닫아도 된다. */
  readyToClose(): void
}

export const COMMANDS = [
  'getEnvironment', 'listSongs', 'readSong', 'createSong', 'saveSong', 'renameSong', 'duplicateSong', 'deleteSongs',
  'openScores', 'chooseExport', 'writeExport', 'writePdf', 'revealExport',
  'listInstruments', 'createInstrument', 'updateInstrument', 'deleteInstrument', 'addSamples', 'readSample',
  'installOrchestra', 'cancelOrchestra', 'removeOrchestra',
  'getTranscriber', 'installTranscriber', 'cancelInstallTranscriber', 'removeTranscriber', 'setHuggingFaceToken', 'openModelPage',
  'pickAudio', 'transcribe', 'cancelTranscribe', 'readReference', 'readyToClose',
] as const satisfies readonly (keyof Commands)[]

export interface Events {
  instrumentsChanged: undefined
  orchestraChanged: OrchestraState
  transcriberChanged: TranscriberState
  transcribeProgress: TranscribeProgress
  /** 창을 닫으려 한다. 저장을 마치고 readyToClose로 답한다. */
  closing: undefined
}

export const EVENTS = ['instrumentsChanged', 'orchestraChanged', 'transcriberChanged', 'transcribeProgress', 'closing'] as const satisfies readonly (keyof Events)[]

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
