import { at, barsUntil, PPQ, songEnd, type Bar, type Key, type Note, type Song, type Track } from './song'

/** 붙임줄로 이어진 음표의 한 조각. 같은 때 시작하고 끝나는 음은 화음으로 묶는다. */
export interface Piece {
  /** 마디 시작부터의 틱 */
  start: number
  duration: number
  /** 비어 있으면 쉼표 */
  notes: { note: Note; first: boolean; last: boolean; segment: number }[]
  /** 점을 뺀 음표 이름과 점의 수 */
  type: NoteType
  dots: number
  /** 셋잇단음표 안에 있는지, 그 처음과 끝인지 */
  tuplet: { start: boolean; stop: boolean } | null
  /** 16분음표 이하 단계별 꼬리 연결 */
  beams: Beam[]
}

export type NoteType = 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd' | '64th'
export type Beam = 'begin' | 'continue' | 'end' | 'forward hook' | 'backward hook'
export type Clef = 'treble' | 'bass' | 'alto' | 'percussion'

export interface StaffBar {
  /** 성부별 조각. 첫 성부는 마디를 꽉 채우고 나머지는 쉼표를 그리지 않는다. */
  voices: Piece[][]
}

export interface Staff {
  clef: Clef
  bars: StaffBar[]
}

export interface Part {
  track: Track
  staves: Staff[]
}

export interface Score {
  bars: Bar[]
  parts: Part[]
}

const MAX_VOICES = 4
const THIRD = PPQ / 3
const VALUES: [NoteType, number][] = [
  ['whole', PPQ * 4], ['half', PPQ * 2], ['quarter', PPQ], ['eighth', PPQ / 2], ['16th', PPQ / 4], ['32nd', PPQ / 8], ['64th', PPQ / 16],
]
const FLAGS: Record<NoteType, number> = { whole: 0, half: 0, quarter: 0, eighth: 1, '16th': 2, '32nd': 3, '64th': 4 }

interface Timed { note: Note; start: number; end: number }

const isCompound = (bar: Bar) => bar.meter.unit === 8 && bar.meter.beats % 3 === 0
const beatOf = (bar: Bar) => (isCompound(bar) ? PPQ * 1.5 : PPQ)

/** 박마다 음표 시작이 가장 잘 맞는 눈금. 촘촘한 눈금일수록 불리하게 셈해 필요할 때만 쓴다. */
function chooseGrid(onsets: number[], compound: boolean): number {
  const candidates = compound
    ? [[PPQ / 4, 0], [PPQ / 8, 22]]
    : [[PPQ / 4, 0], [THIRD, 14], [THIRD / 2, 24], [PPQ / 8, 22]]
  let best = PPQ / 4
  let score = Infinity
  for (const [grid, penalty] of candidates) {
    const error = onsets.reduce((sum, onset) => sum + Math.abs(onset - Math.round(onset / grid) * grid), 0) / Math.max(1, onsets.length)
    // 손으로 넣은 음표처럼 정확히 놓여 있으면 망설일 이유가 없다.
    const total = error + (error < 0.5 ? penalty / 100 : penalty)
    if (total < score) {
      score = total
      best = grid
    }
  }
  return best
}

/** 연주한 시각을 악보에 적을 수 있는 자리로 옮긴다. 곡의 음표는 바뀌지 않는다. */
function fit(notes: Note[], bars: Bar[]): { timed: Timed[]; grids: Map<number, number> } {
  const barOf = (tick: number) => {
    let low = 0
    let high = bars.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (bars[middle].tick <= tick) low = middle
      else high = middle - 1
    }
    return bars[low]
  }
  /** 4분음표 단위 구간의 시작 */
  const cellOf = (tick: number) => {
    const bar = barOf(tick)
    return bar.tick + Math.floor((tick - bar.tick) / PPQ) * PPQ
  }
  const onsets = new Map<number, number[]>()
  for (const note of notes) {
    const cell = cellOf(note.tick)
    const list = onsets.get(cell)
    if (list) list.push(note.tick - cell)
    else onsets.set(cell, [note.tick - cell])
  }
  const grids = new Map<number, number>()
  for (const [cell, list] of onsets) grids.set(cell, chooseGrid(list, isCompound(barOf(cell))))
  const gridAt = (cell: number) => grids.get(cell) ?? PPQ / 4
  const snap = (tick: number) => {
    const cell = cellOf(tick)
    const grid = gridAt(cell)
    const bar = barOf(tick)
    return Math.min(cell + Math.round((tick - cell) / grid) * grid, Math.min(cell + PPQ, bar.tick + bar.length))
  }
  const timed = notes.map((note) => {
    const start = snap(note.tick)
    const end = snap(note.tick + note.duration)
    return { note, start, end: end > start ? end : start + gridAt(cellOf(start)) }
  })
  return { timed, grids }
}

