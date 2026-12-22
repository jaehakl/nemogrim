import type { Video } from '@shared/types'
import { rawUrl } from '../lib/api'
import { LiveSource } from './liveSource'

export interface SlotEvents {
  /** 화면에 보여줄 프레임이 준비됨 */
  onReady: (slot: MediaSlot) => void
  onEnded: (slot: MediaSlot) => void
  onWaiting: (slot: MediaSlot, waiting: boolean) => void
  /** 직접 재생에 실패해 변환 재생으로 바꿈 */
  onFallback: (video: Video) => void
  onError: (slot: MediaSlot, message: string) => void
}

/** `<video>` 하나를 감싸 원본 직접 재생과 실시간 변환 재생을 같은 방식으로 다루게 한다. */
export class MediaSlot {
  video: Video | null = null
  audioIndex: number | null = null
  private live: LiveSource | null = null
  private queuedMs: number | null = null
  private targetMs = 0
  private failed = false

  constructor(readonly element: HTMLVideoElement, private readonly events: SlotEvents) {
    element.preload = 'auto'
    element.addEventListener('loadeddata', this.handleLoaded)
    element.addEventListener('seeked', this.handleSeeked)
    element.addEventListener('ended', this.handleEnded)
    element.addEventListener('waiting', this.handleWaiting)
    element.addEventListener('playing', this.handlePlaying)
    element.addEventListener('error', this.handleError)
  }

  destroy(): void {
    this.release()
    const { element } = this
    element.removeEventListener('loadeddata', this.handleLoaded)
    element.removeEventListener('seeked', this.handleSeeked)
    element.removeEventListener('ended', this.handleEnded)
    element.removeEventListener('waiting', this.handleWaiting)
    element.removeEventListener('playing', this.handlePlaying)
    element.removeEventListener('error', this.handleError)
  }

  get timeMs(): number {
    if (this.queuedMs !== null) return this.queuedMs
    return this.element.readyState === 0 ? this.targetMs : this.element.currentTime * 1000
  }

  get ready(): boolean {
    return this.element.readyState >= 2 && !this.element.seeking
  }

  get isLive(): boolean {
    return this.live !== null
  }

  holds(video: Video, audioIndex: number | null): boolean {
    return !this.failed && this.video?.id === video.id && this.video.path === video.path &&
      this.video.modifiedAt === video.modifiedAt && this.audioIndex === audioIndex
  }

  load(video: Video, timeMs: number, audioIndex: number | null): void {
    this.release()
    this.video = video
    this.audioIndex = audioIndex
    this.open(timeMs, video.playback === 'transcode' || audioIndex !== null)
  }

  private open(timeMs: number, live: boolean): void {
    const video = this.video!
    this.targetMs = timeMs
    if (live) {
      this.live = new LiveSource(this.element, video, this.audioIndex, timeMs, (message) => this.fail(message))
    } else {
      this.element.src = rawUrl(video.id)
      this.element.currentTime = timeMs / 1000
    }
  }

  release(): void {
    this.live?.destroy()
    this.live = null
    this.video = null
    this.failed = false
    this.queuedMs = null
    this.element.pause()
    if (this.element.hasAttribute('src')) {
      this.element.removeAttribute('src')
      this.element.load()
    }
  }

  /** 앞선 탐색이 끝나지 않았으면 마지막 위치만 기억해, 빠르게 끌어도 화면이 따라온다. */
  seek(timeMs: number): void {
    this.targetMs = timeMs
    if (!this.live && this.element.seeking && this.element.readyState > 0) this.queuedMs = timeMs
    else this.element.currentTime = timeMs / 1000
  }

  play(): void {
    this.element.play().catch(() => undefined)
  }

  pause(): void {
    this.element.pause()
  }

  private fail(message: string): void {
    this.failed = true
    this.events.onError(this, message)
  }

  private fallback(): boolean {
    const { video } = this
    if (!video || this.live) return false
    const time = this.timeMs
    const playing = !this.element.paused
    this.queuedMs = null
    this.events.onFallback(video)
    this.open(time, true)
    if (playing) this.play()
    return true
  }

  private readonly handleLoaded = () => {
    // 지원하지 않는 영상 코덱은 오류 없이 소리만 나오는 경우가 있다.
    if (this.video?.kind === 'video' && !this.element.videoWidth && this.fallback()) return
    if (!this.element.seeking) this.events.onReady(this)
  }

  private readonly handleSeeked = () => {
    if (this.queuedMs !== null) {
      const time = this.queuedMs
      this.queuedMs = null
      this.element.currentTime = time / 1000
      return
    }
    if (this.element.readyState >= 2) this.events.onReady(this)
  }

  private readonly handleEnded = () => this.events.onEnded(this)
  private readonly handleWaiting = () => this.events.onWaiting(this, true)
  private readonly handlePlaying = () => this.events.onWaiting(this, false)

  private readonly handleError = () => {
    if (!this.video || !this.element.error || this.fallback()) return
    this.fail(this.element.error.message || '재생할 수 없는 파일입니다')
  }
}
