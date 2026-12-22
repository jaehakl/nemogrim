import type { Clip } from './types'

/** 클립 하나의 최소 길이. 이보다 짧으면 전환과 내보내기가 의미 없다. */
export const MIN_CLIP_MS = 100

export interface Range {
  inMs: number
  outMs: number
}

export interface Location {
  index: number
  sourceMs: number
}

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

export const rangeLength = (range: Range) => range.outMs - range.inMs

export function totalDuration(ranges: readonly Range[]): number {
  return ranges.reduce((sum, range) => sum + rangeLength(range), 0)
}

/** index번째 구간이 시작하는 타임라인 시각. index가 길이와 같으면 전체 길이다. */
export function startOf(ranges: readonly Range[], index: number): number {
  return totalDuration(ranges.slice(0, index))
}

/** 타임라인 시각 → 구간과 원본 시각. 경계에서는 뒤 구간의 시작을 고른다. */
export function locate(ranges: readonly Range[], timeMs: number): Location | null {
  if (!ranges.length) return null
  let start = 0
  for (let index = 0; index < ranges.length; index += 1) {
    const length = rangeLength(ranges[index])
    if (timeMs < start + length || index === ranges.length - 1) {
      return { index, sourceMs: ranges[index].inMs + clamp(timeMs - start, 0, length) }
    }
    start += length
  }
  return null
}

/** 재생헤드에서 가장 가까운 클립 경계의 삽입 위치. */
export function nearestBoundary(ranges: readonly Range[], timeMs: number): number {
  let best = 0
  let bestDistance = Math.abs(timeMs)
  let position = 0
  ranges.forEach((range, index) => {
    position += rangeLength(range)
    const distance = Math.abs(timeMs - position)
    if (distance <= bestDistance) {
      best = index + 1
      bestDistance = distance
    }
  })
  return best
}

export function newClip(videoId: number, inMs: number, outMs: number): Clip {
  return { id: crypto.randomUUID(), videoId, inMs: Math.round(inMs), outMs: Math.round(outMs) }
}

export function insertClips(clips: readonly Clip[], index: number, added: readonly Clip[]): Clip[] {
  const at = clamp(index, 0, clips.length)
  return [...clips.slice(0, at), ...added, ...clips.slice(at)]
}

/** 재생헤드가 있는 클립을 둘로 나눈다. 경계에 너무 가까우면 null. */
export function splitAt(clips: readonly Clip[], timeMs: number): Clip[] | null {
  const location = locate(clips, timeMs)
  if (!location) return null
  const clip = clips[location.index]
  const cut = Math.round(location.sourceMs)
  if (cut - clip.inMs < MIN_CLIP_MS || clip.outMs - cut < MIN_CLIP_MS) return null
  return clips.flatMap((item) =>
    item === clip ? [{ ...clip, outMs: cut }, newClip(clip.videoId, cut, clip.outMs)] : [item],
  )
}

/** 재생헤드 앞(start) 또는 뒤(end)를 잘라낸다. */
export function trimToPlayhead(clips: readonly Clip[], timeMs: number, edge: 'start' | 'end'): Clip[] | null {
  const location = locate(clips, timeMs)
  if (!location) return null
  const clip = clips[location.index]
  const cut = Math.round(location.sourceMs)
  const next = edge === 'start' ? { ...clip, inMs: cut } : { ...clip, outMs: cut }
  if (rangeLength(next) < MIN_CLIP_MS || rangeLength(next) === rangeLength(clip)) return null
  return clips.map((item) => (item === clip ? next : item))
}

/** 한쪽 끝을 옮긴다. 원본 길이와 최소 길이 안으로 제한한다. */
export function trimEdge(clip: Clip, edge: 'start' | 'end', sourceMs: number, sourceDurationMs: number): Clip {
  return edge === 'start'
    ? { ...clip, inMs: Math.round(clamp(sourceMs, 0, clip.outMs - MIN_CLIP_MS)) }
    : { ...clip, outMs: Math.round(clamp(sourceMs, clip.inMs + MIN_CLIP_MS, sourceDurationMs)) }
}

/** 선택한 클립들을 순서를 유지한 채 target 삽입 위치(원래 목록 기준)로 옮긴다. */
export function moveClips(clips: readonly Clip[], ids: ReadonlySet<string>, target: number): Clip[] {
  const moving = clips.filter((clip) => ids.has(clip.id))
  const before = clips.slice(0, target).filter((clip) => !ids.has(clip.id))
  const after = clips.slice(target).filter((clip) => !ids.has(clip.id))
  return [...before, ...moving, ...after]
}

export function duplicateClips(clips: readonly Clip[], ids: ReadonlySet<string>): Clip[] {
  const lastIndex = clips.findLastIndex((clip) => ids.has(clip.id))
  if (lastIndex < 0) return [...clips]
  const copies = clips.filter((clip) => ids.has(clip.id)).map((clip) => newClip(clip.videoId, clip.inMs, clip.outMs))
  return insertClips(clips, lastIndex + 1, copies)
}

/** 같은 원본에서 끊김 없이 이어지는 두 구간인지. */
export function isContiguous(a: Range & { videoId: number }, b: Range & { videoId: number }): boolean {
  return a.videoId === b.videoId && Math.abs(b.inMs - a.outMs) <= 5
}
