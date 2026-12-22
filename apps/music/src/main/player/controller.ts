import type { PlayerState, Progress, Repeat, Track } from '@shared/types'
import type { BackendEvent, PlayerBackend } from './backend'
import { Queue } from './queue'
import type { PlayRecorder } from '../stats/recorder'

const LOAD_TIMEOUT_MS = 25_000
const MAX_FAILURES = 3

export interface SavedPlayer {
  tracks: Track[]
  index: number
  volume: number
  shuffle: boolean
  repeat: Repeat
}

interface Output {
  state: (state: PlayerState) => void
  progress: (progress: Progress) => void
  spectrum: (values: number[]) => void
  error: (message: string) => void
  save: (saved: SavedPlayer) => void
}

/** 대기열과 재생 상태의 주인. 두 창은 여기서 보낸 상태를 그리기만 한다. */
export class PlayerController {
  private readonly queue = new Queue()
  private status: PlayerState['status'] = 'stopped'
  private volume = 80
  private ad = false
  private progress: Progress = { positionMs: 0, durationMs: 0 }
  private loadId = 0
  private loadTimer: NodeJS.Timeout | null = null
  private failures = 0
  private closed = false

  constructor(private readonly backend: PlayerBackend, private readonly recorder: PlayRecorder, private readonly output: Output, saved: SavedPlayer | null) {
    if (saved) {
      this.queue.replace(saved.tracks, saved.index)
      this.queue.repeat = saved.repeat
      this.queue.setShuffle(saved.shuffle)
      this.volume = saved.volume
      this.progress.durationMs = this.queue.current?.track.durationMs ?? 0
    }
    backend.listen((event) => this.receive(event))
    backend.setVolume(this.volume)
  }

  get state(): PlayerState {
    return {
      status: this.status, queue: this.queue.items, currentKey: this.queue.currentKey, volume: this.volume,
      shuffle: this.queue.shuffle, repeat: this.queue.repeat, ad: this.ad,
    }
  }

  get position(): Progress {
    return this.progress
  }

  private emit(): void {
    this.output.state(this.state)
    this.output.save({
      tracks: this.queue.items.map((item) => item.track),
      index: Math.max(0, this.queue.items.findIndex((item) => item.key === this.queue.currentKey)),
      volume: this.volume, shuffle: this.queue.shuffle, repeat: this.queue.repeat,
    })
  }

  private setProgress(positionMs: number, durationMs: number): void {
    this.progress = { positionMs, durationMs }
    this.output.progress(this.progress)
  }

  // ---- 재생기에서 온 소식 ----

  private receive(event: BackendEvent): void {
    // 창이 닫힌 뒤 앱이 끝나기 전에도 재생기 소식이 올 수 있다.
    if (this.closed) return
    if (event.type === 'spectrum') {
      if (this.status === 'playing') this.output.spectrum(event.values)
      return
    }
    if (event.type === 'ad') {
      this.ad = event.on
      return this.emit()
    }
    if (event.type === 'media') {
      return { play: () => this.play(), pause: () => this.pause(), next: () => this.next(), previous: () => this.previous(), stop: () => this.stop() }[event.action]()
    }
    if (event.load !== this.loadId || this.status === 'stopped') return
    if (event.type === 'error') return this.fail(event.message)
    if (event.type === 'ended') {
      this.recorder.finish('ended')
      return this.advance(true)
    }
    if (event.playing && !this.ad) {
      this.clearLoadTimer()
      this.failures = 0
      this.recorder.tick()
    } else this.recorder.hold()
    const status = event.playing ? 'playing' : event.buffering ? 'loading' : this.status === 'loading' ? 'loading' : 'paused'
    this.setProgress(event.positionMs, event.durationMs || this.progress.durationMs)
    if (status !== this.status) {
      this.status = status
      this.emit()
    }
  }

  private clearLoadTimer(): void {
    if (this.loadTimer) clearTimeout(this.loadTimer)
    this.loadTimer = null
  }

