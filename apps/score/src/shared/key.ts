import type { Key, Track } from './song'

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
/** 으뜸음별 장조의 조표 */
const FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]

function correlation(a: number[], b: number[]): number {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const [ma, mb] = [mean(a), mean(b)]
  let top = 0
  let left = 0
  let right = 0
  for (let index = 0; index < a.length; index += 1) {
    top += (a[index] - ma) * (b[index] - mb)
    left += (a[index] - ma) ** 2
    right += (b[index] - mb) ** 2
  }
  return left && right ? top / Math.sqrt(left * right) : 0
}

/** 음이 울린 길이의 분포로 조를 추정한다(Krumhansl-Schmuckler). */
export function detectKey(tracks: Track[]): Omit<Key, 'tick'> {
  const weights = Array<number>(12).fill(0)
  for (const track of tracks) if (!track.drums) for (const note of track.notes) weights[note.pitch % 12] += note.duration
  let best = { score: -Infinity, fifths: 0, minor: false }
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const rotated = weights.map((_, index) => weights[(index + tonic) % 12])
    const major = correlation(rotated, MAJOR)
    const minor = correlation(rotated, MINOR)
    if (major > best.score) best = { score: major, fifths: FIFTHS[tonic], minor: false }
    if (minor > best.score) best = { score: minor, fifths: FIFTHS[(tonic + 3) % 12], minor: true }
  }
  return best.score > 0 ? { fifths: best.fifths, minor: best.minor } : { fifths: 0, minor: false }
}

const MAJOR_NAMES = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯']
const MINOR_NAMES = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯']
export const keyName = ({ fifths, minor }: Omit<Key, 'tick'>) => `${(minor ? MINOR_NAMES : MAJOR_NAMES)[fifths + 7]} ${minor ? '단조' : '장조'}`
