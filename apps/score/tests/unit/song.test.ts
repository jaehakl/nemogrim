import { describe, expect, test } from 'vitest'
import { detectKey } from '@shared/key'
import { readMidi, writeMidiFile } from '@shared/midi'
import { quantize } from '@shared/quantize'
import { barAt, barsUntil, cleanTempos, createSong, createTrack, dropLeadingBars, parsePitch, pitchName, PPQ, songEnd, TempoMap, type Note } from '@shared/song'

const note = (tick: number, duration: number, pitch: number, velocity = 90): Note => ({ id: `n${tick}-${pitch}`, tick, duration, pitch, velocity })
const plain = (notes: Note[]) => notes.map(({ id: _id, ...rest }) => rest)

describe('시간', () => {
  test('템포가 바뀌어도 틱과 초가 서로 맞는다', () => {
    const map = new TempoMap([{ tick: 0, bpm: 120 }, { tick: PPQ * 4, bpm: 60 }, { tick: PPQ * 6, bpm: 240 }])
    expect(map.seconds(PPQ * 4)).toBeCloseTo(2)
    expect(map.seconds(PPQ * 6)).toBeCloseTo(4)
    expect(map.seconds(PPQ * 10)).toBeCloseTo(5)
    for (const tick of [0, 100, 1920, 2500, 2880, 9999]) expect(map.ticks(map.seconds(tick))).toBeCloseTo(tick, 6)
  })

  test('마디는 박자 변화에서 새로 시작한다', () => {
    const meters = [{ tick: 0, beats: 4, unit: 4 }, { tick: PPQ * 6, beats: 6, unit: 8 }]
    const bars = barsUntil(meters, PPQ * 12)
    expect(bars.map((bar) => [bar.tick / PPQ, bar.length / PPQ])).toEqual([[0, 4], [4, 2], [6, 3], [9, 3]])
    for (const bar of bars) {
      expect(barAt(meters, bar.tick)).toEqual(bar)
      expect(barAt(meters, bar.tick + bar.length - 1).index).toBe(bar.index)
    }
    expect(barsUntil(meters, PPQ * 5)).toHaveLength(2)
  })

  test('0틱에 값이 없으면 기본 템포를 넣고 중복은 합친다', () => {
    expect(cleanTempos([{ tick: 960, bpm: 90 }, { tick: 960, bpm: 100 }, { tick: 1920, bpm: 100 }]))
      .toEqual([{ tick: 0, bpm: 120 }, { tick: 960, bpm: 100 }])
    expect(cleanTempos([{ tick: 0, bpm: 88 }])).toEqual([{ tick: 0, bpm: 88 }])
  })

  test('음 이름', () => {
    expect(pitchName(60)).toBe('C4')
    expect(parsePitch('A4')).toBe(69)
    expect(parsePitch('Bb3')).toBe(58)
    expect(parsePitch('c#-1')).toBe(1)
    expect(parsePitch('H2')).toBeNull()
    expect(parsePitch('200')).toBeNull()
  })
})

