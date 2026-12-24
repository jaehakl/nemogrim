import { byTime, createSong, createTrack, PPQ, type Note, type Song } from '@shared/song'

let serial = 0
export const note = (beat: number, beats: number, pitch: number, velocity = 90): Note =>
  ({ id: `t${serial++}`, tick: Math.round(beat * PPQ), duration: Math.round(beats * PPQ), pitch, velocity })

/** id를 뺀 음표. 저장했다 읽은 것과 비교할 때 쓴다. */
export const plain = (notes: Note[]) => [...notes].sort(byTime).map(({ id: _id, ...rest }) => rest)

/** 큰보표, 붙임줄, 셋잇단, 두 성부, 드럼, 페달, 조와 박자 변화가 모두 든 곡 */
export function sampleSong(): Song {
  const third = 1 / 3
  return createSong({
    tempos: [{ tick: 0, bpm: 96 }, { tick: PPQ * 4, bpm: 98 }, { tick: PPQ * 8, bpm: 140 }],
    meters: [{ tick: 0, beats: 4, unit: 4 }, { tick: PPQ * 12, beats: 3, unit: 4 }, { tick: PPQ * 15, beats: 6, unit: 8 }],
    keys: [{ tick: 0, fifths: 1, minor: false }, { tick: PPQ * 8, fifths: -4, minor: true }],
    tracks: [
      createTrack({
        name: '피아노 & <손>', program: 0, volume: 0.75, pan: -0.5, pedals: [{ start: 0, end: PPQ * 3 }],
        notes: [
          note(0, 1, 67), note(0, 1, 71), note(1, 0.5, 73), note(1.5, 0.25, 74), note(1.75, 0.25, 76), note(2, 3, 79, 41),
          note(5, third, 72), note(5 + third, third, 74), note(5 + 2 * third, third, 75), note(6, 2 * third, 72), note(6 + 2 * third, third, 70),
          note(8, 1.5, 68), note(9.5, 0.5, 72), note(12, 3, 65), note(15, 0.5, 65), note(15.5, 0.5, 67), note(16, 0.5, 68), note(16.5, 1.5, 72),
          note(0, 4, 43), note(4, 2, 48), note(4, 1, 55), note(5, 1, 52), note(8, 4, 41),
        ].sort(byTime),
      }),
      createTrack({ name: '바이올린', program: 40, notes: [note(0, 6, 81), note(6, 0.125, 83), note(6.125, 0.125, 84), note(6.5, 1.5, 86), note(12, 6, 88)] }),
      createTrack({ name: '드럼', drums: true, notes: Array.from({ length: 16 }, (_, index) => note(index / 2, 0.5, index % 4 === 2 ? 38 : index % 2 ? 42 : 36, 60 + index)) }),
    ],
  })
}
