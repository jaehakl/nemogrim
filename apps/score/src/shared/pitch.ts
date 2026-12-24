const FRAME = 4096
const LONGEST = FRAME / 2

/** 두 신호가 얼마나 겹치는지. 1이면 똑같다. */
function similarity(samples: Float32Array, start: number, lag: number, length: number): number {
  let product = 0
  let energy = 0
  for (let index = start; index < start + length; index += 1) {
    const a = samples[index]
    const b = samples[index + lag]
    product += a * b
    energy += a * a + b * b
  }
  return energy ? (2 * product) / energy : 0
}

/** 이산값 셋을 지나는 포물선의 꼭짓점 위치 */
const vertex = (left: number, middle: number, right: number) => {
  const bend = left - 2 * middle + right
  return bend ? (0.5 * (left - right)) / bend : 0
}

/** McLeod 방식으로 한 구간의 주기(샘플 수)를 구한다. 음이 뚜렷하지 않으면 null */
function periodAt(samples: Float32Array, start: number): number | null {
  const curve = new Float32Array(LONGEST)
  for (let lag = 0; lag < LONGEST; lag += 1) curve[lag] = similarity(samples, start, lag, FRAME - LONGEST)
  const peaks: number[] = []
  let lag = 1
  while (lag < LONGEST && curve[lag] > 0) lag += 1
  while (lag < LONGEST - 1) {
    while (lag < LONGEST - 1 && curve[lag] <= 0) lag += 1
    let top = lag
    while (lag < LONGEST - 1 && curve[lag] > 0) {
      if (curve[lag] > curve[top]) top = lag
      lag += 1
    }
    // 잴 수 있는 범위 끝에서 잘린 언덕은 봉우리가 아니다.
    if (top > 1 && top < LONGEST - 1 && curve[top] >= curve[top - 1] && curve[top] >= curve[top + 1]) peaks.push(top)
  }
  if (!peaks.length) return null
  // 높은 음은 봉우리가 샘플 사이에 놓여 낮게 보이므로 꼭짓점의 높이로 비교한다.
  const height = (peak: number) => {
    const [left, middle, right] = [curve[peak - 1], curve[peak], curve[peak + 1]]
    return middle - ((left - right) * vertex(left, middle, right)) / 4
  }
  const highest = Math.max(...peaks.map(height))
  if (highest < 0.7) return null
  const peak = peaks.find((item) => height(item) >= highest * 0.93)!
  let period = peak + vertex(curve[peak - 1], curve[peak], curve[peak + 1])
  // 짧은 주기는 한 칸의 오차가 크므로 여러 주기 뒤의 봉우리로 다시 잰다.
  for (let count = 2; period * count < LONGEST - 2; count *= 2) {
    const guess = Math.round(period * count)
    const reach = Math.max(1, Math.floor(period / 4))
    let top = guess
    for (let near = guess - reach; near <= guess + reach; near += 1) if (near > 0 && near < LONGEST - 1 && curve[near] > curve[top]) top = near
    if (curve[top] < highest * 0.85) break
    period = (top + vertex(curve[top - 1], curve[top], curve[top + 1])) / count
  }
  return period
}

export interface DetectedPitch {
  root: number
  cents: number
}

/** 소리가 충분히 큰 여러 곳에서 음높이를 재고 가운뎃값을 쓴다. */
export function detectPitch(samples: Float32Array, rate: number): DetectedPitch | null {
  const count = Math.floor((samples.length - FRAME) / FRAME)
  if (count < 1) return null
  const loudness = Array.from({ length: count }, (_, index) => {
    let sum = 0
    for (let at = index * FRAME; at < (index + 1) * FRAME; at += 1) sum += samples[at] ** 2
    return Math.sqrt(sum / FRAME)
  })
  const limit = Math.max(...loudness) * 0.25
  if (limit < 1e-5) return null
  // 첫 구간은 활이나 건반이 부딪히는 소리라 되도록 피한다.
  const loud = loudness.flatMap((value, index) => (value >= limit ? [index] : []))
  const usable = loud.length > 2 ? loud.slice(1) : loud
  const step = Math.max(1, Math.floor(usable.length / 12))
  const pitches: number[] = []
  for (let index = 0; index < usable.length; index += step) {
    const period = periodAt(samples, usable[index] * FRAME)
    if (period) pitches.push(69 + 12 * Math.log2(rate / period / 440))
  }
  if (!pitches.length) return null
  const middle = pitches.sort((a, b) => a - b)[pitches.length >> 1]
  const root = Math.round(middle)
  if (root < 0 || root > 127) return null
  return { root, cents: Math.round((middle - root) * 1000) / 10 }
}

