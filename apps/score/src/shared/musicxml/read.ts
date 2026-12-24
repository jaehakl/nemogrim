import { strFromU8, unzipSync } from 'fflate'
import { programName } from '../gm'
import type { Imported } from '../midi'
import {
  byTime, clamp, cleanKeys, cleanMeters, cleanTempos, createTrack, MAX_BPM, MIN_BPM, newId, PPQ, type Key, type Meter, type Note, type Pedal, type Tempo,
} from '../song'

type Parser = { parseFromString(text: string, type: 'application/xml'): Document }

const child = (element: Element, name: string) => [...element.children].find((item) => item.tagName === name)
const children = (element: Element, name: string) => [...element.children].filter((item) => item.tagName === name)
const text = (element: Element | undefined, name: string) => (element && child(element, name))?.textContent?.trim() ?? null
const number = (value: string | null | undefined, fallback: number) => {
  const parsed = value === null || value === undefined || value === '' ? NaN : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const LOST: Record<string, string> = {
  lyric: '가사', harmony: '코드 기호', slur: '이음줄', articulations: '아티큘레이션', ornaments: '꾸밈 기호', technical: '연주법 기호',
  arpeggiate: '아르페지오', glissando: '글리산도', slide: '글리산도', fermata: '늘임표', wedge: '점점 세게·여리게', grace: '꾸밈음', words: '글자 지시',
}

const DYNAMICS: Record<string, number> = {
  pppp: 10, ppp: 16, pp: 33, p: 49, mp: 64, mf: 80, f: 96, ff: 112, fff: 126, ffff: 127, sf: 112, sfz: 112, fz: 112, fp: 96, rf: 104, rfz: 104,
}
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const BEATS: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125 }

/** 압축을 풀고 글자 인코딩을 맞춘다. */
function decode(data: Uint8Array, parser: Parser): string {
  if (data[0] === 0x50 && data[1] === 0x4b) {
    const files = unzipSync(data)
    const container = files['META-INF/container.xml']
    const listed = container && parser.parseFromString(strFromU8(container), 'application/xml').querySelector('rootfile')?.getAttribute('full-path')
    const name = listed ?? Object.keys(files).find((file) => /\.(musicxml|xml)$/i.test(file) && !file.startsWith('META-INF'))
    if (!name || !files[name]) throw new Error('압축 파일 안에 악보가 없습니다')
    return decode(files[name], parser)
  }
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  const head = strFromU8(data.subarray(0, 200), true)
  const encoding = /encoding=["']([\w-]+)["']/.exec(head)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(encoding).decode(data)
  } catch {
    return new TextDecoder().decode(data)
  }
}

interface PartInfo {
  id: string
  name: string
  program: number
  drums: boolean
  volume: number
  pan: number
  /** 드럼의 악기 id → 음 번호 */
  keys: Map<string, number>
}

function readPartList(root: Element): Map<string, PartInfo> {
  const parts = new Map<string, PartInfo>()
  for (const item of root.querySelectorAll('part-list > score-part')) {
    const midi = children(item, 'midi-instrument')
    const keys = new Map<string, number>()
    for (const instrument of midi) {
      const key = text(instrument, 'midi-unpitched')
      if (key) keys.set(instrument.getAttribute('id') ?? '', number(key, 37) - 1)
    }
    const drums = keys.size > 0 || text(midi[0], 'midi-channel') === '10'
    const program = drums ? 0 : clamp(number(text(midi[0], 'midi-program'), 1) - 1, 0, 127)
    const name = text(item, 'part-name') || text(child(item, 'score-instrument'), 'instrument-name') || programName(program, drums)
    parts.set(item.getAttribute('id') ?? '', {
      id: item.getAttribute('id') ?? '', name, drums, keys,
      program: !drums && !text(midi[0], 'midi-program') ? guessProgram(name) : program,
      volume: clamp(number(text(midi[0], 'volume'), 80) / 100, 0, 1), pan: clamp(number(text(midi[0], 'pan'), 0) / 90, -1, 1),
    })
  }
  return parts
}