/** 겹치지 않는 줄로 나눈다. 줄이 모자라면 가장 먼저 끝나는 음을 줄여 자리를 만든다. */
function assignVoices(timed: Timed[]): Timed[][][] {
  const chords = new Map<string, Timed[]>()
  for (const item of timed) {
    const key = `${item.start}-${item.end}`
    const chord = chords.get(key)
    // 눈금에 맞추다 같은 음이 포개지면 하나만 적는다.
    if (chord?.some(({ note }) => note.pitch === item.note.pitch)) continue
    if (chord) chord.push(item)
    else chords.set(key, [item])
  }
  const top = (chord: Timed[]) => Math.max(...chord.map(({ note }) => note.pitch))
  const ordered = [...chords.values()].sort((a, b) => a[0].start - b[0].start || top(b) - top(a) || b[0].end - a[0].end)
  const voices: Timed[][][] = []
  for (const chord of ordered) {
    const { start } = chord[0]
    let voice = voices.find((list) => list.at(-1)![0].end <= start)
    if (!voice && voices.length < MAX_VOICES) {
      voice = []
      voices.push(voice)
    }
    if (!voice) {
      const shortened = voices.filter((list) => list.at(-1)![0].start < start).sort((a, b) => a.at(-1)![0].end - b.at(-1)![0].end)[0]
      if (!shortened) continue
      for (const item of shortened.at(-1)!) item.end = start
      voice = shortened
    }
    voice.push(chord)
  }
  return voices
}

/** 그 자리에 하나의 음표로 적어도 박을 알아볼 수 있는지 */
function readable(position: number, duration: number, dotted: boolean, rest: boolean, bar: Bar): boolean {
  if (isCompound(bar)) {
    const beat = PPQ * 1.5
    if (duration % beat === 0) return position % beat === 0
    if (Math.floor(position / beat) !== Math.floor((position + duration - 1) / beat)) return false
    return position % (dotted ? duration / 3 : Math.min(duration, PPQ / 2)) === 0
  }
  if (rest) return !dotted && position % duration === 0
  if (dotted) return position % ((duration * 4) / 3) === 0 || (duration >= PPQ * 1.5 && position % PPQ === 0 && position + duration === bar.length)
  if (duration >= PPQ * 4) return position === 0
  if (duration >= PPQ) return position % PPQ === 0 || (duration === PPQ && position % (PPQ * 2) === PPQ / 2)
  return position % duration === 0 || (position % duration === duration / 2 && Math.floor(position / PPQ) === Math.floor((position + duration - 1) / PPQ))
}

function spell(position: number, remaining: number, rest: boolean, bar: Bar): { type: NoteType; dots: number; duration: number } {
  for (const [type, value] of VALUES) {
    for (const dots of [1, 0]) {
      const duration = dots ? value * 1.5 : value
      if (duration <= remaining && Number.isInteger(duration) && readable(position, duration, dots === 1, rest, bar)) return { type, dots, duration }
    }
  }
  // 눈금에 맞지 않는 짧은 나머지. 마디 길이가 특이할 때만 생긴다.
  return { type: '64th', dots: 0, duration: remaining }
}

/** 셋잇단 안의 길이. 160은 8분, 320은 4분음표 모양으로 적는다. */
const TRIPLETS: [number, NoteType, number][] = [[320, 'quarter', 0], [240, 'eighth', 1], [160, 'eighth', 0], [80, '16th', 0]]