describe('MIDI', () => {
  const song = createSong({
    tempos: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 80 }],
    meters: [{ tick: 0, beats: 3, unit: 4 }, { tick: 1440, beats: 6, unit: 8 }],
    keys: [{ tick: 0, fifths: -3, minor: true }],
    tracks: [
      createTrack({ name: '피아노 오른손', program: 0, volume: 100 / 127, pan: -1, notes: [note(0, 480, 60), note(0, 480, 64), note(480, 480, 60, 30)], pedals: [{ start: 0, end: 900 }] }),
      createTrack({ name: '드럼', drums: true, notes: [note(0, 60, 36, 127)] }),
    ],
  })

  test('저장했다 읽으면 같다', () => {
    const { song: back, title, warnings } = readMidi(writeMidiFile(song, '첫 곡'))
    expect(title).toBe('첫 곡')
    expect(warnings).toEqual([])
    expect(back.tempos).toEqual(song.tempos)
    expect(back.meters).toEqual(song.meters)
    expect(back.keys).toEqual(song.keys)
    expect(back.tracks.map((track) => track.name)).toEqual(['피아노 오른손', '드럼'])
    expect(back.tracks[1].drums).toBe(true)
    expect(back.tracks[0].volume).toBeCloseTo(100 / 127)
    expect(back.tracks[0].pan).toBeCloseTo(-1)
    expect(back.tracks[0].pedals).toEqual([{ start: 0, end: 900 }])
    back.tracks.forEach((track, index) => expect(plain(track.notes)).toEqual(plain(song.tracks[index].notes)))
  })

  test('트랙이 많아도 드럼 채널과 섞이지 않는다', () => {
    const many = createSong({
      tracks: Array.from({ length: 34 }, (_, index) => createTrack({ name: `t${index}`, program: index, notes: [note(index, 10, 60)] })),
    })
    const back = readMidi(writeMidiFile(many, 'x')).song
    expect(back.tracks.map((track) => track.program)).toEqual(many.tracks.map((track) => track.program))
    expect(back.tracks.some((track) => track.drums)).toBe(false)
  })

  test('MIDI가 아닌 파일은 알아볼 수 있는 오류를 낸다', () => {
    expect(() => readMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow('MIDI 파일을 읽을 수 없습니다')
  })
})

describe('정리', () => {
  test('고른 음표만 눈금에 맞추고 겹침을 없앤다', () => {
    const notes = [note(10, 230, 60), note(250, 100, 60), note(7, 100, 72)]
    const result = quantize(notes, new Set([notes[0].id, notes[1].id]), { grid: 120, strength: 1, ends: true })
    expect(plain(result)).toEqual(plain([note(0, 240, 60), note(7, 100, 72), note(240, 120, 60)]))
  })

  test('세기 50%는 절반만 옮긴다', () => {
    const notes = [note(20, 100, 60)]
    expect(quantize(notes, new Set([notes[0].id]), { grid: 120, strength: 0.5, ends: false })[0].tick).toBe(10)
  })

  test('원본이 시작하기 전의 빈 마디만 뺀다', () => {
    const song = createSong({
      tempos: [{ tick: 0, bpm: 120 }, { tick: 3840, bpm: 100 }], reference: { path: 'a.wav', name: 'a.wav', offset: -2 },
      tracks: [createTrack({ notes: [note(1915, 100, 60), note(4000, 100, 62)] })],
    })
    const trimmed = dropLeadingBars(song)
    expect(trimmed.tracks[0].notes.map((item) => item.tick)).toEqual([0, 2080])
    expect(trimmed.tempos).toEqual([{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 100 }])
    expect(trimmed.reference?.offset).toBe(0)
    // 음원에 든 쉼이나 못갖춘마디는 그대로 둔다.
    const kept = [{ ...song, reference: { ...song.reference!, offset: -1 } }, { ...song, tracks: [createTrack({ notes: [note(1440, 480, 60), note(1920, 480, 62)] })] }]
    for (const item of kept) expect(dropLeadingBars(item)).toBe(item)
  })

  test('조 판별', () => {
    const scale = (root: number, steps: number[]) => [createTrack({ notes: [...steps, 0, 7, 0].map((step, index) => note(index * 480, 480, root + step)) })]
    expect(detectKey(scale(62, [0, 2, 4, 5, 7, 9, 11, 12]))).toEqual({ fifths: 2, minor: false })
    expect(detectKey(scale(60, [0, 2, 3, 5, 7, 8, 11, 12, 3]))).toEqual({ fifths: -3, minor: true })
  })

  test('곡의 끝', () => expect(songEnd(createSong({ tracks: [createTrack({ notes: [note(0, 5000, 60), note(100, 10, 61)] })] }))).toBe(5000))
})
