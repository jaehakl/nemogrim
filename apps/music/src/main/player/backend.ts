import type { SpectrumMode, Track } from '@shared/types'

export type BackendEvent =
  /** load는 몇 번째 load에 대한 소식인지. 이전 곡의 늦은 소식을 거르는 데 쓴다. */
  | { type: 'time'; load: number; positionMs: number; durationMs: number; playing: boolean; buffering: boolean }
  | { type: 'ended'; load: number }
  | { type: 'error'; load: number; message: string }
  | { type: 'ad'; on: boolean }
  | { type: 'spectrum'; values: number[] }
  /** 키보드의 미디어 키와 Windows 미디어 조작 창 */
  | { type: 'media'; action: 'play' | 'pause' | 'next' | 'previous' | 'stop' }

/** 실제로 소리를 내는 쪽. 유튜브 창 또는 테스트용 가짜. */
export interface PlayerBackend {
  listen(listener: (event: BackendEvent) => void): void
  load(load: number, track: Track, positionMs: number): void
  play(): void
  pause(): void
  seek(positionMs: number): void
  setVolume(volume: number): void
  setSpectrum(mode: SpectrumMode): void
}
