import type { Video } from '@shared/types'
import { liveUrl } from '../lib/api'

const AHEAD_SECONDS = 40
const BEHIND_SECONDS = 40
/** 버퍼 끝에서 이만큼 안쪽이면 새로 변환하지 않고 이어서 기다린다. */
const NEAR_SECONDS = 3

function mimeOf(video: Video): string {
  if (video.kind === 'audio') return 'audio/mp4; codecs="mp4a.40.2"'
  return video.audioTracks.length ? 'video/mp4; codecs="avc1.640033, mp4a.40.2"' : 'video/mp4; codecs="avc1.640033"'
}

const settled = (buffer: SourceBuffer) =>
  buffer.updating
    ? new Promise<void>((resolve) => buffer.addEventListener('updateend', () => resolve(), { once: true }))
    : Promise.resolve()

/**
 * Chromium이 직접 열 수 없는 파일을 실시간 변환 스트림으로 재생한다.
 * 버퍼를 원본 시각에 맞춰 놓으므로 `currentTime`은 직접 재생과 똑같이 원본 시각이다.
 */
export class LiveSource {
  private readonly source = new MediaSource()
  private readonly url = URL.createObjectURL(this.source)
  private buffer: SourceBuffer | null = null
  private request: AbortController | null = null
  private seekTimer = 0
  private destroyed = false

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly video: Video,
    private readonly audioIndex: number | null,
    startMs: number,
    private readonly onError: (message: string) => void,
  ) {
    this.source.addEventListener('sourceopen', () => {
      URL.revokeObjectURL(this.url)
      if (this.destroyed) return
      this.buffer = this.source.addSourceBuffer(mimeOf(video))
      this.source.duration = (video.durationMs ?? 0) / 1000
      element.currentTime = startMs / 1000
      void this.stream(startMs / 1000)
    }, { once: true })
    element.addEventListener('seeking', this.handleSeeking)
    element.src = this.url
  }

  destroy(): void {
    this.destroyed = true
    clearTimeout(this.seekTimer)
    this.request?.abort()
    this.element.removeEventListener('seeking', this.handleSeeking)
  }

  private bufferedAround(time: number): { start: number; end: number } | null {
    const ranges = this.element.buffered
    for (let index = 0; index < ranges.length; index += 1) {
      if (time >= ranges.start(index) - 0.1 && time <= ranges.end(index) + (this.request ? NEAR_SECONDS : 0)) {
        return { start: ranges.start(index), end: ranges.end(index) }
      }
    }
    return null
  }

  private readonly handleSeeking = () => {
    if (!this.buffer) return
    clearTimeout(this.seekTimer)
    if (this.bufferedAround(this.element.currentTime)) return
    // 시크바를 끄는 동안 변환을 매번 새로 시작하지 않도록 잠깐 모은다.
    this.seekTimer = window.setTimeout(() => {
      if (!this.bufferedAround(this.element.currentTime)) void this.stream(this.element.currentTime)
    }, 120)
  }

  private async stream(startSeconds: number): Promise<void> {
    this.request?.abort()
    const request = new AbortController()
    this.request = request
    const { signal } = request
    const buffer = this.buffer!
    // 마지막 프레임 뒤를 요청하면 빈 스트림이 되므로 조금 앞에서 시작한다.
    const start = Math.max(0, Math.min(startSeconds, (this.video.durationMs ?? 0) / 1000 - 0.2))
    let received = false
    try {
      await settled(buffer)
      if (signal.aborted) return
      if (this.source.readyState === 'open') buffer.abort()
      buffer.remove(0, Infinity)
      await settled(buffer)
      if (signal.aborted) return
      buffer.timestampOffset = start

      const response = await fetch(liveUrl(this.video.id, start * 1000, this.audioIndex), { signal })
      if (!response.ok || !response.body) throw new Error((await response.text()) || '변환을 시작하지 못했습니다')
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        await this.append(value, signal)
        if (signal.aborted) return
        if (!received && buffer.buffered.length) {
          received = true
          // 변환 결과의 첫 프레임은 요청한 시각보다 약간 뒤일 수 있다. 빈틈에 멈추지 않게 옮긴다.
          const first = buffer.buffered.start(0)
          if (this.element.currentTime < first) this.element.currentTime = first + 0.001
        }
        await this.waitForRoom(signal)
        if (signal.aborted) return
      }
      if (!received && !buffer.buffered.length) throw new Error('이 위치에서 변환된 내용이 없습니다')
      await settled(buffer)
      if (!signal.aborted && this.source.readyState === 'open') this.source.endOfStream()
    } catch (error) {
      if (!signal.aborted && !this.destroyed) this.onError(error instanceof Error ? error.message : String(error))
    } finally {
      if (this.request === request) this.request = null
    }
  }

  private async append(data: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void> {
    const buffer = this.buffer!
    for (let attempt = 0; ; attempt += 1) {
      await settled(buffer)
      if (signal.aborted) return
      try {
        buffer.appendBuffer(data)
        await settled(buffer)
        return
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError' || attempt > 60) throw error
        await this.evict(2)
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
  }

  /** 이미 본 부분을 버려 긴 영상에서도 메모리를 일정하게 유지한다. */
  private async evict(keepSeconds: number): Promise<void> {
    const buffer = this.buffer!
    await settled(buffer)
    const until = this.element.currentTime - keepSeconds
    if (buffer.buffered.length && until > buffer.buffered.start(0) + 1) {
      buffer.remove(0, until)
      await settled(buffer)
    }
  }

  private async waitForRoom(signal: AbortSignal): Promise<void> {
    const buffer = this.buffer!
    while (!signal.aborted) {
      const { length } = buffer.buffered
      const ahead = length ? buffer.buffered.end(length - 1) - this.element.currentTime : 0
      if (ahead < AHEAD_SECONDS) return
      await this.evict(BEHIND_SECONDS)
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  }
}
