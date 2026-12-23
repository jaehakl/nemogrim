import type { PlayerState, Progress, Repeat, Track } from '@shared/types'
import type { UpNext, UpNextRequest } from '../youtube/api'
import type { BackendEvent, PlayerBackend } from './backend'
import { Queue, type Mark } from './queue'
import type { PlayRecorder } from '../stats/recorder'

const LOAD_TIMEOUT_MS = 25_000
const MAX_FAILURES = 3
/** 남은 곡이 이보다 많지 않으면 다음 추천곡을 미리 받는다. */
const REFILL_AT = 5

/** 추천곡을 이어받는 곳 */
interface Station {
  next: string | null
  /** 사용자가 고른 믹스가 아니라 추천 이어 듣기가 시작했는지 */
  auto: boolean
}

export interface SavedPlayer {
  tracks: Track[]
  index: number
  volume: number
  shuffle: boolean
  repeat: Repeat
  /** 아래는 추천 기능이 생기기 전의 설정에는 없다. */
  marks?: Mark[]
  autoplay?: boolean
  station?: Station | null
}

interface Output {
  state: (state: PlayerState) => void
  progress: (progress: Progress) => void
  spectrum: (values: number[]) => void
  error: (message: string) => void
  save: (saved: SavedPlayer) => void
}

