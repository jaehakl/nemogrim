/** 4분음표 하나의 틱 수 */
export const PPQ = 480

export interface Note {
  id: string
  tick: number
  duration: number
  /** MIDI 음 번호. 60이 C4(가온 다) */
  pitch: number
  /** 1~127 */
  velocity: number
}

export interface Pedal {
  start: number
  end: number
}

export interface Track {
  id: string
  name: string
  /** General MIDI 음색 0~127 */
  program: number
  drums: boolean
  /** 직접 고른 악기. null이면 음색 번호에 맞는 악기를 쓴다. */
  instrumentId: number | null
  /** 0~1 */
  volume: number
  /** -1(왼쪽)~1(오른쪽) */
  pan: number
  mute: boolean
  solo: boolean
  /** tick, pitch 순서 */
  notes: Note[]
  pedals: Pedal[]
}

export interface Tempo { tick: number; bpm: number }
export interface Meter { tick: number; beats: number; unit: number }
export interface Key { tick: number; fifths: number; minor: boolean }

/** 추출에 쓴 원본 음원. 곡과 맞춰 들을 수 있다. */
export interface Reference {
  path: string
  name: string
  /** 곡의 0틱에 해당하는 음원의 시각(초). 음수면 곡이 먼저 시작한다. */
  offset: number
}

export interface Song {
  /** 셋 다 비어 있지 않고 첫 항목은 0틱에 있다. */
  tempos: Tempo[]
  meters: Meter[]
  keys: Key[]
  tracks: Track[]
  reference: Reference | null
}

export const MIN_BPM = 10
export const MAX_BPM = 400

