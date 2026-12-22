import { describe, expect, it } from 'vitest'
import {
  duplicateClips, isContiguous, locate, moveClips, nearestBoundary, splitAt, startOf, totalDuration, trimEdge, trimToPlayhead,
} from '@shared/timeline'
import type { Clip } from '@shared/types'

const clip = (id: string, videoId: number, inMs: number, outMs: number): Clip => ({ id, videoId, inMs, outMs })
const clips = [clip('a', 1, 1000, 3000), clip('b', 2, 0, 5000), clip('c', 1, 8000, 9000)]
const ids = (list: Clip[]) => list.map((item) => item.id).join('')

describe('타임라인 계산', () => {
  it('타임라인 시각을 원본 시각으로 바꾼다', () => {
    expect(totalDuration(clips)).toBe(8000)
    expect(locate(clips, 500)).toEqual({ index: 0, sourceMs: 1500 })
    expect(locate(clips, 2000)).toEqual({ index: 1, sourceMs: 0 })
    expect(locate(clips, 7500)).toEqual({ index: 2, sourceMs: 8500 })
    expect(locate(clips, 99_999)).toEqual({ index: 2, sourceMs: 9000 })
    expect(locate([], 0)).toBeNull()
    expect(startOf(clips, 3)).toBe(8000)
  })

  it('가장 가까운 경계를 찾는다', () => {
    expect([0, 900, 1100, 4000, 7600].map((time) => nearestBoundary(clips, time))).toEqual([0, 0, 1, 1, 3])
    expect(nearestBoundary([], 100)).toBe(0)
  })

  it('나눠도 길이와 내용이 그대로다', () => {
    const next = splitAt(clips, 4000)!
    expect(next).toHaveLength(4)
    expect(next[1]).toMatchObject({ inMs: 0, outMs: 2000 })
    expect(next[2]).toMatchObject({ inMs: 2000, outMs: 5000 })
    expect(totalDuration(next)).toBe(8000)
    expect(isContiguous(next[1], next[2])).toBe(true)
    expect(isContiguous(clips[0], clips[1])).toBe(false)
    expect(splitAt(clips, 2050)).toBeNull()
  })

  it('앞뒤를 잘라내고 원본 범위를 벗어나지 않는다', () => {
    expect(trimToPlayhead(clips, 4000, 'start')![1]).toMatchObject({ inMs: 2000, outMs: 5000 })
    expect(trimToPlayhead(clips, 4000, 'end')![1]).toMatchObject({ inMs: 0, outMs: 2000 })
    expect(trimToPlayhead(clips, 2000, 'start')).toBeNull()
    expect(trimEdge(clips[0], 'start', -500, 10_000).inMs).toBe(0)
    expect(trimEdge(clips[0], 'start', 9999, 10_000).inMs).toBe(2900)
    expect(trimEdge(clips[0], 'end', 99_999, 10_000).outMs).toBe(10_000)
  })

  it('선택한 클립을 순서를 지키며 옮기고 복제한다', () => {
    expect(ids(moveClips(clips, new Set(['a']), 3))).toBe('bca')
    expect(ids(moveClips(clips, new Set(['c']), 0))).toBe('cab')
    expect(ids(moveClips(clips, new Set(['a', 'c']), 2))).toBe('bac')
    expect(ids(moveClips(clips, new Set(['b']), 1))).toBe('abc')
    const copied = duplicateClips(clips, new Set(['b']))
    expect(copied.map((item) => item.videoId)).toEqual([1, 2, 2, 1])
    expect(new Set(copied.map((item) => item.id)).size).toBe(4)
  })
})