/** 한 성부의 한 마디를 적을 수 있는 음표와 쉼표로 자른다. */
function writeBar(chords: Timed[][], bar: Bar, grids: Map<number, number>, complete: boolean): Piece[] {
  const pieces: Piece[] = []
  /** 그 자리의 박을 셋잇단으로 적는지 */
  const triplet = (position: number) => {
    const grid = grids.get(bar.tick + Math.floor(position / PPQ) * PPQ)
    return grid === THIRD || grid === THIRD / 2
  }
  const fill = (from: number, to: number, chord: Timed[] | null) => {
    let position = from
    while (position < to) {
      const cell = Math.floor(position / PPQ) * PPQ
      const border = Math.min(cell + PPQ, bar.length)
      const inside = triplet(position) && !(position === cell && to >= border)
      let next: { type: NoteType; dots: number; duration: number }
      if (inside) {
        const room = Math.min(to, border) - position
        const [duration, type, dots] = TRIPLETS.find(([value]) => value <= room) ?? [room, '16th' as const, 0]
        next = { type, dots, duration }
      } else {
        // 셋잇단이 시작되는 박을 건너 적지 않는다.
        let stop = to
        for (let ahead = cell + PPQ; ahead < to; ahead += PPQ) {
          if (triplet(ahead) && to < ahead + PPQ) {
            stop = ahead
            break
          }
        }
        next = spell(position, stop - position, chord === null, bar)
      }
      const start = bar.tick + position
      const end = start + next.duration
      pieces.push({
        start: position, duration: next.duration, type: next.type, dots: next.dots, tuplet: inside ? { start: false, stop: false } : null, beams: [],
        notes: (chord ?? []).map((item) => ({ note: item.note, first: start === item.start, last: end === item.end, segment: 0 }))
          .sort((a, b) => a.note.pitch - b.note.pitch),
      })
      position += next.duration
    }
  }
  let position = 0
  for (const chord of chords) {
    const start = Math.max(0, chord[0].start - bar.tick)
    const end = Math.min(bar.length, chord[0].end - bar.tick)
    if (start > position) fill(position, start, null)
    fill(start, end, chord)
    position = end
  }
  if (position < bar.length && (complete || position > 0)) fill(position, bar.length, null)

  // 셋잇단 묶음의 처음과 끝
  for (const [index, piece] of pieces.entries()) {
    if (!piece.tuplet) continue
    const cell = Math.floor(piece.start / PPQ)
    const same = (other: Piece | undefined) => Boolean(other?.tuplet) && Math.floor(other!.start / PPQ) === cell
    piece.tuplet = { start: !same(pieces[index - 1]), stop: !same(pieces[index + 1]) }
  }
  connectBeams(pieces, bar)
  return pieces
}

function connectBeams(pieces: Piece[], bar: Bar): void {
  const beat = beatOf(bar)
  const groups: Piece[][] = []
  for (const piece of pieces) {
    const previous = groups.at(-1)?.at(-1)
    const flagged = piece.notes.length > 0 && FLAGS[piece.type] > 0
    if (!flagged) {
      groups.push([])
      continue
    }
    if (previous && Math.floor(previous.start / beat) === Math.floor(piece.start / beat)) groups.at(-1)!.push(piece)
    else groups.push([piece])
  }
  for (const group of groups) {
    if (group.length < 2) continue
    for (const [index, piece] of group.entries()) {
      for (let level = 1; level <= FLAGS[piece.type]; level += 1) {
        const before = index > 0 && FLAGS[group[index - 1].type] >= level
        const after = index < group.length - 1 && FLAGS[group[index + 1].type] >= level
        piece.beams.push(before && after ? 'continue' : before ? 'end' : after ? 'begin' : index ? 'backward hook' : 'forward hook')
      }
    }
  }
}

const isKeyboard = (program: number) => program <= 7 || (program >= 16 && program <= 23) || program === 46 || program === 8 || program === 12

/** 손가락이 넓게 벌어지는 악기만 큰보표를 쓴다. */
function chooseStaves(track: Track): { clef: Clef; low: number; high: number }[] {
  if (track.drums) return [{ clef: 'percussion', low: 0, high: 127 }]
  const pitches = track.notes.map((note) => note.pitch).sort((a, b) => a - b)
  if (!pitches.length) return [{ clef: 'treble', low: 0, high: 127 }]
  if (isKeyboard(track.program) && (track.program <= 7 || pitches[0] < 57) && pitches[0] < 60 && pitches.at(-1)! >= 60) {
    return [{ clef: 'treble', low: 60, high: 127 }, { clef: 'bass', low: 0, high: 59 }]
  }
  const middle = pitches[pitches.length >> 1]
  if (track.program === 41 && middle < 74) return [{ clef: 'alto', low: 0, high: 127 }]
  return [{ clef: middle >= 58 ? 'treble' : 'bass', low: 0, high: 127 }]
}

