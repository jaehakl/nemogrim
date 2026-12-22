import { clamp, isContiguous, locate, startOf, totalDuration } from '@shared/timeline'
import type { Video } from '@shared/types'
import { MediaSlot } from './mediaSlot'

export interface Segment {
  id: string
  video: Video
  inMs: number
  outMs: number
}

export interface EngineState {
  playing: boolean
  waiting: boolean
  timeMs: number
  durationMs: number
  index: number
  error: string | null
  rate: number
  volume: number
  muted: boolean
}

const same = (a: Segment, b: Segment) => isContiguous({ ...a, videoId: a.video.id }, { ...b, videoId: b.video.id })

/**
 * 구간 목록을 하나의 영상처럼 재생한다.
 * 두 개의 `<video>`를 번갈아 써서, 하나가 재생되는 동안 다른 하나가 다음 구간을 미리 준비한다.
 */
export class SequenceEngine {
  private readonly slots: [MediaSlot, MediaSlot]
  private active = 0
  private segments: Segment[] = []
  private frame = 0
  private audioIndex: number | null = null
  private loop: { startMs: number; endMs: number } | null = null
  private previewing = false
  private readonly listeners = new Set<() => void>()
  private state: EngineState = {
    playing: false, waiting: false, timeMs: 0, durationMs: 0, index: 0, error: null, rate: 1, volume: 1, muted: false,
  }

  onEnded: () => void = () => undefined
  onFallback: (video: Video) => void = () => undefined