/**
 * 길게 이어 낼 수 있는 구간을 찾는다. 소리 크기가 고른 부분의 끝과 가장 비슷하게 이어지는 앞쪽 위치를 고른다.
 * 피아노처럼 계속 줄어드는 소리는 null
 */
export function findLoop(samples: Float32Array, rate: number): { start: number; end: number } | null {
  const hop = Math.round(rate / 20)
  const levels: number[] = []
  for (let at = 0; at + hop <= samples.length; at += hop) {
    let sum = 0
    for (let index = at; index < at + hop; index += 1) sum += samples[index] ** 2
    levels.push(10 * Math.log10(sum / hop + 1e-12))
  }
  if (levels.length < 12) return null
  const loudest = Math.max(...levels)
  const sounding = levels.filter((level) => level > loudest - 40)
  const usual = [...sounding].sort((a, b) => a - b)[sounding.length >> 1]
  // 평소 크기에서 5dB 안에 머무는 가장 긴 구간
  let best = { from: 0, to: 0 }
  for (let from = 0; from < levels.length; from += 1) {
    let to = from
    while (to < levels.length && Math.abs(levels[to] - usual) <= 5) to += 1
    if (to - from > best.to - best.from) best = { from, to }
    from = Math.max(from, to)
  }
  const steady = best.to - best.from
  if (steady < 8 || steady < sounding.length * 0.45) return null
  // 고르다고 해도 처음과 끝의 차이가 크면 줄어드는 소리다.
  const average = (from: number, to: number) => levels.slice(from, to).reduce((sum, level) => sum + level, 0) / (to - from)
  const quarter = Math.max(2, steady >> 2)
  if (average(best.from, best.from + quarter) - average(best.to - quarter, best.to) > 4.5) return null

  const window = Math.round(rate * 0.03)
  const first = (best.from + 1) * hop + window
  const end = (best.to - 1) * hop - window
  const length = end - first
  if (length < rate * 0.25) return null
  // 짧게 되풀이하면 기계음처럼 들리므로 앞쪽 절반에서만 찾는다.
  let start = first
  let score = -Infinity
  const compare = (from: number, stride: number) => {
    let product = 0
    let energy = 1e-9
    for (let index = -window; index < window; index += stride) {
      const a = samples[from + index]
      const b = samples[end + index]
      product += a * b
      energy += a * a + b * b
    }
    return (2 * product) / energy
  }
  for (let from = first; from < first + length / 2; from += 2) {
    const value = compare(from, 8)
    if (value > score) {
      score = value
      start = from
    }
  }
  const rough = start
  score = -Infinity
  for (let from = Math.max(first, rough - 4); from <= rough + 4; from += 1) {
    const value = compare(from, 1)
    if (value > score) {
      score = value
      start = from
    }
  }
  return { start: start / rate, end: end / rate }
}

/** `Violin_A#3.wav`처럼 파일 이름에 든 음 이름 */
export function pitchFromName(name: string): number | null {
  const base = name.replace(/\.[^.]+$/, '')
  const match = [...base.matchAll(/(?:^|[^A-Za-z])([A-Ga-g])([#♯b♭]?)(-?\d)(?![0-9])/g)].at(-1)
  if (!match) return null
  const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  const shift = match[2] === '' ? 0 : '#♯'.includes(match[2]) ? 1 : -1
  const pitch = steps[match[1].toUpperCase()] + shift + (Number(match[3]) + 1) * 12
  return pitch >= 0 && pitch <= 127 ? pitch : null
}
