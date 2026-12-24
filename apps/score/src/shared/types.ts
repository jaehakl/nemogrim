import type { Song } from './song'

export interface SongSummary {
  id: number
  title: string
  updatedAt: number
}

export interface SongFile {
  id: number
  title: string
  song: Song
}

export interface OpenedFile {
  name: string
  data: Uint8Array
}

/** 샘플 하나를 등록한 결과 */
export interface AddedSample {
  name: string
  /** 원래 음을 어떻게 정했는지. none이면 사용자가 정해야 한다. */
  pitch: 'detected' | 'name' | 'none'
  error: string | null
}

export interface OrchestraState {
  status: 'idle' | 'running' | 'installed'
  /** 받는 중일 때만 */
  phase: 'list' | 'download' | 'prepare' | null
  done: number
  total: number
  error: string | null
}

export type ExportKind = 'mid' | 'musicxml' | 'mxl' | 'wav' | 'mp3' | 'pdf'

export interface PdfPage {
  svg: string
}

export interface PdfOptions {
  landscape: boolean
  title: string
}

export type ModelSize = 'small' | 'medium' | 'large'

export interface TranscriberState {
  status: 'missing' | 'installing' | 'ready'
  /** 설치된 환경이 GPU를 쓸 수 있는지. 아직 모르면 null */
  gpu: string | null
  hasToken: boolean
  /** 설치 중에 보여 줄 마지막 출력 */
  message: string | null
  error: string | null
}

export interface TranscribeOptions {
  model: ModelSize
  /** MuScriptor의 악기 이름. 비우면 스스로 판단한다. */
  instruments: string[]
}

export type TranscribePhase = 'load' | 'beats' | 'notes' | 'write'

export interface TranscribeProgress {
  phase: TranscribePhase
  completed: number
  total: number
}

export interface TranscribeResult {
  midi: Uint8Array
  name: string
  path: string
  /** 곡의 0틱에 해당하는 음원의 시각(초) */
  offset: number
  /** 박자를 찾았는지. 못 찾으면 120BPM 눈금에 음표를 놓는다. */
  beats: boolean
}

export interface Environment {
  ffmpegError: string | null
  orchestra: OrchestraState
}
