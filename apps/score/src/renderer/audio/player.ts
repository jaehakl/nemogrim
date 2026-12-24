import type { Instrument } from '@shared/instrument'
import { newId, soundingEnd, songEnd, TempoMap, type Note, type Song, type Track } from '@shared/song'
import { readWav } from '@shared/wav'
import { api } from '../lib/api'
import { createStore } from '../lib/store'
import { toast, toastError } from '../state/feedback'
import { Band } from './band'
import { SAMPLE_RATE } from './render'
import type { Voice } from './voice'

export type Listening = 'song' | 'both' | 'reference'

export interface PlayerState {
  playing: boolean
  loading: boolean
  /** 되풀이할 구간(틱) */
  loop: { start: number; end: number } | null
  looping: boolean
  listening: Listening
  volume: number
}

export const player = createStore<PlayerState>({ playing: false, loading: false, loop: null, looping: false, listening: 'song', volume: 0.8 })

const TICK_MS = 25
const AHEAD = 0.18
const LEAD = 0.06

/** 컨텍스트 시각 time에 곡의 seconds(초)를 지난다. 반복하면 새 구간이 이어진다. */
interface Segment { time: number; seconds: number }
interface Sounding { note: Note; track: string; voice: Voice }

class Player {
  private context: AudioContext | null = null
  private master!: GainNode
  private songBus!: GainNode
  private referenceBus!: GainNode
  private band!: Band
  private song: Song | null = null
  private instruments: Instrument[] = []
  private tempo = new TempoMap([{ tick: 0, bpm: 120 }])
  private position = 0
  private segments: Segment[] = []
  /** 여기까지 예약했다(곡의 초). */
  private scheduled = 0
  private sounding: Sounding[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private session = 0
  private reference: { path: string; buffer: AudioBuffer } | null = null
  private referenceSources: AudioBufferSourceNode[] = []
  private auditions: Voice[] = []

  private open(): AudioContext {
    if (!this.context) {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' })
      this.context = context
      // 여러 악기가 겹쳐도 깨지지 않게 큰 소리만 누른다.
      const limiter = new DynamicsCompressorNode(context, { threshold: -4, knee: 3, ratio: 20, attack: 0.002, release: 0.15 })
      this.master = new GainNode(context, { gain: player.get().volume ** 2 })
      this.master.connect(limiter).connect(context.destination)
      this.songBus = new GainNode(context, { gain: 0.6 })
      this.referenceBus = new GainNode(context, { gain: 0 })
      this.songBus.connect(this.master)
      this.referenceBus.connect(this.master)
      this.band = new Band(context, this.songBus)
      this.applyListening()
    }
    return this.context
  }

  /** 곡이나 악기가 바뀌면 부른다. 재생 중이면 아직 나지 않은 음부터 새 내용으로 바꾼다. */
  update(song: Song | null, instruments: Instrument[]): void {
    const before = this.song
    if (song === before && instruments === this.instruments) return
    const tick = this.tick()
    this.song = song
    const changedInstruments = instruments !== this.instruments
    this.instruments = instruments
    if (!song) {
      this.stop()
      this.position = 0
      return
    }
    if (song.tempos !== before?.tempos) this.tempo = new TempoMap(song.tempos)
    if (!this.context) return
    this.band.sync(song)
    const notesChanged = changedInstruments || !before || song.tracks.some((track) => {
      const old = before.tracks.find((item) => item.id === track.id)
      return !old || old.notes !== track.notes || old.pedals !== track.pedals || old.program !== track.program ||
        old.instrumentId !== track.instrumentId || old.drums !== track.drums
    }) || before.tracks.length !== song.tracks.length
    const retimed = song.tempos !== before?.tempos
    if (!notesChanged && !retimed) return
    const session = this.session
    void this.band.prepare(song, instruments).then(() => {
      if (!player.get().playing || session !== this.session || this.song !== song) return
      if (retimed) this.restart(tick)
      else this.reschedule()
    })
  }

  /** 지금 재생 위치(틱) */
  tick(): number {
    if (!player.get().playing || !this.context || !this.segments.length) return this.position
    const now = this.context.currentTime - (this.context.outputLatency || 0)
    const segment = this.segments.findLast((item) => item.time <= now) ?? this.segments[0]
    return Math.max(0, this.tempo.ticks(segment.seconds + Math.max(0, now - segment.time)))
  }

  async play(from = this.position): Promise<void> {
    const song = this.song
    if (!song || player.get().playing || player.get().loading) return
    const context = this.open()
    const session = ++this.session
    player.set({ loading: true })
    try {
      await context.resume()
      this.band.sync(song)
      const [failed] = await Promise.all([this.band.prepare(song, this.instruments), this.loadReference(song)])
      if (session !== this.session) return
      if (failed.length) toast(`샘플 파일 ${failed.length}개를 읽지 못했습니다: ${failed[0]}`, { tone: 'error' })
      const { loop, looping } = player.get()
      const end = songEnd(this.song ?? song)
      let start = from
      if (looping && loop && (start < loop.start || start >= loop.end)) start = loop.start
      else if (start >= end) start = 0
      player.set({ playing: true })
      this.restart(start)
      this.timer = setInterval(() => this.schedule(), TICK_MS)
    } catch (error) {
      toastError(error)
    } finally {
      if (session === this.session) player.set({ loading: false })
    }
  }

  /** 멈춘 자리에 그대로 둔다. */
  pause(): void {
    this.position = this.tick()
    this.halt()
  }

  stop(): void {
    this.halt()
  }

  private halt(): void {
    this.session += 1
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.silence()
    this.segments = []
    player.set({ playing: false, loading: false })
  }

  seek(tick: number): void {
    this.position = Math.max(0, tick)
    if (player.get().playing) this.restart(this.position)
  }

  private silence(): void {
    if (!this.context) return
    const now = this.context.currentTime
    for (const { voice } of this.sounding) voice.stop(now)
    this.sounding = []
    this.stopReference()
  }

  private stopReference(): void {
    for (const source of this.referenceSources) source.stop()
    this.referenceSources = []
  }

  private restart(tick: number): void {
    this.silence()
    const seconds = this.tempo.seconds(tick)
    const time = this.context!.currentTime + LEAD
    this.position = tick
    this.segments = [{ time, seconds }]
    this.scheduled = seconds
    this.chase(seconds, time)
    this.startReference(seconds, time)
    this.schedule()
  }

  /** 시작 위치에서 이미 울리고 있어야 할 음을 중간부터 낸다. */
  private chase(seconds: number, time: number): void {
    const tick = Math.round(this.tempo.ticks(seconds))
    for (const track of this.song!.tracks) {
      for (const note of track.notes) {
        if (note.tick >= tick) break
        const end = soundingEnd(note, track.pedals)
        if (end <= tick) continue
        this.voice(track, note, time, this.tempo.seconds(end) - seconds, seconds - this.tempo.seconds(note.tick))
      }
    }
  }

  private voice(track: Track, note: Note, when: number, duration: number, elapsed = 0): void {
    const voice = this.band.play(track, note, { when, duration, elapsed })
    if (voice) this.sounding.push({ note, track: track.id, voice })
  }

  /** 편집한 내용으로 다시 예약한다. 이미 나고 있는 음은 지워졌을 때만 끊는다. */
  private reschedule(): void {
    const now = this.context!.currentTime
    const current = new Set(this.song!.tracks.flatMap((track) => track.notes))
    this.sounding = this.sounding.filter(({ note, voice }) => {
      if (voice.start <= now && current.has(note)) return true
      voice.stop(now)
      return false
    })
    const segment = this.segments.findLast((item) => item.time <= now) ?? this.segments[0]
    this.segments = [segment]
    this.scheduled = segment.seconds + Math.max(0, now - segment.time)
    this.schedule()
  }

  private schedule(): void {
    const { context, song } = this
    if (!context || !song || !player.get().playing) return
    const now = context.currentTime
    this.sounding = this.sounding.filter(({ voice }) => voice.end > now)
    const { loop, looping } = player.get()
    const end = this.tempo.seconds(songEnd(song))
    for (let guard = 0; guard < 50; guard += 1) {
      const segment = this.segments.at(-1)!
      const limit = segment.seconds + (now + AHEAD - segment.time)
      const border = looping && loop ? this.tempo.seconds(loop.end) : Infinity
      // 재생 위치가 이미 반복 구간을 지났으면 되돌아가지 않고 끝까지 간다.
      const bounded = this.scheduled < border
      const until = bounded ? Math.min(limit, border) : limit
      if (until > this.scheduled) this.scheduleNotes(song, segment, this.scheduled, until, bounded ? border : Infinity)
      this.scheduled = Math.max(this.scheduled, until)
      if (!bounded || until < border) break
      const next = { time: segment.time + (border - segment.seconds), seconds: this.tempo.seconds(loop!.start) }
      this.segments = [...this.segments.slice(-3), next]
      this.scheduled = next.seconds
      this.chase(next.seconds, next.time)
      this.startReference(next.seconds, next.time)
    }
    const first = this.segments.at(-1)!
    const played = first.seconds + (now - first.time)
    const rest = player.get().listening !== 'song' && this.reference && song.reference ? this.reference.buffer.duration - song.reference.offset : 0
    if (played > Math.max(end, rest) + 0.5) {
      this.halt()
      this.position = 0
    }
  }

  private scheduleNotes(song: Song, segment: Segment, from: number, until: number, border: number): void {
    // 틱은 정수이므로 같은 음을 두 번 예약하거나 건너뛰지 않게 올림해서 나눈다.
    const first = Math.ceil(this.tempo.ticks(from) - 1e-6)
    const last = Math.ceil(this.tempo.ticks(until) - 1e-6)
    for (const track of song.tracks) {
      const { notes } = track
      let low = 0
      let high = notes.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (notes[middle].tick < first) low = middle + 1
        else high = middle
      }
      for (let index = low; index < notes.length && notes[index].tick < last; index += 1) {
        const note = notes[index]
        const start = this.tempo.seconds(note.tick)
        const end = Math.min(border, this.tempo.seconds(soundingEnd(note, track.pedals)))
        this.voice(track, note, Math.max(segment.time + (start - segment.seconds), this.context!.currentTime), end - start)
      }
    }
  }

