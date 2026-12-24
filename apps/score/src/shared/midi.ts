import { parseMidi, writeMidi, type MidiData, type MidiEvent } from 'midi-file'
import { programName } from './gm'
import {
  byTime, clamp, cleanKeys, cleanMeters, cleanTempos, createTrack, MAX_BPM, MIN_BPM, newId, PPQ,
  type Key, type Meter, type Note, type Pedal, type Song, type Tempo, type Track,
} from './song'

const DRUM_CHANNEL = 9
const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]

/** midi-file은 글자를 바이트 그대로 다룬다. UTF-8이 아니면 한국어 Windows 인코딩으로 읽는다. */
function decodeText(raw: string): string {
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('euc-kr').decode(bytes)
  }
}

const encodeText = (text: string) => Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join('')

export interface Imported {
  song: Song
  title: string | null
  /** 가져오면서 빠지거나 달라진 것 */
  warnings: string[]
}

interface Part {
  name: string
  channel: number
  program: number | null
  volume: number | null
  pan: number | null
  notes: Note[]
  pedals: Pedal[]
  pedalFrom: number | null
  open: Map<number, { tick: number; velocity: number }[]>
}

export function readMidi(data: Uint8Array): Imported {
  let midi: MidiData
  try {
    midi = parseMidi(data)
  } catch (error) {
    throw new Error(`MIDI 파일을 읽을 수 없습니다 (${error instanceof Error ? error.message : String(error)})`)
  }
  const { header } = midi
  if (header.format === 2) throw new Error('여러 곡이 든 MIDI(형식 2)는 열 수 없습니다')
  // SMPTE 시간은 120BPM으로 본다.
  const ppq = header.ticksPerBeat ?? ((header.framesPerSecond ?? 25) * (header.ticksPerFrame ?? 40)) / 2
  const scale = (tick: number) => Math.round((tick * PPQ) / ppq)

  const tempos: Tempo[] = []
  const meters: Meter[] = []
  const keys: Key[] = []
  const parts: Part[] = []
  const lost = new Set<string>()
  let title: string | null = null

  for (const [index, events] of midi.tracks.entries()) {
    const channels = new Map<number, Part>()
    let trackName = ''
    let tick = 0
    const partOf = (channel: number) => {
      let part = channels.get(channel)
      if (!part) {
        part = { name: '', channel, program: null, volume: null, pan: null, notes: [], pedals: [], pedalFrom: null, open: new Map() }
        channels.set(channel, part)
      }
      return part
    }
    const close = (part: Part, pitch: number, end: number) => {
      const start = part.open.get(pitch)?.shift()
      if (!start) return
      const from = scale(start.tick)
      part.notes.push({ id: newId(), tick: from, duration: Math.max(1, scale(end) - from), pitch, velocity: start.velocity })
    }

    for (const event of events) {
      tick += event.deltaTime
      switch (event.type) {
        case 'trackName':
          trackName ||= decodeText(event.text).replaceAll('\0', '').trim()
          break
        case 'setTempo':
          tempos.push({ tick: scale(tick), bpm: clamp(60_000_000 / event.microsecondsPerBeat, MIN_BPM, MAX_BPM) })
          break
        case 'timeSignature':
          if (event.numerator > 0) meters.push({ tick: scale(tick), beats: event.numerator, unit: event.denominator })
          break
        case 'keySignature':
          keys.push({ tick: scale(tick), fifths: clamp(event.key, -7, 7), minor: event.scale === 1 })
          break
        case 'noteOn': {
          const { open } = partOf(event.channel)
          const waiting = open.get(event.noteNumber)
          const start = { tick, velocity: event.velocity }
          if (waiting) waiting.push(start)
          else open.set(event.noteNumber, [start])
          break
        }
        case 'noteOff':
          close(partOf(event.channel), event.noteNumber, tick)
          break
        case 'programChange': {
          const part = partOf(event.channel)
          if (part.program === null) part.program = event.programNumber
          else if (part.program !== event.programNumber) lost.add('곡 중간의 음색 변경')
          break
        }
        case 'controller': {
          const part = partOf(event.channel)
          if (event.controllerType === 7) {
            if (part.volume === null) part.volume = event.value / 127
            else if (part.volume !== event.value / 127) lost.add('곡 중간의 음량 변화')
          } else if (event.controllerType === 10) {
            part.pan ??= clamp((event.value - 64) / 63, -1, 1)
          } else if (event.controllerType === 64) {
            if (event.value >= 64) part.pedalFrom ??= scale(tick)
            else if (part.pedalFrom !== null) {
              if (scale(tick) > part.pedalFrom) part.pedals.push({ start: part.pedalFrom, end: scale(tick) })
              part.pedalFrom = null
            }
          } else if (event.controllerType === 1 || event.controllerType === 11) {
            lost.add(event.controllerType === 1 ? '모듈레이션' : '익스프레션')
          }
          break
        }
        case 'pitchBend':
          if (event.value !== 0) lost.add('피치 벤드')
          break
      }
    }

    for (const part of channels.values()) {
      for (const [pitch, starts] of part.open) while (starts.length) close(part, pitch, tick)
      if (part.pedalFrom !== null && scale(tick) > part.pedalFrom) part.pedals.push({ start: part.pedalFrom, end: scale(tick) })
      if (!part.notes.length) continue
      part.name = channels.size === 1 ? trackName : ''
      parts.push(part)
    }
    if (index === 0 && trackName && ![...channels.values()].some((part) => part.notes.length)) title = trackName
  }
  if (!parts.length) throw new Error('이 MIDI 파일에는 음표가 없습니다')

  const tracks = parts.map((part) => {
    const drums = part.channel === DRUM_CHANNEL
    const program = drums ? 0 : (part.program ?? 0)
    return createTrack({
      name: part.name || programName(program, drums), program, drums, volume: part.volume ?? 0.8, pan: part.pan ?? 0,
      notes: part.notes.sort(byTime), pedals: part.pedals,
    })
  })
  return {
    title,
    song: { tempos: cleanTempos(tempos), meters: cleanMeters(meters), keys: cleanKeys(keys), tracks, reference: null },
    warnings: [...lost],
  }
}