/** 대기열과 재생 상태를 관리하고 변경 내용을 화면에 전달한다. */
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
  private autoplay = false
  private station: Station | null = null
  private filling: Promise<void> | null = null
  /** 다른 곡을 틀거나 이어 듣기를 끌 때마다 늘어난다. 늦게 온 추천을 거르는 데 쓴다. */
  private stationId = 0
  /** 대기열이 끝나 추천곡이 오기를 기다리는 중 */
  private waiting = false

  constructor(
    private readonly backend: PlayerBackend,
    private readonly recorder: PlayRecorder,
    private readonly output: Output,
    private readonly recommend: (request: UpNextRequest) => Promise<UpNext>,
    saved: SavedPlayer | null,
  ) {
    if (saved) {
      this.queue.replace(saved.tracks, saved.index, saved.marks)
      this.autoplay = saved.autoplay ?? false
      this.station = saved.station ?? null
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
      shuffle: this.queue.shuffle, repeat: this.queue.repeat, autoplay: this.autoplay, ad: this.ad,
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
      marks: this.queue.items.map(({ suggested, auto }) => ({ suggested, auto })), autoplay: this.autoplay, station: this.station,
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

  // ---- 추천 이어 듣기 ----

  /** 대기열이 끝나면 추천곡을 이어야 하는지. 반복 중에는 대기열이 끝나지 않는다. */
  private get continues(): boolean {
    return this.queue.repeat === 'off' && (this.autoplay || this.station !== null)
  }

  /** 추천곡을 받아 대기열 뒤에 붙인다. 이미 받고 있으면 그 결과를 함께 기다린다. */
  private fill(): Promise<void> {
    if (this.filling) return this.filling
    const job: Promise<void> = this.request().finally(() => {
      if (this.filling === job) this.filling = null
    })
    this.filling = job
    return job
  }

  private async request(): Promise<void> {
    const { station, stationId } = this
    const seed = this.queue.last
    if (!seed) return
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('응답이 없습니다')), LOAD_TIMEOUT_MS)
    })
    const ask = async (request: UpNextRequest) => {
      const page = await Promise.race([this.recommend(request), late])
      const known = new Set(this.queue.items.map((item) => item.track.id))
      return { next: page.next, tracks: page.tracks.filter((track) => track.available && !known.has(track.id)) }
    }
    try {
      // 이어받는 값은 오래되면 쓸 수 없으므로, 새 곡이 없으면 마지막 곡을 기준으로 다시 찾는다.
      let page = station?.next ? await ask({ next: station.next }).catch(() => null) : null
      if (!page?.tracks.length) page = await ask({ videoId: seed.track.id })
      // 받는 동안 다른 곡을 틀었거나 이어 듣기를 껐으면 버린다.
      if (this.closed || stationId !== this.stationId || !this.continues) return
      this.station = { next: page.next, auto: station?.auto ?? true }
      this.queue.append(page.tracks)
      this.emit()
    } finally {
      clearTimeout(timer)
    }
  }

  /** 끊기지 않도록 미리 받는다. 실패하면 다음 곡으로 넘어갈 때 다시 시도한다. */
  private refill(): void {
    if (this.status !== 'stopped' && this.continues && this.queue.remaining <= REFILL_AT) void this.fill().catch(() => undefined)
  }

  /** 이전 추천을 잊는다. 받고 있던 결과도 쓰지 않는다. */
  private leaveStation(station: Station | null = null): void {
    this.station = station
    this.stationId += 1
    this.filling = null
  }

  /** 기다리는 동안 설정이 바뀌어 더 기다릴 필요가 없으면 바로 다음 동작을 한다. */
  private settle(): void {
    if (this.waiting && !this.continues) this.advance(false)
    else this.refill()
  }

  private async waitForMore(): Promise<void> {
    this.clearLoadTimer()
    this.loadId += 1
    const id = this.loadId
    this.waiting = true
    this.status = 'loading'
    this.backend.pause()
    this.emit()
    let problem = '더 추천할 곡이 없습니다'
    await this.fill().catch((error: unknown) => {
      problem = error instanceof Error ? error.message : String(error)
    })
    if (this.closed || id !== this.loadId) return
    if (this.queue.next(false)) return this.load()
    if (this.continues) this.output.error(`추천곡을 이어서 재생하지 못했습니다: ${problem}`)
    this.halt()
  }

  // ---- 조작 ----

  private load(positionMs = 0): void {
    const item = this.queue.current
    if (!item) return this.halt()
    const { track } = item
    this.clearLoadTimer()
    this.waiting = false
    this.loadId += 1
    const id = this.loadId
    this.status = 'loading'
    this.setProgress(positionMs, track.durationMs ?? 0)
    this.recorder.start(track, item.suggested)
    this.backend.load(id, track, positionMs)
    this.loadTimer = setTimeout(() => {
      if (id === this.loadId && this.status === 'loading') this.fail('응답이 없습니다')
    }, LOAD_TIMEOUT_MS)
    this.emit()
    this.refill()
  }

  private advance(automatic: boolean): void {
    if (this.queue.next(automatic)) this.load()
    else if (this.continues) void this.waitForMore()
    else this.halt()
  }

  /** 곡은 그대로 두고 처음 위치에서 멈춘다. */
  private halt(): void {
    this.clearLoadTimer()
    this.waiting = false
    this.loadId += 1
    this.status = 'stopped'
    this.backend.pause()
    this.setProgress(0, this.queue.current?.track.durationMs ?? 0)
    this.emit()
  }

  /** suggested는 추천으로 고른 목록이라는 뜻이다. */
  playTracks(tracks: Track[], index: number, suggested = false): void {
    if (!tracks.length) return
    this.recorder.finish('switched')
    this.failures = 0
    this.leaveStation()
    this.queue.replace(tracks, index, tracks.map(() => ({ suggested, auto: false })))
    this.load()
  }

  /** 끝없이 이어지는 추천을 재생한다. seed는 사용자가 고른 곡으로, 이미 듣고 있으면 끊지 않는다. */
  playStation(page: UpNext, seed: Track | null): void {
    const tracks = [...(seed ? [seed] : []), ...page.tracks.filter((track) => track.available && track.id !== seed?.id)]
    if (!tracks.length) throw new Error('추천할 곡이 없습니다')
    const same = seed !== null && !this.waiting && this.status !== 'stopped' && this.queue.current?.track.id === seed.id
    if (!same) this.recorder.finish('switched')
    this.failures = 0
    this.leaveStation({ next: page.next, auto: false })
    this.queue.replace(tracks, 0, tracks.map((track) => ({ suggested: track !== seed, auto: track !== seed })))
    if (same) {
      this.emit()
      this.refill()
    } else this.load()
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
    const lost = this.queue.remove(keys)
    if (!this.queue.items.length) this.leaveStation()
    if (!lost) return this.emit()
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
    // 기다리는 동안에는 멈출 곡이 없다.
    if (this.waiting) return this.halt()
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
    if (this.waiting) return
    if (!this.queue.next(false)) {
      if (!active || !this.continues) return
      this.recorder.finish('switched')
      return void this.waitForMore()
    }
    this.recorder.finish('switched')
    if (active) this.load()
    else this.halt()
  }

  /** 3초 넘게 들었으면 처음으로, 아니면 이전 곡으로 간다. */
  previous(): void {
    const active = this.status !== 'stopped'
    if (active && !this.waiting && this.progress.positionMs > 3000) return this.seek(0)
    if (!this.queue.previous()) return
    this.recorder.finish('switched')
    if (active) this.load()
    else this.halt()
  }

  seek(positionMs: number): void {
    if (this.status === 'stopped' || this.waiting) return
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
    this.settle()
  }

  setAutoplay(on: boolean): void {
    this.autoplay = on
    if (!on && this.station?.auto) {
      this.queue.dropAuto()
      this.leaveStation()
    }
    this.emit()
    this.settle()
  }

  shutdown(): void {
    this.closed = true
    this.clearLoadTimer()
    this.recorder.finish('quit')
  }
}
