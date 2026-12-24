export interface Box { x: number; y: number; w: number; h: number }

/** 넓이가 크기에 비례하고 되도록 정사각형에 가깝게 놓는다(squarified treemap). sizes는 큰 것부터 준다. */
export function arrangeTiles(sizes: number[], area: Box): Box[] {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const boxes: Box[] = sizes.map(() => ({ x: area.x, y: area.y, w: 0, h: 0 }))
  if (total <= 0 || area.w <= 0 || area.h <= 0) return boxes
  const scale = (area.w * area.h) / total
  let { x, y, w, h } = area
  /** 짧은 변에 이만큼을 한 줄로 놓았을 때 가장 길쭉한 칸의 비율 */
  const worst = (largest: number, smallest: number, sum: number, side: number) =>
    Math.max((side * side * largest) / (sum * sum), (sum * sum) / (side * side * smallest))

  for (let start = 0; start < sizes.length && sizes[start]! > 0;) {
    const side = Math.min(w, h)
    const first = sizes[start]! * scale
    let [end, sum, ratio] = [start + 1, first, worst(first, first, first, side)]
    while (end < sizes.length && sizes[end]! > 0) {
      const next = sizes[end]! * scale
      const changed = worst(first, next, sum + next, side)
      if (changed > ratio) break
      ;[end, sum, ratio] = [end + 1, sum + next, changed]
    }
    const thick = side > 0 ? sum / side : 0
    let along = 0
    for (let index = start; index < end; index += 1) {
      const length = thick > 0 ? (sizes[index]! * scale) / thick : 0
      boxes[index] = w >= h ? { x, y: y + along, w: thick, h: length } : { x: x + along, y, w: length, h: thick }
      along += length
    }
    if (w >= h) [x, w] = [x + thick, Math.max(0, w - thick)]
    else [y, h] = [y + thick, Math.max(0, h - thick)]
    start = end
  }
  return boxes
}

const DAY = 86_400_000
/** 마지막으로 고친 지 얼마나 되었는지. 오래될수록 밝다. */
export const AGES = [
  { label: '1주 안', days: 7, color: '#1757ac', ink: '#fff' },
  { label: '1달 안', days: 30, color: '#2370cd', ink: '#fff' },
  { label: '6달 안', days: 182, color: '#338ced', ink: '#0d0f13' },
  { label: '1년 안', days: 365, color: '#6aabf1', ink: '#0d0f13' },
  { label: '3년 안', days: 1095, color: '#9dc8f7', ink: '#0d0f13' },
  { label: '3년 넘음', days: Infinity, color: '#cce3fd', ink: '#0d0f13' },
] as const

export const ageOf = (modified: number, now: number) => AGES.find(({ days }) => now - modified <= days * DAY) ?? AGES[5]

export const percent = (part: number, whole: number) => {
  const value = whole > 0 ? (part / whole) * 100 : 0
  return value > 0 && value < 0.1 ? '0.1% 미만' : `${value.toFixed(1)}%`
}