export function buildScore(song: Song, end = songEnd(song)): Score {
  const bars = barsUntil(song.meters, Math.max(end, 1))
  const parts = song.tracks.map((track): Part => {
    const { timed, grids } = fit(track.notes, bars)
    // 반올림으로 마지막 마디를 넘은 음은 마디 끝에서 자른다.
    const limit = bars.at(-1)!.tick + bars.at(-1)!.length
    const inside = timed.filter((item) => item.start < limit).map((item) => ({ ...item, end: Math.min(item.end, limit) }))
    if (track.drums) shortenDrums(inside, bars)
    const segments = new Map<string, number>()
    const staves = chooseStaves(track).map(({ clef, low, high }): Staff => {
      const voices = assignVoices(inside.filter(({ note }) => note.pitch >= low && note.pitch <= high))
      const cursors = voices.map(() => 0)
      return {
        clef,
        bars: bars.map((bar) => {
          const lines = (voices.length ? voices : [[]]).map((voice, index) => {
            const chords: Timed[][] = []
            let cursor = cursors[index] ?? 0
            while (cursor < voice.length && voice[cursor][0].end <= bar.tick) cursor += 1
            cursors[index] = cursor
            for (; cursor < voice.length && voice[cursor][0].start < bar.tick + bar.length; cursor += 1) chords.push(voice[cursor])
            return writeBar(chords, bar, grids, index === 0)
          })
          for (const piece of lines.flat()) {
            for (const item of piece.notes) {
              item.segment = segments.get(item.note.id) ?? 0
              segments.set(item.note.id, item.segment + 1)
            }
          }
          return { voices: lines.filter((line, index) => index === 0 || line.some((piece) => piece.notes.length)) }
        }),
      }
    })
    return { track, staves }
  })
  return { bars, parts }
}

/** 북소리는 길이가 뜻이 없으므로 다음 소리나 박 끝까지로 적어 쉼표를 줄인다. */
function shortenDrums(items: Timed[], bars: Bar[]): void {
  const starts = [...new Set(items.map((item) => item.start))].sort((a, b) => a - b)
  let index = 0
  let bar = 0
  for (const start of starts) {
    index += 1
    while (bar < bars.length - 1 && bars[bar + 1].tick <= start) bar += 1
    const beat = beatOf(bars[bar])
    const border = bars[bar].tick + (Math.floor((start - bars[bar].tick) / beat) + 1) * beat
    const end = Math.min(starts[index] ?? Infinity, border, bars[bar].tick + bars[bar].length)
    for (const item of items) if (item.start === start) item.end = end
  }
}

// ── 음 이름 ──

const STEPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'] as const
export interface Spelling { step: (typeof STEPS)[number]; alter: number; octave: number }

/** 조에 어울리는 이름으로 적는다. 다장조에서는 E♭, B♭, F♯, C♯, G♯을 쓴다. */
export function spellPitch(pitch: number, key: Pick<Key, 'fifths' | 'minor'>): Spelling {
  const lowest = key.fifths - (key.minor ? 2 : 3)
  // 5도권에서 음이 있는 자리. C가 0, G가 1
  const base = (pitch * 7) % 12
  const fifth = base + Math.ceil((lowest - base) / 12) * 12
  const step = STEPS[(((fifth + 1) % 7) + 7) % 7]
  const alter = Math.floor((fifth + 1) / 7)
  return { step, alter, octave: Math.floor((pitch - alter) / 12) - 1 }
}

/** 조표가 그 음에 붙이는 변화 */
export function keyAlter(step: Spelling['step'], fifths: number): number {
  const order = STEPS.indexOf(step)
  if (fifths > 0) return order < fifths ? 1 : 0
  return 6 - order < -fifths ? -1 : 0
}

export const keyAt = (song: Song, tick: number) => at(song.keys, tick)
