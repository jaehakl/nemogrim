// @vitest-environment jsdom
import { beforeAll, describe, expect, test } from 'vitest'
import { packMxl, writeMusicXml } from '@shared/musicxml/write'
import { readMusicXml } from '@shared/musicxml/read'
import { buildScore, keyAlter, spellPitch } from '@shared/notation'
import { createSong, createTrack, PPQ } from '@shared/song'
import { note, plain, sampleSong } from '../songs'

const encode = (text: string) => new TextEncoder().encode(text)
const read = (text: string) => readMusicXml(encode(text), new DOMParser())
const shapes = (notes: ReturnType<typeof note>[], meter = { beats: 4, unit: 4 }) =>
  buildScore(createSong({ meters: [{ tick: 0, ...meter }], tracks: [createTrack({ program: 40, notes })] })).parts[0].staves[0].bars.map((bar) =>
    bar.voices[0].map((piece) => `${piece.notes.length ? '' : 'r'}${piece.type}${'.'.repeat(piece.dots)}${piece.tuplet ? '*' : ''}${piece.notes.some((item) => !item.last) ? '~' : ''}`).join(' '))

describe('악보로 나누기', () => {
  test('마디를 넘는 음은 붙임줄로 잇는다', () => {
    expect(shapes([note(3, 3, 72)])).toEqual(['rhalf rquarter quarter~', 'half rhalf'])
  })
  test('박을 알아볼 수 있게 나눈다', () => {
    expect(shapes([note(0, 1.5, 72), note(1.5, 0.5, 74), note(2, 2, 76)])).toEqual(['quarter. eighth half'])
    expect(shapes([note(0, 0.5, 72), note(0.5, 1, 74), note(1.5, 0.5, 74), note(2, 2, 76)])).toEqual(['eighth quarter eighth half'])
    expect(shapes([note(0, 0.75, 72), note(0.75, 0.25, 74)])).toEqual(['eighth. 16th rquarter rhalf'])
  })
  test('셋잇단음표', () => {
    expect(shapes([note(0, 1 / 3, 72), note(1 / 3, 1 / 3, 74), note(2 / 3, 1 / 3, 74), note(1, 2 / 3, 70), note(5 / 3, 1 / 3, 71), note(2, 2, 72)]))
      .toEqual(['eighth* eighth* eighth* quarter* eighth* half'])
  })
  test('겹박자', () => {
    expect(shapes([note(0, 1.5, 72), note(1.5, 1, 74), note(2.5, 0.5, 74), note(3, 3, 76)], { beats: 6, unit: 8 })).toEqual(['quarter. quarter eighth', 'half.'])
  })
  test('조금 어긋난 연주는 곧은 눈금으로 적는다', () => {
    const loose = [[0.02, 0.45], [0.53, 0.44], [0.98, 0.5], [1.47, 0.5]].map(([start, length], index) => note(start, length, 70 + index))
    expect(shapes(loose)).toEqual(['eighth eighth eighth eighth rhalf'])
  })
  test('모든 마디는 박자표만큼 채워진다', () => {
    const { bars, parts } = buildScore(sampleSong())
    for (const part of parts) for (const staff of part.staves) for (const [index, bar] of staff.bars.entries()) {
      expect(bar.voices[0].reduce((sum, piece) => sum + piece.duration, 0)).toBe(bars[index].length)
      for (const voice of bar.voices) voice.reduce((end, piece) => {
        expect(piece.start).toBe(end)
        return end + piece.duration
      }, 0)
    }
  })
  test('음 이름은 조를 따른다', () => {
    const name = (pitch: number, fifths: number, minor = false) => {
      const { step, alter, octave } = spellPitch(pitch, { fifths, minor })
      return `${step}${{ '-1': 'b', 0: '', 1: '#', 2: '##' }[alter]}${octave}`
    }
    expect([60, 61, 63, 66, 68, 70].map((pitch) => name(pitch, 0))).toEqual(['C4', 'C#4', 'Eb4', 'F#4', 'G#4', 'Bb4'])
    expect([59, 66, 68].map((pitch) => name(pitch, -3, true))).toEqual(['B3', 'F#4', 'Ab4'])
    expect(name(60, 7)).toBe('B#3')
    expect(name(59, -7)).toBe('Cb4')
    for (let fifths = -7; fifths <= 7; fifths += 1) for (let pitch = 0; pitch < 128; pitch += 1) {
      const { step, alter, octave } = spellPitch(pitch, { fifths, minor: false })
      expect((octave + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[step] + alter).toBe(pitch)
    }
    expect(['F', 'C', 'B'].map((step) => keyAlter(step as 'F', 1))).toEqual([1, 0, 0])
    expect(['F', 'E', 'B'].map((step) => keyAlter(step as 'F', -2))).toEqual([0, -1, -1])
  })
})

describe('MusicXML', () => {
  test('저장했다 읽으면 같은 곡이다', () => {
    const song = sampleSong()
    for (const data of [encode(writeMusicXml(song, '교환 시험')), packMxl(writeMusicXml(song, '교환 시험'))]) {
      const { song: back, title, warnings } = readMusicXml(data, new DOMParser())
      expect(title).toBe('교환 시험')
      expect(warnings).toEqual([])
      expect(back.tempos).toEqual(song.tempos)
      expect(back.meters).toEqual(song.meters)
      expect(back.keys).toEqual(song.keys)
      expect(back.tracks.map(({ name, program, drums, volume, pan }) => ({ name, program, drums, volume, pan })))
        .toEqual(song.tracks.map(({ name, program, drums, volume, pan }) => ({ name, program, drums, volume, pan })))
      expect(back.tracks[0].pedals).toEqual(song.tracks[0].pedals)
      back.tracks.forEach((track, index) => expect(plain(track.notes)).toEqual(plain(song.tracks[index].notes)))
    }
  })

  const wrap = (body: string, list = '<score-part id="P1"><part-name>Clarinet</part-name></score-part>') =>
    `<?xml version="1.0"?><score-partwise><part-list>${list}</part-list><part id="P1">${body}</part></score-partwise>`
  const whole = (step: string, extra = '') => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration>${extra}</note>`
  const four = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'
  const pitches = (xml: string) => read(xml).song.tracks[0].notes.map((item) => item.pitch)

  test('도돌이표와 1·2번 괄호를 펼친다', () => {
    const ending = (number: number, repeat = '') =>
      `<barline location="left"><ending number="${number}" type="start"/></barline>%<barline location="right"><ending number="${number}" type="stop"/>${repeat}</barline>`
    const back = '<repeat direction="backward"/>'
    const { song, warnings } = read(wrap([
      `<measure>${four}${whole('C')}</measure>`, `<measure><barline location="left"><repeat direction="forward"/></barline>${whole('D')}</measure>`,
      `<measure>${ending(1, back).replace('%', whole('E'))}</measure>`, `<measure>${ending(2).replace('%', whole('F'))}</measure>`, `<measure>${whole('G')}</measure>`,
    ].join('')))
    expect(song.tracks[0].notes.map((item) => item.pitch)).toEqual([60, 62, 64, 62, 65, 67])
    expect(warnings).toEqual(['도돌이표(연주 순서대로 펼침)'])
  })

  test('세 번 되풀이와 D.S. al Coda', () => {
    expect(pitches(wrap(`<measure>${four}${whole('C')}<barline><repeat direction="backward" times="3"/></barline></measure><measure>${whole('D')}</measure>`))).toEqual([60, 60, 60, 62])
    expect(pitches(wrap([
      `<measure>${four}${whole('C')}</measure>`, `<measure><sound segno="s"/>${whole('D')}<sound tocoda="c"/></measure>`,
      `<measure>${whole('E')}<sound dalsegno="s"/></measure>`, `<measure><sound coda="c"/>${whole('F')}</measure>`,
    ].join('')))).toEqual([60, 62, 64, 62, 65])
  })

  test('이조 악기는 실음으로, 못갖춘마디는 짧은 마디로 읽는다', () => {
    const { song } = read(wrap(`<measure implicit="yes"><attributes><divisions>2</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration></note></measure><measure>${whole('E')}</measure>`))
    expect(song.keys).toEqual([{ tick: 0, fifths: 0, minor: false }])
    expect(plain(song.tracks[0].notes).map(({ tick, pitch }) => [tick / PPQ, pitch])).toEqual([[0, 72], [1, 62]])
    expect(song.meters).toEqual([{ tick: 0, beats: 1, unit: 4 }, { tick: PPQ, beats: 4, unit: 4 }])
    expect(song.tracks[0].program).toBe(71)
  })

  test('박자표보다 짧은 마디는 적힌 길이만큼만 간다', () => {
    const quarter = '<note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration></note>'
    const attributes = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'
    const { song } = read(`<score-partwise><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1"><measure>${attributes}${quarter.repeat(4)}</measure><measure>${quarter.repeat(2)}</measure><measure>${quarter}<backup><duration>99</duration></backup>${quarter.repeat(4)}</measure></part></score-partwise>`)
    expect([...new Set(song.tracks[0].notes.map((item) => item.tick / PPQ))]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })
  test('셈여림은 세기가 되고 빠지는 것은 알린다', () => {
    const { song, warnings } = read(wrap(`<measure>${four}<direction><direction-type><dynamics><pp/></dynamics></direction-type></direction>
      ${whole('C', '<notations><slur type="start"/></notations><lyric><text>아</text></lyric>')}</measure>`))
    expect(song.tracks[0].notes[0].velocity).toBe(33)
    expect(warnings).toEqual(['가사', '이음줄'])
  })

  test('드럼이 첫 트랙이어도 조를 지킨다', () => {
    const song = sampleSong()
    song.tracks.reverse()
    expect(read(writeMusicXml(song, '')).song.keys).toEqual(song.keys)
  })
  test('timewise 형식', () => {
    expect(pitches(`<score-timewise><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list>
      <measure number="1"><part id="P1">${four}${whole('C')}</part></measure><measure number="2"><part id="P1">${whole('D')}</part></measure></score-timewise>`)).toEqual([60, 62])
  })
  test('악보가 아니면 알려 준다', () => expect(() => read('<html/>')).toThrow('MusicXML 악보가 아닙니다'))
})

describe('Verovio', () => {
  type Toolkit = import('verovio/esm').VerovioToolkit
  let toolkit: Toolkit
  beforeAll(async () => {
    const { default: create } = await import('verovio/wasm')
    const { VerovioToolkit } = await import('verovio/esm')
    toolkit = new VerovioToolkit(await create())
  })
  test('만든 악보를 읽고 음표 id를 유지한다', () => {
    const song = sampleSong()
    toolkit.setOptions({ pageWidth: 2100, pageHeight: 2970 })
    expect(toolkit.loadData(writeMusicXml(song, '그리기'))).toBeTruthy()
    let svg = ''
    for (let page = 1; page <= toolkit.getPageCount(); page += 1) svg += toolkit.renderToSVG(page)
    for (const track of song.tracks) for (const item of track.notes) expect(svg).toContain(`"${item.id}"`)
  })
})