  private fail(message: string): void {
    const title = this.queue.current?.track.title ?? ''
    this.recorder.discard()
    this.failures += 1
    this.output.error(`"${title}"을(를) 재생하지 못했습니다: ${message}`)
    // 연결이 끊겼을 때 대기열을 끝까지 넘겨 버리지 않는다.
    if (this.failures >= MAX_FAILURES || this.queue.repeat === 'one') return this.halt()
    this.advance(false)
  }

  // ---- 조작 ----

  private load(positionMs = 0): void {
    const track = this.queue.current?.track
    if (!track) return this.halt()
    this.clearLoadTimer()
    this.loadId += 1
    const id = this.loadId
    this.status = 'loading'
    this.setProgress(positionMs, track.durationMs ?? 0)
    this.recorder.start(track.id, track.durationMs)
    this.backend.load(id, track, positionMs)
    this.loadTimer = setTimeout(() => {
      if (id === this.loadId && this.status === 'loading') this.fail('응답이 없습니다')
    }, LOAD_TIMEOUT_MS)
    this.emit()
  }

  private advance(automatic: boolean): void {
    if (this.queue.next(automatic)) this.load()
    else this.halt()
  }

  /** 곡은 그대로 두고 처음 위치에서 멈춘다. */
  private halt(): void {
    this.clearLoadTimer()
    this.loadId += 1
    this.status = 'stopped'
    this.backend.pause()
    this.setProgress(0, this.queue.current?.track.durationMs ?? 0)
    this.emit()
  }

  playTracks(tracks: Track[], index: number): void {
    if (!tracks.length) return
    this.recorder.finish('switched')
    this.failures = 0
    this.queue.replace(tracks, index)
    this.load()
  }

  enqueue(tracks: Track[], place: 'next' | 'last'): void {
    this.queue.add(tracks, place)
    this.emit()
  }

  playKey(key: number): void {
    this.recorder.finish('switched')
    this.failures = 0
    if (this.queue.select(key)) this.load()
  }

  removeKeys(keys: number[]): void {
    const active = this.status !== 'stopped'
    if (!this.queue.remove(keys)) return this.emit()
    this.recorder.finish('switched')
    if (active && this.queue.current) this.load()
    else this.halt()
  }

  moveKeys(keys: number[], before: number | null): void {
    this.queue.move(keys, before)
    this.emit()
  }

  play(): void {
    if (this.status === 'stopped') {
      this.failures = 0
      this.load()
    } else if (this.status === 'paused') this.backend.play()
  }

  pause(): void {
    if (this.status === 'playing' || this.status === 'loading') {
      this.clearLoadTimer()
      this.backend.pause()
      this.status = 'paused'
      this.recorder.hold()
      this.emit()
    }
  }

  toggle(): void {
    if (this.status === 'playing' || this.status === 'loading') this.pause()
    else this.play()
  }

  stop(): void {
    this.recorder.finish('switched')
    this.halt()
  }

  next(): void {
    const active = this.status !== 'stopped'
    if (!this.queue.next(false)) return
    this.recorder.finish('switched')
    if (active) this.load()
    else this.halt()
  }

  /** 3초 넘게 들었으면 처음으로, 아니면 이전 곡으로 간다. */
  previous(): void {
    const active = this.status !== 'stopped'
    if (active && this.progress.positionMs > 3000) return this.seek(0)
    if (!this.queue.previous()) return
    this.recorder.finish('switched')
    if (active) this.load()
    else this.halt()
  }

  seek(positionMs: number): void {
    if (this.status === 'stopped') return
    const target = Math.max(0, Math.min(positionMs, Math.max(0, this.progress.durationMs - 500)))
    this.backend.seek(target)
    this.setProgress(target, this.progress.durationMs)
  }

  setVolume(volume: number): void {
    this.volume = Math.round(Math.max(0, Math.min(100, volume)))
    this.backend.setVolume(this.volume)
    this.emit()
  }

  setShuffle(on: boolean): void {
    this.queue.setShuffle(on)
    this.emit()
  }

  setRepeat(repeat: Repeat): void {
    this.queue.repeat = repeat
    this.emit()
  }

  shutdown(): void {
    this.closed = true
    this.clearLoadTimer()
    this.recorder.finish('quit')
  }
}