/** 음색 번호가 없는 파일은 파트 이름으로 짐작한다. */
function guessProgram(name: string): number {
  const rules: [RegExp, number][] = [
    [/piccolo|피콜로/i, 72], [/flute|flöte|플루트|플룻/i, 73], [/english horn|잉글리시/i, 69], [/oboe|오보에/i, 68], [/clarinet|클라리넷/i, 71],
    [/bassoon|fagott|바순/i, 70], [/horn|호른/i, 60], [/trumpet|트럼펫/i, 56], [/trombone|트롬본/i, 57], [/tuba|튜바/i, 58],
    [/viola|비올라/i, 41], [/violin|바이올린/i, 40], [/contrabass|double bass|콘트라베이스/i, 43], [/cello|첼로/i, 42], [/harp(?!s)|하프/i, 46],
    [/timpani|팀파니/i, 47], [/organ|오르간/i, 19], [/guitar|기타/i, 24], [/bass|베이스/i, 33], [/sax|색소폰/i, 65],
    [/voice|soprano|alto|tenor|choir|vocal|합창|소프라노|알토|테너/i, 52], [/string|현악/i, 48],
  ]
  return rules.find(([pattern]) => pattern.test(name))?.[1] ?? 0
}

/** 파트마다 마디 목록. 마디가 바깥에 있는 timewise 형식도 같은 모양으로 바꾼다. */
function readParts(root: Element): { id: string; measures: Element[] }[] {
  if (root.tagName === 'score-partwise') return children(root, 'part').map((part) => ({ id: part.getAttribute('id') ?? '', measures: children(part, 'measure') }))
  const parts = new Map<string, Element[]>()
  for (const measure of children(root, 'measure')) {
    for (const part of children(measure, 'part')) {
      if (measure.hasAttribute('implicit')) part.setAttribute('implicit', measure.getAttribute('implicit')!)
      const id = part.getAttribute('id') ?? ''
      parts.set(id, [...(parts.get(id) ?? []), part])
    }
  }
  return [...parts].map(([id, measures]) => ({ id, measures }))
}

/** 도돌이표, 1·2번 괄호, D.C./D.S.를 따라 실제로 연주하는 마디 순서 */
function playOrder(measures: Element[]): number[] {
  const count = measures.length
  const info = measures.map((measure) => {
    const barlines = children(measure, 'barline')
    const repeat = (direction: string) => barlines.flatMap((bar) => children(bar, 'repeat')).find((item) => item.getAttribute('direction') === direction)
    const endings = barlines.flatMap((bar) => children(bar, 'ending'))
    const sounds = [...measure.querySelectorAll('sound')]
    const has = (name: string) => sounds.some((sound) => sound.hasAttribute(name))
    return {
      forward: Boolean(repeat('forward')), backward: repeat('backward') ? Math.max(2, number(repeat('backward')!.getAttribute('times'), 2)) : 0,
      ending: endings.find((item) => item.getAttribute('type') === 'start')?.getAttribute('number') ?? null,
      endingStops: endings.some((item) => item.getAttribute('type') !== 'start'),
      segno: has('segno'), coda: has('coda'), dacapo: has('dacapo'), dalsegno: has('dalsegno'), tocoda: has('tocoda'), fine: has('fine'),
    }
  })
  // 괄호가 덮는 마디마다 연주할 회차
  const passes: (number[] | null)[] = []
  let current: number[] | null = null
  for (const item of info) {
    if (item.ending !== null) current = item.ending.split(/[\s,]+/).map(Number).filter(Boolean)
    passes.push(current)
    if (item.endingStops) current = null
  }

  const order: number[] = []
  let index = 0
  let from = 0
  let pass = 1
  let jumped = false
  while (index < count && order.length < count * 20) {
    const item = info[index]
    if (item.forward && index !== from) {
      from = index
      pass = 1
    }
    const allowed = passes[index]
    // 되풀이를 건너뛰는 D.C. 뒤에는 마지막 괄호로 간다.
    if (allowed?.length && !allowed.includes(pass) && !(jumped && Math.max(...allowed) >= pass)) {
      index += 1
      continue
    }
    order.push(index)
    if (jumped && item.fine) break
    if (jumped && item.tocoda) {
      const coda = info.findIndex((other, at) => at > index && other.coda)
      if (coda !== -1) {
        index = coda
        continue
      }
    }
    if (item.backward && !jumped && pass < item.backward) {
      pass += 1
      index = from
      continue
    }
    if (item.backward) {
      from = index + 1
      // 뒤의 괄호(2번)가 남아 있으면 회차를 이어 간다.
      if (!passes[index + 1]) pass = 1
    }
    if (!jumped && (item.dacapo || item.dalsegno)) {
      jumped = true
      index = item.dacapo ? 0 : Math.max(0, info.findIndex((other) => other.segno))
      from = index
      pass = Math.max(1, ...passes.flatMap((list) => list ?? []))
      continue
    }
    index += 1
  }
  return order
}

