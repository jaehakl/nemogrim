import type { Track } from './song'

/** 샘플 파일 하나가 맡는 음과 세기의 범위 */
export interface Region {
  /** 악기 폴더 안의 상대 경로 */
  file: string
  low: number
  high: number
  /** 샘플의 원래 음 = root + cents / 100 */
  root: number
  cents: number
  velocityLow: number
  velocityHigh: number
  /** dB */
  gain: number
  /** 긴 음을 낼 때 되풀이할 구간(초) */
  loop: { start: number; end: number } | null
}

export interface Instrument {
  id: number
  name: string
  program: number
  drums: boolean
  /** user는 직접 등록, 그 밖은 기본 악기의 이름 */
  source: string
  /** 샘플이 든 폴더. 기본 악기는 폴더 하나를 함께 쓴다. */
  folder: string
  /** 초 */
  attack: number
  release: number
  /** dB */
  gain: number
  /** 켜면 음표 길이와 관계없이 샘플을 끝까지 낸다. */
  oneShot: boolean
  regions: Region[]
}

export type InstrumentPatch = Partial<Omit<Instrument, 'id' | 'source' | 'folder'>>

/** 원래 음에서 이보다 멀리 옮기면 음색이 눈에 띄게 달라진다. */
export const FAR_SHIFT = 6

/** 진동수를 목표 음에 맞추는 재생 속도 */
export const playbackRate = (pitch: number, region: Pick<Region, 'root' | 'cents'>) =>
  2 ** ((pitch - region.root - region.cents / 100) / 12)

export const decibels = (value: number) => 10 ** (value / 20)

const gap = (value: number, low: number, high: number) => (value < low ? low - value : value > high ? value - high : 0)

/**
 * 음과 세기에 맞는 샘플. 후보가 여럿이면 turn으로 번갈아 고른다.
 * 맡은 샘플이 없는 음은 가장 가까운 샘플을 쓰지만, 타악기는 음마다 다른 소리라 내지 않는다.
 */
export function pickRegion(instrument: Pick<Instrument, 'regions' | 'drums'>, pitch: number, velocity: number, turn: number): Region | null {
  let best = Infinity
  let found: Region[] = []
  for (const region of instrument.regions) {
    const keys = gap(pitch, region.low, region.high)
    if (instrument.drums && keys) continue
    const distance = keys * 1000 + gap(velocity, region.velocityLow, region.velocityHigh)
    if (distance < best) {
      best = distance
      found = [region]
    } else if (distance === best) {
      found.push(region)
    }
  }
  return found.length ? found[turn % found.length] : null
}

/** 같은 음표는 언제 연주해도 같은 샘플을 쓰도록 id로 순번을 정한다. */
export function turnOf(id: string): number {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0
  // 아래쪽 비트만 쓰면 비슷한 id가 몰린다.
  return (hash ^ (hash >>> 15)) >>> 0
}

/** 원래 음을 기준으로 건반을 나눠 맡긴다. 경계는 이웃한 두 음의 가운데이고 양 끝은 건반 끝까지 넓힌다. */
export function spreadRegions(regions: Region[], drums: boolean): Region[] {
  if (drums) return regions.map((region) => ({ ...region, low: region.root, high: region.root }))
  const roots = [...new Set(regions.map((region) => region.root))].sort((a, b) => a - b)
  return regions.map((region) => {
    const index = roots.indexOf(region.root)
    return {
      ...region,
      low: index === 0 ? 0 : Math.floor((roots[index - 1] + region.root) / 2) + 1,
      high: index === roots.length - 1 ? 127 : Math.floor((region.root + roots[index + 1]) / 2),
    }
  })
}

/** 같은 음색이 없을 때 대신 쓸 음색 */
function substitutes(program: number): number[] {
  if (program <= 7) return [0, 1, 2, 3, 4, 5, 6, 7]
  if (program <= 15) return [program, 12, 13, 9, 14]
  if (program <= 23) return [19, 16]
  if (program <= 31) return [24, 25, 46]
  if (program <= 39) return [32, 43]
  if (program <= 43) return [48]
  if (program === 44 || (program >= 48 && program <= 55)) return [48, 49]
  if (program === 59) return [56]
  if (program >= 61 && program <= 63) return [61, 60]
  if (program >= 64 && program <= 67) return [65, 66, 71]
  if (program === 69) return [68]
  if (program >= 72 && program <= 79) return [73, 72]
  if (program >= 110 && program <= 111) return [40]
  return []
}

/** 트랙이 실제로 쓸 악기. 없으면 null이고 합성음을 쓴다. 직접 등록한 악기를 먼저 고른다. */
export function resolveInstrument<T extends Pick<Instrument, 'id' | 'program' | 'drums' | 'source'>>(
  track: Pick<Track, 'instrumentId' | 'program' | 'drums'>, instruments: T[],
): T | null {
  if (track.instrumentId !== null) {
    const chosen = instruments.find((item) => item.id === track.instrumentId)
    if (chosen) return chosen
  }
  const usable = instruments.filter((item) => item.drums === track.drums)
    .sort((a, b) => Number(b.source === 'user') - Number(a.source === 'user') || a.id - b.id)
  if (track.drums) return usable[0] ?? null
  for (const program of [track.program, ...substitutes(track.program)]) {
    const found = usable.find((item) => item.program === program)
    if (found) return found
  }
  return null
}
