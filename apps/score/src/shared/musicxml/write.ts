import { strToU8, zipSync } from 'fflate'
import { buildScore, keyAlter, keyAt, spellPitch, type Clef, type Piece } from '../notation'
import { at, barLength, PPQ, songEnd, type Bar, type Song, type Track } from '../song'

const escape = (text: string) => text
  // XML에 쓸 수 없는 제어 문자
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
const round = (value: number, digits = 2) => String(Number(value.toFixed(digits)))

const CLEFS: Record<Clef, string> = {
  treble: '<sign>G</sign><line>2</line>', bass: '<sign>F</sign><line>4</line>', alto: '<sign>C</sign><line>3</line>',
  percussion: '<sign>percussion</sign>',
}

/** 북보에 적는 자리와 머리 모양 */
const DRUMS: Record<number, [step: string, octave: number, cross?: boolean]> = {
  35: ['F', 4], 36: ['F', 4], 37: ['C', 5, true], 38: ['C', 5], 39: ['C', 5, true], 40: ['C', 5], 41: ['A', 4], 42: ['G', 5, true],
  43: ['A', 4], 44: ['D', 4, true], 45: ['B', 4], 46: ['G', 5, true], 47: ['D', 5], 48: ['D', 5], 49: ['A', 5, true], 50: ['E', 5],
  51: ['F', 5, true], 52: ['B', 5, true], 53: ['F', 5, true], 54: ['E', 5, true], 55: ['B', 5, true], 56: ['E', 5, true], 57: ['A', 5, true],
  59: ['F', 5, true],
}