export const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/** XML의 id로도 쓰므로 글자로 시작한다. */
export const newId = () => `n${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

export const byTime = (a: Note, b: Note) => a.tick - b.tick || a.pitch - b.pitch

export function createTrack(fields: Partial<Track> = {}): Track {
  return {
    id: newId(), name: '새 트랙', program: 0, drums: false, instrumentId: null, volume: 0.8, pan: 0,
    mute: false, solo: false, notes: [], pedals: [], ...fields,
  }
}

export function createSong(fields: Partial<Song> = {}): Song {
  return {
    tempos: [{ tick: 0, bpm: 120 }], meters: [{ tick: 0, beats: 4, unit: 4 }], keys: [{ tick: 0, fifths: 0, minor: false }],
    tracks: [], reference: null, ...fields,
  }
}

/** 시각 순으로 정리하고, 같은 시각은 마지막 것만, 바로 앞과 값이 같으면 뺀다. 0틱에 값이 없으면 기본값을 넣는다. */
export function cleanChanges<T extends { tick: number }>(items: T[], fallback: T, same: (a: T, b: T) => boolean): T[] {
  const result: T[] = [{ ...fallback, tick: 0 }]
  for (const item of [...items].sort((a, b) => a.tick - b.tick)) {
    if (item.tick <= result.at(-1)!.tick) result.pop()
    if (!result.length || !same(result.at(-1)!, item)) result.push({ ...item, tick: Math.max(0, item.tick) })
  }
  return result
}

export const cleanTempos = (items: Tempo[]) => cleanChanges(items, { tick: 0, bpm: 120 }, (a, b) => a.bpm === b.bpm)
export const cleanMeters = (items: Meter[]) =>
  cleanChanges(items, { tick: 0, beats: 4, unit: 4 }, (a, b) => a.beats === b.beats && a.unit === b.unit)
export const cleanKeys = (items: Key[]) =>
  cleanChanges(items, { tick: 0, fifths: 0, minor: false }, (a, b) => a.fifths === b.fifths && a.minor === b.minor)

/** 그 시각에 적용되는 마지막 항목 */
export function at<T extends { tick: number }>(items: T[], tick: number): T {
  let low = 0
  let high = items.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (items[middle].tick <= tick) low = middle
    else high = middle - 1
  }
  return items[low]
}

export const songEnd = (song: Song) =>
  song.tracks.reduce((end, track) => track.notes.reduce((last, note) => Math.max(last, note.tick + note.duration), end), 0)

/** 페달을 밟고 있으면 건반에서 손을 떼도 페달을 뗄 때까지 울린다. */
export function soundingEnd(note: Note, pedals: Pedal[]): number {
  const end = note.tick + note.duration
  return pedals.find((pedal) => pedal.start <= end && end < pedal.end)?.end ?? end
}

/** 들리는 트랙. 솔로가 하나라도 있으면 솔로만 들린다. */
export function audibleTracks(tracks: Track[]): Track[] {
  const solo = tracks.some((track) => track.solo)
  return tracks.filter((track) => (solo ? track.solo : !track.mute))
}

/** 틱과 초를 서로 바꾼다. */
export class TempoMap {
  private readonly parts: { tick: number; time: number; secondsPerTick: number }[] = []

  constructor(tempos: Tempo[]) {
    let time = 0
    for (const { tick, bpm } of tempos) {
      const previous = this.parts.at(-1)
      if (previous) time = previous.time + (tick - previous.tick) * previous.secondsPerTick
      this.parts.push({ tick, time, secondsPerTick: 60 / bpm / PPQ })
    }
  }

  private find(value: number, key: 'tick' | 'time') {
    let low = 0
    let high = this.parts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (this.parts[middle][key] <= value) low = middle
      else high = middle - 1
    }
    return this.parts[low]
  }

  seconds(tick: number): number {
    const part = this.find(tick, 'tick')
    return part.time + (tick - part.tick) * part.secondsPerTick
  }

  ticks(seconds: number): number {
    const part = this.find(seconds, 'time')
    return part.tick + (seconds - part.time) / part.secondsPerTick
  }
}

export interface Bar {
  /** 0부터 */
  index: number
  tick: number
  length: number
  meter: Meter
}

export const barLength = (meter: Pick<Meter, 'beats' | 'unit'>) => (PPQ * 4 * meter.beats) / meter.unit

/** end 틱까지 덮는 마디. 마디 중간에 박자가 바뀌면 그 자리에서 새 마디가 시작한다. */
export function barsUntil(meters: Meter[], end: number): Bar[] {
  const bars: Bar[] = []
  for (const [order, meter] of meters.entries()) {
    const stop = meters[order + 1]?.tick ?? Math.max(end, meter.tick + 1)
    for (let tick = meter.tick; tick < stop; ) {
      const length = Math.min(barLength(meter), meters[order + 1] ? stop - tick : Infinity)
      bars.push({ index: bars.length, tick, length, meter })
      tick += length
    }
    if (stop >= end) break
  }
  return bars
}

/** 음표가 이만큼 일찍 시작한 것은 연주의 흔들림으로 본다. */
const EARLY = PPQ / 8

/** 원본 음원이 시작하기도 전에 놓인 빈 마디를 앞에서 뺀다. 채보 엔진이 자리를 맞추려고 넣은 마디다. */
export function dropLeadingBars(song: Song): Song {
  if (!song.reference || !songEnd(song)) return song
  const { length } = barAt(song.meters, 0)
  const seconds = new TempoMap(song.tempos).seconds(length)
  if (song.reference.offset + seconds > 0.05 || song.tracks.some((track) => track.notes.some((note) => note.tick < length - EARLY))) return song
  const back = (tick: number) => Math.max(0, tick - length)
  const shift = <T extends { tick: number }>(items: T[]) => [{ ...at(items, length), tick: 0 }, ...items.filter((item) => item.tick > length).map((item) => ({ ...item, tick: back(item.tick) }))]
  return dropLeadingBars({
    ...song, tempos: shift(song.tempos), meters: shift(song.meters), keys: shift(song.keys),
    tracks: song.tracks.map((track) => ({
      ...track, notes: track.notes.map((note) => ({ ...note, tick: back(note.tick) })),
      pedals: track.pedals.filter((pedal) => pedal.end > length).map((pedal) => ({ ...pedal, start: back(pedal.start), end: back(pedal.end) })),
    })),
    reference: { ...song.reference, offset: song.reference.offset + seconds },
  })
}

/** 그 틱이 든 마디 */
export function barAt(meters: Meter[], tick: number): Bar {
  let index = 0
  for (const [order, meter] of meters.entries()) {
    const stop = meters[order + 1]?.tick ?? Infinity
    const full = barLength(meter)
    if (tick < stop) {
      const count = Math.floor((tick - meter.tick) / full)
      const start = meter.tick + count * full
      return { index: index + count, tick: start, length: Math.min(full, stop - start), meter }
    }
    index += Math.ceil((stop - meter.tick) / full)
  }
  throw new Error('박자표가 비어 있습니다')
}

const STEP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12)
/** `A4`처럼. 60이 C4 */
export const pitchName = (pitch: number) => `${STEP_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`

/** `C#4`, `Bb3`, `60`을 음 번호로. 잘못된 값은 null */
export function parsePitch(text: string): number | null {
  const value = text.trim()
  if (/^\d{1,3}$/.test(value)) return Number(value) <= 127 ? Number(value) : null
  const match = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(value)
  if (!match) return null
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()]!
  const shift = match[2] === '' ? 0 : '#♯'.includes(match[2]) ? 1 : -1
  const pitch = base + shift + (Number(match[3]) + 1) * 12
  return pitch >= 0 && pitch <= 127 ? pitch : null
}

export const frequencyOf = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)
