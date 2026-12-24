import { describe, expect, test } from 'vitest'
import { pickRegion, playbackRate, resolveInstrument, spreadRegions, turnOf, type Region } from '@shared/instrument'
import { detectPitch, findLoop, pitchFromName } from '@shared/pitch'
import { parseSfz } from '@shared/sfz'
import { frequencyOf, newId } from '@shared/song'

const RATE = 44100
/** 배음이 섞인 소리. fade는 초당 줄어드는 비율 */
function tone(frequency: number, seconds: number, { harmonics = [1, 0.8, 0.6, 0.3], fade = 0, vibrato = 0 } = {}): Float32Array {
  const samples = new Float32Array(Math.round(seconds * RATE))
  let phase = 0
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / RATE
    phase += (2 * Math.PI * frequency * 2 ** ((vibrato * Math.sin(2 * Math.PI * 5.5 * time)) / 1200)) / RATE
    const level = Math.min(1, time / 0.03) * Math.exp(-fade * time)
    samples[index] = 0.2 * level * harmonics.reduce((sum, gain, order) => sum + gain * Math.sin(phase * (order + 1)), 0)
  }
  return samples
}
const region = (fields: Partial<Region>): Region =>
  ({ file: 'a.wav', low: 0, high: 127, root: 60, cents: 0, velocityLow: 0, velocityHigh: 127, gain: 0, loop: null, ...fields })

describe('음높이 감지', () => {
  test.each([24, 28, 36, 45, 60, 69, 81, 93, 100, 108])('음 %i을 5센트 안으로 찾는다', (pitch) => {
    for (const cents of [-40, 0, 23]) {
      const found = detectPitch(tone(frequencyOf(pitch + cents / 100), 0.6), RATE)!
      expect(Math.abs((found.root - pitch) * 100 + found.cents - cents)).toBeLessThan(5)
    }
  })

  test('기본음이 약하거나 떨려도 찾는다', () => {
    expect(detectPitch(tone(frequencyOf(43), 1, { harmonics: [0.1, 1, 0.8, 0.5] }), RATE)?.root).toBe(43)
    const wavering = detectPitch(tone(frequencyOf(69), 1.5, { vibrato: 30 }), RATE)!
    expect(wavering.root).toBe(69)
  })

  test('잡음과 무음은 null', () => {
    const noise = Float32Array.from({ length: RATE }, (_, index) => ((index * 7919 + (index * index) % 104729) % 1000) / 500 - 1)
    expect(detectPitch(new Float32Array(RATE), RATE)).toBeNull()
    expect(detectPitch(noise, RATE)).toBeNull()
  })

  test('파일 이름의 음 이름', () => {
    expect(pitchFromName('Violin_A#3_v1.wav')).toBe(58)
    expect(pitchFromName('piano-C4.mp3')).toBe(60)
    expect(pitchFromName('Flute vib.wav')).toBeNull()
  })
})

describe('반복 구간', () => {
  test('고른 소리는 매끄럽게 이어지는 곳을 찾는다', () => {
    const samples = tone(220, 3)
    const loop = findLoop(samples, RATE)!
    expect(loop.end - loop.start).toBeGreaterThan(1)
    const [start, end] = [Math.round(loop.start * RATE), Math.round(loop.end * RATE)]
    for (let index = 0; index < 200; index += 1) expect(Math.abs(samples[start + index] - samples[end + index])).toBeLessThan(0.04)
  })
  test('줄어드는 소리는 반복하지 않는다', () => expect(findLoop(tone(220, 3, { fade: 1.5 }), RATE)).toBeNull())
})

describe('샘플 고르기', () => {
  test('진동수 비율', () => {
    expect(playbackRate(72, { root: 60, cents: 0 })).toBeCloseTo(2)
    expect(playbackRate(60, { root: 60, cents: 50 })).toBeCloseTo(2 ** (-0.5 / 12))
  })

  test('원래 음을 기준으로 건반을 빈틈없이 나눈다', () => {
    const spread = spreadRegions([region({ root: 72 }), region({ root: 60 }), region({ root: 65 })], false)
    expect(spread.map(({ low, high }) => [low, high])).toEqual([[69, 127], [0, 62], [63, 68]])
  })

  test('세기와 번갈아 쓰기', () => {
    const regions = [
      region({ file: 'soft1', velocityHigh: 60 }), region({ file: 'soft2', velocityHigh: 60 }), region({ file: 'loud', velocityLow: 61 }),
    ]
    const pick = (velocity: number, turn: number) => pickRegion({ regions, drums: false }, 60, velocity, turn)?.file
    expect([pick(30, 0), pick(30, 1), pick(30, 2), pick(100, 1)]).toEqual(['soft1', 'soft2', 'soft1', 'loud'])
  })

  test('범위를 벗어난 음은 가까운 샘플을 쓰고 타악기는 비운다', () => {
    const regions = [region({ file: 'low', low: 40, high: 50 }), region({ file: 'high', low: 60, high: 70 })]
    expect(pickRegion({ regions, drums: false }, 53, 90, 0)?.file).toBe('low')
    expect(pickRegion({ regions, drums: false }, 90, 90, 0)?.file).toBe('high')
    expect(pickRegion({ regions, drums: true }, 53, 90, 0)).toBeNull()
  })

  test('순번이 한쪽으로 몰리지 않는다', () => {
    const counts = [0, 0]
    for (let index = 0; index < 1000; index += 1) counts[turnOf(newId()) % 2] += 1
    expect(Math.min(...counts)).toBeGreaterThan(400)
  })

  test('트랙에 맞는 악기', () => {
    const items = [
      { id: 1, program: 48, drums: false, source: 'vsco2' }, { id: 2, program: 40, drums: false, source: 'vsco2' },
      { id: 3, program: 40, drums: false, source: 'user' }, { id: 4, program: 0, drums: true, source: 'vsco2' },
    ]
    const find = (track: { instrumentId?: number | null; program?: number; drums?: boolean }) =>
      resolveInstrument({ instrumentId: null, program: 0, drums: false, ...track }, items)?.id
    expect(find({ program: 40 })).toBe(3)
    expect(find({ program: 40, instrumentId: 2 })).toBe(2)
    expect(find({ program: 40, instrumentId: 99 })).toBe(3)
    expect(find({ program: 52 })).toBe(1)
    expect(find({ drums: true })).toBe(4)
    expect(find({ program: 0 })).toBeUndefined()
  })
})

test('SFZ', () => {
  const { attack, release, regions } = parseSfz(`<control>
default_path=Strings\\Violin Section\\susVib\\
<global> ampeg_attack=0.01 ampeg_release=0.8
<group> //설명
lovel=0 hivel=62 volume=20
<region>
sample=Vln A2 v1.wav lokey=56 hikey=57 pitch_keycenter=57
tune=-12
<region> sample=b.wav key=c4
<group>
<region> sample=c.wav`)
  expect([attack, release]).toEqual([0.01, 0.8])
  expect(regions[0]).toEqual(region({
    file: 'Strings/Violin Section/susVib/Vln A2 v1.wav', low: 56, high: 57, root: 57, cents: 12, velocityHigh: 62, gain: 20,
  }))
  expect(regions[1]).toMatchObject({ low: 60, high: 60, root: 60, velocityHigh: 62 })
  expect(regions[2]).toMatchObject({ low: 0, high: 127, velocityHigh: 127, gain: 0 })
})