  constructor(first: HTMLVideoElement, second: HTMLVideoElement) {
    const events = {
      onReady: (slot: MediaSlot) => {
        if (slot !== this.current) return
        this.reveal()
        if (this.state.playing && slot.element.paused) slot.play()
        this.patch({ waiting: false })
      },
      onEnded: (slot: MediaSlot) => {
        if (slot === this.current && this.state.playing) this.advance()
      },
      onWaiting: (slot: MediaSlot, waiting: boolean) => {
        if (slot === this.current) this.patch({ waiting })
      },
      onFallback: (video: Video) => this.onFallback(video),
      onError: (slot: MediaSlot, message: string) => {
        if (slot !== this.current) return
        slot.pause()
        this.patch({ error: message, playing: false, waiting: false })
      },
    }
    this.slots = [new MediaSlot(first, events), new MediaSlot(second, events)]
    this.reveal()
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    this.slots.forEach((slot) => slot.destroy())
    this.listeners.clear()
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getState = () => this.state

  /** 현재 화면에 나오는 원본과 그 시각 */
  source(): { segment: Segment; timeMs: number } | null {
    const segment = this.segments[this.state.index]
    return segment ? { segment, timeMs: clamp(this.current.timeMs, segment.inMs, segment.outMs) } : null
  }

  get isLive(): boolean {
    return this.current.isLive
  }

  private get current(): MediaSlot {
    return this.slots[this.active]
  }

  private get standby(): MediaSlot {
    return this.slots[1 - this.active]
  }

  private patch(change: Partial<EngineState>): void {
    const keys = Object.keys(change) as (keyof EngineState)[]
    if (keys.every((key) => this.state[key] === change[key])) return
    this.state = { ...this.state, ...change }
    this.listeners.forEach((listener) => listener())
  }

  private reveal(): void {
    this.slots.forEach((slot, index) => {
      slot.element.style.visibility = index === this.active ? 'visible' : 'hidden'
    })
  }

  // ---- 재생 목록 ----

  setSequence(segments: Segment[], options: { startMs?: number; autoplay?: boolean } = {}): void {
    this.segments = segments
    this.previewing = false
    const durationMs = totalDuration(segments)
    const timeMs = clamp(options.startMs ?? this.state.timeMs, 0, durationMs)
    const playing = segments.length > 0 && (options.autoplay ?? this.state.playing)
    this.patch({ durationMs, error: null, playing })
    if (!segments.length) {
      this.slots.forEach((slot) => slot.release())
      this.patch({ timeMs: 0, index: 0, waiting: false })
      return
    }
    this.goTo(timeMs)
    if (playing) this.run()
  }

  setAudioTrack(index: number | null): void {
    if (index === this.audioIndex) return
    this.audioIndex = index
    if (this.segments.length) this.goTo(this.state.timeMs)
  }

  setLoop(loop: { startMs: number; endMs: number } | null): void {
    this.loop = loop
  }

  private goTo(timeMs: number): void {
    const location = locate(this.segments, timeMs)
    if (!location) return
    const segment = this.segments[location.index]
    if (this.current.holds(segment.video, this.audioIndex)) {
      if (Math.abs(this.current.timeMs - location.sourceMs) > 1) this.current.seek(location.sourceMs)
    } else {
      this.current.pause()
      if (this.standby.holds(segment.video, this.audioIndex)) this.standby.seek(location.sourceMs)
      else this.standby.load(segment.video, location.sourceMs, this.audioIndex)
      this.active = 1 - this.active
      // 새 화면이 준비될 때까지 이전 화면을 그대로 둔다. 준비되면 onReady가 바꾼다.
      if (this.current.ready) this.reveal()
      else this.patch({ waiting: true })
    }
    this.applyOutput()
    if (this.state.playing) this.current.play()
    this.patch({ timeMs, index: location.index, error: null })
    this.prepareNext()
  }

  /** 다음에 화면이 바뀌는 구간을 쉬고 있는 슬롯에 미리 띄운다. */
  private prepareNext(): void {
    let index = this.state.index
    while (index + 1 < this.segments.length && same(this.segments[index], this.segments[index + 1])) index += 1
    const next = this.segments[index + 1]
    if (!next) return
    this.standby.pause()
    if (!this.standby.holds(next.video, this.audioIndex)) this.standby.load(next.video, next.inMs, this.audioIndex)
    else if (Math.abs(this.standby.timeMs - next.inMs) > 1) this.standby.seek(next.inMs)
  }

  private advance(): void {
    const index = this.state.index + 1
    if (index >= this.segments.length) {
      if (this.loop) return this.seek(this.loop.startMs)
      this.pause()
      this.patch({ timeMs: this.state.durationMs })
      this.onEnded()
      return
    }
    const next = this.segments[index]
    this.patch({ index, timeMs: startOf(this.segments, index) })
    if (same(this.segments[index - 1], next)) return
    if (this.standby.holds(next.video, this.audioIndex)) {
      const previous = this.current
      this.active = 1 - this.active
      this.applyOutput()
      if (Math.abs(this.current.timeMs - next.inMs) > 50) this.current.seek(next.inMs)
      this.current.play()
      if (this.current.ready) this.reveal()
      else this.patch({ waiting: true })
      previous.pause()
      this.prepareNext()
    } else {
      this.goTo(startOf(this.segments, index))
    }
  }

  // ---- 조작 ----

  play(): void {
    if (!this.segments.length || this.state.error) return
    this.previewing = false
    if (this.state.timeMs >= this.state.durationMs - 20) this.seek(0)
    this.patch({ playing: true })
    this.current.play()
    this.run()
  }

  pause(): void {
    this.slots.forEach((slot) => slot.pause())
    this.patch({ playing: false, waiting: false })
  }

  toggle(): void {
    if (this.state.playing) this.pause()
    else this.play()
  }

  seek(timeMs: number): void {
    this.previewing = false
    this.goTo(clamp(timeMs, 0, this.state.durationMs))
  }

  /** 다듬는 중인 클립의 프레임처럼, 재생 위치를 바꾸지 않고 화면만 보여준다. */
  preview(video: Video, sourceMs: number): void {
    this.pause()
    this.previewing = true
    if (!this.current.holds(video, this.audioIndex)) {
      if (!this.standby.holds(video, this.audioIndex)) this.standby.load(video, sourceMs, this.audioIndex)
      this.active = 1 - this.active
      if (this.current.ready) this.reveal()
    }
    this.current.seek(sourceMs)
  }

  setRate(rate: number): void {
    this.patch({ rate: clamp(Math.round(rate * 100) / 100, 0.25, 4) })
    this.applyOutput()
  }

  setVolume(volume: number): void {
    this.patch({ volume: clamp(Math.round(volume * 100) / 100, 0, 1), muted: false })
    this.applyOutput()
  }

  setMuted(muted: boolean): void {
    this.patch({ muted })
    this.applyOutput()
  }

  private applyOutput(): void {
    const { rate, volume, muted } = this.state
    for (const { element } of this.slots) {
      // load()가 배속을 기본값으로 되돌리므로 두 값을 함께 맞춘다.
      element.defaultPlaybackRate = rate
      element.playbackRate = rate
      element.volume = volume
      element.muted = muted
    }
  }

  private run(): void {
    cancelAnimationFrame(this.frame)
    const tick = () => {
      if (!this.state.playing) return
      this.update()
      this.frame = requestAnimationFrame(tick)
    }
    this.frame = requestAnimationFrame(tick)
  }

  private update(): void {
    const segment = this.segments[this.state.index]
    if (!segment || this.previewing || this.current.element.seeking) return
    const sourceMs = this.current.timeMs
    const timeMs = startOf(this.segments, this.state.index) +
      clamp(sourceMs - segment.inMs, 0, segment.outMs - segment.inMs)
    if (this.loop && timeMs >= this.loop.endMs - 8) return this.seek(this.loop.startMs)
    // 다음 화면 갱신 때는 이미 경계를 지나므로 반 프레임 먼저 넘긴다.
    if (sourceMs >= segment.outMs - 8) return this.advance()
    this.patch({ timeMs })
  }
}