/** end는 악보를 끝낼 자리. 파트보도 총보와 같은 마디에서 끝나게 한다. */
export function writeMusicXml(song: Song, title: string, end = songEnd(song)): string {
  const { bars, parts } = buildScore(song, end)
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `<work><work-title>${escape(title)}</work-title></work>`,
    '<identification><encoding><software>Nemogrim Score</software></encoding></identification>',
    '<part-list>',
  ]
  let channel = 0
  const drumKeys = parts.map(({ track }) => (track.drums ? [...new Set(track.notes.map((note) => note.pitch))].sort((a, b) => a - b) : []))
  for (const [index, { track }] of parts.entries()) {
    const id = `P${index + 1}`
    out.push(`<score-part id="${id}"><part-name>${escape(track.name)}</part-name>`)
    const sound = `<volume>${round(track.volume * 100)}</volume><pan>${round(track.pan * 90)}</pan>`
    if (track.drums) {
      const keys = drumKeys[index].length ? drumKeys[index] : [36]
      for (const key of keys) out.push(`<score-instrument id="${id}-I${key}"><instrument-name>${key}</instrument-name></score-instrument>`)
      for (const key of keys) {
        out.push(`<midi-instrument id="${id}-I${key}"><midi-channel>10</midi-channel><midi-unpitched>${key + 1}</midi-unpitched>${sound}</midi-instrument>`)
      }
    } else {
      const number = (channel % 15) + 1
      channel += 1
      out.push(`<score-instrument id="${id}-I1"><instrument-name>${escape(track.name)}</instrument-name></score-instrument>`)
      out.push(`<midi-instrument id="${id}-I1"><midi-channel>${number >= 10 ? number + 1 : number}</midi-channel><midi-program>${track.program + 1}</midi-program>${sound}</midi-instrument>`)
    }
    out.push('</score-part>')
  }
  out.push('</part-list>')

  for (const [index, { track, staves }] of parts.entries()) {
    out.push(`<part id="P${index + 1}">`)
    let marked = -Infinity
    for (const [number, bar] of bars.entries()) {
      const previous = bars[number - 1]
      const whole = bar.length === barLength(bar.meter)
      out.push(`<measure number="${number + 1}"${whole ? '' : ' implicit="yes"'}>`)
      const key = keyAt(song, bar.tick)
      const attributes: string[] = []
      if (!previous) attributes.push(`<divisions>${PPQ}</divisions>`)
      if (!previous || keyAt(song, previous.tick) !== key) {
        attributes.push(track.drums ? '<key><fifths>0</fifths></key>' : `<key><fifths>${key.fifths}</fifths><mode>${key.minor ? 'minor' : 'major'}</mode></key>`)
      }
      if (!previous || previous.meter.beats !== bar.meter.beats || previous.meter.unit !== bar.meter.unit) {
        attributes.push(`<time><beats>${bar.meter.beats}</beats><beat-type>${bar.meter.unit}</beat-type></time>`)
      }
      if (!previous) {
        if (staves.length > 1) attributes.push(`<staves>${staves.length}</staves>`)
        staves.forEach(({ clef }, staff) => attributes.push(`<clef${staves.length > 1 ? ` number="${staff + 1}"` : ''}>${CLEFS[clef]}</clef>`))
      }
      if (attributes.length) out.push(`<attributes>${attributes.join('')}</attributes>`)

      if (index === 0) {
        for (const { tick, bpm } of song.tempos) {
          if (tick < bar.tick || tick >= bar.tick + bar.length) continue
          const offset = tick - bar.tick
          // 연주를 따라 조금씩 바뀌는 템포는 재생 정보로만 넣는다.
          if (Math.abs(bpm / marked - 1) > 0.08) {
            marked = bpm
            out.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type>`,
              offset ? `<offset>${offset}</offset>` : '', `<sound tempo="${round(bpm, 3)}"/></direction>`)
          } else {
            out.push(`<sound tempo="${round(bpm, 3)}">${offset ? `<offset>${offset}</offset>` : ''}</sound>`)
          }
        }
      }
      for (const { start, end } of track.pedals) {
        for (const [type, tick] of [['start', start], ['stop', end]] as const) {
          if (tick < bar.tick || tick >= bar.tick + bar.length) continue
          out.push(`<direction placement="below"><direction-type><pedal type="${type}"/></direction-type>${tick - bar.tick ? `<offset>${tick - bar.tick}</offset>` : ''}`,
            staves.length > 1 ? `<staff>${staves.length}</staff></direction>` : '</direction>')
        }
      }

      let voice = 0
      for (const [staff, { bars: lines }] of staves.entries()) {
        const accidentals = new Accidentals(key.fifths)
        const { voices } = lines[number]
        // 임시표는 시간 순서로 정해지므로 먼저 모든 성부를 훑는다.
        const marks = accidentals.resolve(voices, song, bar, track)
        for (const [line, pieces] of voices.entries()) {
          if (voice > 0) out.push(`<backup><duration>${bar.length}</duration></backup>`)
          voice += 1
          const place = `<voice>${staff * 4 + line + 1}</voice>`
          const where = staves.length > 1 ? `<staff>${staff + 1}</staff>` : ''
          if (line === 0 && pieces.every((piece) => !piece.notes.length)) {
            out.push(`<note><rest measure="yes"/><duration>${bar.length}</duration>${place}${where}</note>`)
            continue
          }
          let filled = 0
          for (const piece of pieces) {
            filled += piece.duration
            if (!piece.notes.length && line > 0) out.push(`<forward><duration>${piece.duration}</duration>${place}${where}</forward>`)
            else writePiece(out, piece, { track, part: index + 1, place, where, stem: voices.length > 1 ? (line % 2 ? 'down' : 'up') : null, marks, key: keyAt(song, bar.tick) })
          }
          if (filled < bar.length) out.push(`<forward><duration>${bar.length - filled}</duration></forward>`)
        }
      }
      if (number === bars.length - 1) out.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>')
      out.push('</measure>')
    }
    out.push('</part>')
  }
  out.push('</score-partwise>')
  return out.join('\n')
}

const ACCIDENTALS: Record<string, string> = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' }

/** 마디 안에서 이미 나온 임시표를 기억해 필요할 때만 적는다. */
class Accidentals {
  private readonly current = new Map<string, number>()
  constructor(private readonly fifths: number) {}

  resolve(voices: Piece[][], song: Song, bar: Bar, track: Track): Map<string, string> {
    const marks = new Map<string, string>()
    if (track.drums) return marks
    for (const piece of voices.flat().sort((a, b) => a.start - b.start)) {
      for (const { note, first, segment } of piece.notes) {
        const { step, alter, octave } = spellPitch(note.pitch, at(song.keys, bar.tick))
        const place = `${step}${octave}`
        const shown = this.current.get(place) ?? keyAlter(step, this.fifths)
        // 붙임줄로 이어진 음에는 다시 적지 않는다.
        if (first && shown !== alter) {
          marks.set(`${note.id}.${segment}`, ACCIDENTALS[alter])
          this.current.set(place, alter)
        }
      }
    }
    return marks
  }
}

interface PieceContext {
  track: Track
  part: number
  place: string
  where: string
  stem: 'up' | 'down' | null
  marks: Map<string, string>
  key: Song['keys'][number]
}

function writePiece(out: string[], piece: Piece, { track, part, place, where, stem, marks, key }: PieceContext): void {
  const shape = `<type>${piece.type}</type>${'<dot/>'.repeat(piece.dots)}`
  const modification = piece.tuplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : ''
  const tuplets = piece.tuplet
    ? `${piece.tuplet.start ? '<tuplet type="start" bracket="yes"/>' : ''}${piece.tuplet.stop ? '<tuplet type="stop"/>' : ''}`
    : ''
  if (!piece.notes.length) {
    out.push(`<note><rest/><duration>${piece.duration}</duration>${place}${shape}${modification}${where}${tuplets && `<notations>${tuplets}</notations>`}</note>`)
    return
  }
  for (const [index, { note, first, last, segment }] of piece.notes.entries()) {
    const id = segment ? `${note.id}.${segment}` : note.id
    out.push(`<note id="${id}" dynamics="${round(note.velocity / 0.9)}">${index ? '<chord/>' : ''}`)
    let instrument = ''
    let head = ''
    let mark = ''
    if (track.drums) {
      const [step, octave, cross] = DRUMS[note.pitch] ?? ['C', 5]
      out.push(`<unpitched><display-step>${step}</display-step><display-octave>${octave}</display-octave></unpitched>`)
      instrument = `<instrument id="P${part}-I${note.pitch}"/>`
      if (cross) head = '<notehead>x</notehead>'
    } else {
      const { step, alter, octave } = spellPitch(note.pitch, key)
      out.push(`<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`)
      const accidental = marks.get(`${note.id}.${segment}`)
      if (accidental) mark = `<accidental>${accidental}</accidental>`
    }
    const ties = `${first ? '' : '<tie type="stop"/>'}${last ? '' : '<tie type="start"/>'}`
    const tied = `${first ? '' : '<tied type="stop"/>'}${last ? '' : '<tied type="start"/>'}`
    const beams = index ? '' : piece.beams.map((beam, level) => `<beam number="${level + 1}">${beam}</beam>`).join('')
    const notations = `${tied}${index ? '' : tuplets}`
    out.push(
      `<duration>${piece.duration}</duration>${ties}${instrument}${place}${shape}${mark}${modification}`,
      stem ? `<stem>${stem}</stem>` : '', head, where, beams, notations ? `<notations>${notations}</notations>` : '', '</note>',
    )
  }
}

const CONTAINER = '<?xml version="1.0" encoding="UTF-8"?>\n<container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>'

/** 압축된 .mxl */
export const packMxl = (xml: string): Uint8Array => zipSync({
  mimetype: [strToU8('application/vnd.recordare.musicxml'), { level: 0 }],
  'META-INF/container.xml': strToU8(CONTAINER), 'score.musicxml': strToU8(xml),
})