  /** 건반을 누르거나 음표를 넣을 때 한 음만 들려준다. */
  async audition(track: Track, pitch: number, velocity = 90, seconds = 0.45): Promise<void> {
    const context = this.open()
    await context.resume()
    const note: Note = { id: newId(), tick: 0, duration: 1, pitch, velocity }
    // 원래 트랙이 음소거여도 들리도록 바로 내보낸다.
    await this.band.prepare({ ...(this.song ?? { tempos: [], meters: [], keys: [], reference: null }), tracks: [{ ...track, notes: [note] }] }, this.instruments)
    for (const voice of this.auditions) voice.stop(context.currentTime)
    const voice = this.band.play(track, note, { when: context.currentTime + 0.01, duration: seconds }, this.songBus)
    this.auditions = voice ? [voice] : []
  }

  setVolume(volume: number): void {
    player.set({ volume })
    this.master?.gain.setTargetAtTime(volume ** 2, this.context!.currentTime, 0.01)
  }

  setLoop(loop: PlayerState['loop'], looping = player.get().looping): void {
    player.set({ loop, looping: Boolean(loop) && looping })
    if (player.get().playing && this.segments.length) this.reschedule()
  }

  setListening(listening: Listening): void {
    player.set({ listening })
    this.applyListening()
    if (listening === 'song' || !this.song) return
    const tick = this.tick()
    void this.loadReference(this.song).then(() => {
      if (player.get().playing && !this.referenceSources.length) this.restart(tick)
    })
  }