/** 드럼이 아닌 트랙이 15개를 넘으면 다음 포트의 채널을 쓴다. */
function assignChannels(tracks: Track[]): { port: number; channel: number }[] {
  let melodic = 0
  return tracks.map((track) => {
    if (track.drums) return { port: 0, channel: DRUM_CHANNEL }
    const place = { port: Math.floor(melodic / MELODIC_CHANNELS.length), channel: MELODIC_CHANNELS[melodic % MELODIC_CHANNELS.length] }
    melodic += 1
    return place
  })
}

type Timed = { tick: number; order: number; event: MidiEvent }

/** 절대 시각의 사건을 정렬해 간격으로 바꾼다. 같은 시각이면 끝나는 음이 먼저다. */
function toTrack(events: Timed[]): MidiEvent[] {
  let last = 0
  const track = events.sort((a, b) => a.tick - b.tick || a.order - b.order).map(({ tick, event }) => {
    const deltaTime = tick - last
    last = tick
    return { ...event, deltaTime }
  })
  return [...track, { deltaTime: 0, meta: true, type: 'endOfTrack' }]
}

export function writeMidiFile(song: Song, title: string): Uint8Array {
  const conductor: Timed[] = [{ tick: 0, order: 0, event: { deltaTime: 0, meta: true, type: 'trackName', text: encodeText(title) } }]
  for (const { tick, bpm } of song.tempos) {
    conductor.push({ tick, order: 1, event: { deltaTime: 0, meta: true, type: 'setTempo', microsecondsPerBeat: Math.round(60_000_000 / bpm) } })
  }
  for (const { tick, beats, unit } of song.meters) {
    conductor.push({
      tick, order: 1, event: { deltaTime: 0, meta: true, type: 'timeSignature', numerator: beats, denominator: unit, metronome: 24, thirtyseconds: 8 },
    })
  }
  for (const { tick, fifths, minor } of song.keys) {
    conductor.push({ tick, order: 1, event: { deltaTime: 0, meta: true, type: 'keySignature', key: fifths, scale: minor ? 1 : 0 } })
  }

  const places = assignChannels(song.tracks)
  const tracks = song.tracks.map((track, index) => {
    const { port, channel } = places[index]
    const events: Timed[] = [
      { tick: 0, order: 0, event: { deltaTime: 0, meta: true, type: 'trackName', text: encodeText(track.name) } },
    ]
    if (port) events.push({ tick: 0, order: 0, event: { deltaTime: 0, meta: true, type: 'portPrefix', port } })
    events.push({ tick: 0, order: 1, event: { deltaTime: 0, type: 'programChange', channel, programNumber: track.program } })
    const control = (tick: number, order: number, controllerType: number, value: number) =>
      events.push({ tick, order, event: { deltaTime: 0, type: 'controller', channel, controllerType, value: clamp(Math.round(value), 0, 127) } as MidiEvent })
    control(0, 1, 7, track.volume * 127)
    control(0, 1, 10, 64 + track.pan * 63)
    for (const { start, end } of track.pedals) {
      control(start, 4, 64, 127)
      control(end, 2, 64, 0)
    }
    for (const note of track.notes) {
      events.push({ tick: note.tick, order: 5, event: { deltaTime: 0, type: 'noteOn', channel, noteNumber: note.pitch, velocity: note.velocity } })
      events.push({ tick: note.tick + note.duration, order: 3, event: { deltaTime: 0, type: 'noteOff', channel, noteNumber: note.pitch, velocity: 64 } })
    }
    return toTrack(events)
  })
  return Uint8Array.from(writeMidi({
    header: { format: 1, numTracks: tracks.length + 1, ticksPerBeat: PPQ }, tracks: [toTrack(conductor), ...tracks],
  }))
}