/** 32분음표. 마디 길이를 나타낼 수 있는 가장 작은 단위 */
const SHORTEST = PPQ / 8

/** 못갖춘마디처럼 박자표보다 짧거나 긴 마디를 나타내는 박자 */
function meterFor(length: number, nominal: Omit<Meter, 'tick'>): Omit<Meter, 'tick'> {
  for (const unit of [nominal.unit, 4, 8, 16, 32]) {
    const beats = length / ((PPQ * 4) / unit)
    if (Number.isInteger(beats) && beats > 0) return beats === nominal.beats && unit === nominal.unit ? nominal : { beats, unit }
  }
  return nominal
}

export function readMusicXml(data: Uint8Array, parser: Parser): Imported {
  const document = parser.parseFromString(decode(data, parser), 'application/xml')
  const root = document.documentElement
  if (document.querySelector('parsererror') || !['score-partwise', 'score-timewise'].includes(root?.tagName)) throw new Error('MusicXML 악보가 아닙니다')
  const infos = readPartList(root)
  const parts = readParts(root).filter((part) => part.measures.length)
  if (!parts.length) throw new Error('악보에 파트가 없습니다')
  const lost = new Set<string>()
  const tempos: Tempo[] = []
  const meters: Meter[] = []
  const keys: Key[] = []
  const order = playOrder(parts[0].measures)
  if (order.length > parts[0].measures.length) lost.add('도돌이표(연주 순서대로 펼침)')

  // 1단계: 마디 길이. 모든 파트에서 가장 긴 내용에 맞춘다.
  const nominal: Omit<Meter, 'tick'>[] = []
  const content = Array<number>(parts[0].measures.length).fill(0)
  for (const [index, part] of parts.entries()) {
    let divisions = 1
    let meter = { beats: 4, unit: 4 }
    for (const [at, measure] of part.measures.entries()) {
      let cursor = 0
      for (const item of measure.children) {
        const duration = (number(text(item, 'duration'), 0) * PPQ) / divisions
        if (item.tagName === 'attributes') {
          divisions = number(text(item, 'divisions'), divisions)
          const time = child(item, 'time')
          const unit = number(text(time, 'beat-type'), 0)
          const beats = (text(time, 'beats') ?? '').split('+').reduce((sum, value) => sum + number(value, 0), 0)
          if (time && unit && beats) meter = { beats, unit }
        } else if (item.tagName === 'note' && !child(item, 'chord') && !child(item, 'grace')) cursor += duration
        else if (item.tagName === 'forward') cursor += duration
        else if (item.tagName === 'backup') cursor = Math.max(0, cursor - duration)
        content[at] = Math.max(content[at] ?? 0, Math.round(cursor))
      }
      if (index === 0) nominal[at] = meter
    }
  }
  const lengths = nominal.map((meter, at) => {
    const full = (PPQ * 4 * meter.beats) / meter.unit
    // 박자표보다 짧은 마디는 적힌 길이대로 둔다. 반올림으로 생긴 작은 차이는 무시한다.
    // 마지막 마디는 뒤따르는 음표가 없으므로 박자표대로 채운다.
    if (at === nominal.length - 1 && at > 0 && content[at] < full) return full
    const actual = Math.ceil(content[at] / SHORTEST - 0.1) * SHORTEST
    return content[at] && Math.abs(content[at] - full) >= SHORTEST / 2 ? actual : full
  })
  const starts: number[] = []
  let end = 0
  for (const at of order) {
    starts.push(end)
    meters.push({ tick: end, ...meterFor(lengths[at], nominal[at]) })
    end += lengths[at]
  }

  // 2단계: 음표. 연주 순서대로 읽는다.
  // 타악기 보표에는 조표가 없으므로 음이 있는 첫 파트에서 조를 읽는다.
  const keyPart = Math.max(0, parts.findIndex((part) => !infos.get(part.id)?.drums))
  const tracks = parts.map((part, partIndex) => {
    const info = infos.get(part.id) ?? { id: part.id, name: '파트', program: 0, drums: false, volume: 0.8, pan: 0, keys: new Map<string, number>() }
    const notes: Note[] = []
    const pedals: Pedal[] = []
    const attributes = readAttributes(part.measures)
    let velocity = 80
    let pedal: number | null = null
    const open = new Map<string, Note>()
    for (const [step, at] of order.entries()) {
      const measure = part.measures[at]
      if (!measure) continue
      const start = starts[step]
      let { divisions, transpose } = attributes[at]
      let cursor = 0
      let chordStart = 0
      const ticks = (value: number) => (value * PPQ) / divisions
      const tempo = (sound: Element | undefined, where: number) => {
        const bpm = number(sound?.getAttribute('tempo'), 0)
        if (bpm) tempos.push({ tick: Math.round(where), bpm: clamp(bpm, MIN_BPM, MAX_BPM) })
        return bpm > 0
      }
      for (const item of measure.children) {
        const duration = ticks(number(text(item, 'duration'), 0))
        switch (item.tagName) {
          case 'attributes': {
            divisions = number(text(item, 'divisions'), divisions)
            transpose = readTranspose(item) ?? transpose
            const key = child(item, 'key')
            if (partIndex === keyPart && key && text(key, 'fifths') !== null) {
              // 이조 악기의 조표를 실음으로 되돌린다.
              const shift = ((((transpose * 7) % 12) + 18) % 12) - 6
              let fifths = number(text(key, 'fifths'), 0) + shift
              if (fifths > 7) fifths -= 12
              if (fifths < -7) fifths += 12
              keys.push({ tick: Math.round(start + cursor), fifths, minor: text(key, 'mode') === 'minor' })
            }
            break
          }
          case 'backup':
            cursor = Math.max(0, cursor - duration)
            break
          case 'forward':
            cursor += duration
            break
          case 'sound':
            tempo(item, start + cursor + ticks(number(text(item, 'offset'), 0)))
            break
          case 'harmony':
            lost.add(LOST.harmony)
            break
          case 'direction': {
            const where = start + cursor + ticks(number(text(item, 'offset'), 0))
            const sound = child(item, 'sound')
            const known = tempo(sound, where)
            const loud = number(sound?.getAttribute('dynamics'), 0)
            if (loud) velocity = clamp(Math.round(loud * 0.9), 1, 127)
            for (const type of children(item, 'direction-type').flatMap((element) => [...element.children])) {
              if (type.tagName === 'metronome' && !known) {
                const beat = BEATS[text(type, 'beat-unit') ?? ''] ?? 1
                const bpm = number(/[\d.]+/.exec(text(type, 'per-minute') ?? '')?.[0], 0) * beat * (child(type, 'beat-unit-dot') ? 1.5 : 1)
                if (bpm) tempos.push({ tick: Math.round(where), bpm: clamp(bpm, MIN_BPM, MAX_BPM) })
              } else if (type.tagName === 'dynamics' && !loud) {
                velocity = DYNAMICS[type.firstElementChild?.tagName ?? ''] ?? velocity
              } else if (type.tagName === 'pedal') {
                const action = type.getAttribute('type')
                if (pedal !== null && action !== 'start' && action !== 'continue') {
                  if (where > pedal) pedals.push({ start: Math.round(pedal), end: Math.round(where) })
                  pedal = null
                }
                if (action === 'start' || action === 'change') pedal = where
              } else if (LOST[type.tagName] && !sound?.hasAttributes()) {
                lost.add(LOST[type.tagName])
              }
            }
            break
          }
          case 'note': {
            if (child(item, 'lyric')) lost.add(LOST.lyric)
            for (const mark of children(item, 'notations').flatMap((element) => [...element.children])) if (LOST[mark.tagName]) lost.add(LOST[mark.tagName])
            if (child(item, 'grace')) {
              lost.add(LOST.grace)
              break
            }
            const chord = Boolean(child(item, 'chord'))
            const where = chord ? chordStart : cursor
            if (!chord) {
              chordStart = cursor
              cursor += duration
            }
            const pitch = readPitch(item, info, transpose)
            if (pitch === null || child(item, 'cue')) break
            const from = Math.round(start + where)
            const length = Math.max(1, Math.round(start + where + duration) - from)
            const ties = children(item, 'tie').map((tie) => tie.getAttribute('type'))
            // 같은 음이 두 성부에 있을 수 있어 성부까지 본다.
            const key = `${pitch}|${text(item, 'voice') ?? ''}`
            const held = ties.includes('stop') ? (open.get(key) ?? [...open].find(([name, note]) => name.startsWith(`${pitch}|`) && note.tick + note.duration === from)?.[1]) : undefined
            for (const [name, note] of open) if (note === held || name === key) open.delete(name)
            let note = held
            if (note && Math.abs(note.tick + note.duration - from) <= 1) {
              note.duration = from + length - note.tick
            } else {
              const loud = number(item.getAttribute('dynamics'), 0)
              note = { id: newId(), tick: from, duration: length, pitch, velocity: loud ? clamp(Math.round(loud * 0.9), 1, 127) : velocity }
              notes.push(note)
            }
            if (ties.includes('start')) open.set(key, note)
            break
          }
        }
      }
    }
    if (pedal !== null && end > pedal) pedals.push({ start: Math.round(pedal), end })
    return createTrack({
      name: info.name, program: info.program, drums: info.drums, volume: info.volume, pan: info.pan, notes: notes.sort(byTime), pedals,
    })
  })
  if (!tracks.some((track) => track.notes.length)) throw new Error('악보에 음표가 없습니다')
  return {
    title: root.querySelector('work > work-title')?.textContent?.trim() || root.querySelector('movement-title')?.textContent?.trim() || null,
    song: { tempos: cleanTempos(tempos), meters: cleanMeters(meters), keys: cleanKeys(keys), tracks, reference: null },
    warnings: [...lost],
  }
}