  private applyListening(): void {
    if (!this.context) return
    const { listening } = player.get()
    const now = this.context.currentTime
    this.songBus.gain.setTargetAtTime(listening === 'reference' ? 0 : 0.6, now, 0.01)
    this.referenceBus.gain.setTargetAtTime(listening === 'song' ? 0 : 0.6, now, 0.01)
  }

  /** 원본 음원은 처음 들을 때 읽는다. */
  private async loadReference(song: Song): Promise<void> {
    const { reference } = song
    if (!reference || player.get().listening === 'song' || this.reference?.path === reference.path) return
    try {
      const { rate, channels } = readWav(await api.readReference(reference.path))
      const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: rate })
      channels.forEach((samples, channel) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
      this.reference = { path: reference.path, buffer }
    } catch (error) {
      toastError(error)
      player.set({ listening: 'song' })
      this.applyListening()
    }
  }

  private startReference(seconds: number, time: number): void {
    const reference = this.song?.reference
    for (const source of this.referenceSources) source.stop(time)
    this.referenceSources = []
    if (!reference || this.reference?.path !== reference.path || !this.context) return
    const at = seconds + reference.offset
    if (at >= this.reference.buffer.duration) return
    const source = new AudioBufferSourceNode(this.context, { buffer: this.reference.buffer })
    source.connect(this.referenceBus)
    source.start(time + Math.max(0, -at), Math.max(0, at))
    this.referenceSources = [source]
  }
}

export const engine = new Player()
