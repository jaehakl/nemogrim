export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export const SNAP_DISTANCE = 14

const overlaps = (startA: number, sizeA: number, startB: number, sizeB: number, margin: number) =>
  startA < startB + sizeB + margin && startA + sizeA > startB - margin

function nearest(value: number, candidates: number[], distance: number): number {
  const best = candidates.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a))
  return Math.abs(best - value) <= distance ? best : value
}

/** 이동 중인 창을 가까운 화면 끝이나 다른 창의 가장자리에 맞춘 위치 */
export function snap(moving: Rect, windows: Rect[], area: Rect, distance = SNAP_DISTANCE): { x: number; y: number } {
  const xs = [area.x, area.x + area.width - moving.width]
  const ys = [area.y, area.y + area.height - moving.height]
  for (const other of windows) {
    if (overlaps(moving.y, moving.height, other.y, other.height, distance)) xs.push(other.x - moving.width, other.x + other.width)
    if (overlaps(moving.x, moving.width, other.x, other.width, distance)) ys.push(other.y - moving.height, other.y + other.height)
    // 위아래로 붙을 때는 좌우 끝도, 옆으로 붙을 때는 위아래 끝도 맞춘다.
    if (Math.min(Math.abs(moving.y + moving.height - other.y), Math.abs(moving.y - other.y - other.height)) <= distance) {
      xs.push(other.x, other.x + other.width - moving.width)
    }
    if (Math.min(Math.abs(moving.x + moving.width - other.x), Math.abs(moving.x - other.x - other.width)) <= distance) {
      ys.push(other.y, other.y + other.height - moving.height)
    }
  }
  return { x: nearest(moving.x, xs, distance), y: nearest(moving.y, ys, distance) }
}

/** 크기를 바꾸는 중인 창의 움직이는 가장자리를 가까운 화면 끝이나 다른 창의 가장자리에 맞춘 크기 */
export function snapResize(resizing: Rect, edge: string, windows: Rect[], area: Rect, distance = SNAP_DISTANCE): Rect {
  const xs = [area.x, area.x + area.width]
  const ys = [area.y, area.y + area.height]
  for (const other of windows) {
    if (overlaps(resizing.y, resizing.height, other.y, other.height, distance)) xs.push(other.x, other.x + other.width)
    if (overlaps(resizing.x, resizing.width, other.x, other.width, distance)) ys.push(other.y, other.y + other.height)
  }
  let { x: left, y: top } = resizing
  let right = left + resizing.width
  let bottom = top + resizing.height
  if (edge.includes('left')) left = nearest(left, xs, distance)
  if (edge.includes('right')) right = nearest(right, xs, distance)
  if (edge.includes('top')) top = nearest(top, ys, distance)
  if (edge.includes('bottom')) bottom = nearest(bottom, ys, distance)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** 두 창의 가장자리가 맞닿아 있는지. 배율이 다른 모니터의 반올림 오차를 허용한다. */
export function isDocked(a: Rect, b: Rect, tolerance = 2): boolean {
  const near = (first: number, second: number) => Math.abs(first - second) <= tolerance
  const beside = (near(a.x + a.width, b.x) || near(b.x + b.width, a.x)) && overlaps(a.y, a.height, b.y, b.height, 0)
  const stacked = (near(a.y + a.height, b.y) || near(b.y + b.height, a.y)) && overlaps(a.x, a.width, b.x, b.width, 0)
  return beside || stacked
}