function readTranspose(attributes: Element): number | null {
  const transpose = child(attributes, 'transpose')
  return transpose ? number(text(transpose, 'chromatic'), 0) + number(text(transpose, 'octave-change'), 0) * 12 : null
}

/** 되돌아가 연주할 때도 맞는 값을 쓰도록 마디마다 시작할 때의 값을 적어 둔다. */
function readAttributes(measures: Element[]): { divisions: number; transpose: number }[] {
  let current = { divisions: 1, transpose: 0 }
  return measures.map((measure) => {
    const before = current
    for (const item of children(measure, 'attributes')) {
      current = { divisions: number(text(item, 'divisions'), current.divisions), transpose: readTranspose(item) ?? current.transpose }
    }
    return before
  })
}

function readPitch(note: Element, info: PartInfo, transpose: number): number | null {
  const pitch = child(note, 'pitch')
  if (pitch) {
    const value = (number(text(pitch, 'octave'), 4) + 1) * 12 + (STEPS[text(pitch, 'step') ?? 'C'] ?? 0) + Math.round(number(text(pitch, 'alter'), 0)) + transpose
    return clamp(value, 0, 127)
  }
  const unpitched = child(note, 'unpitched')
  if (!unpitched) return null
  const key = info.keys.get(child(note, 'instrument')?.getAttribute('id') ?? '')
  if (key !== undefined) return clamp(key, 0, 127)
  if (info.keys.size === 1) return [...info.keys.values()][0]
  return 38
}
