import { describe, expect, it } from 'vitest'
import { findDuplicates, normalizeTitle } from '../../src/shared/duplicates'
import { formatSpan, parseDuration } from '../../src/shared/format'
import { applyMoves, contentChanges, minimalMoves, moveTogether, orderFor } from '../../src/shared/reorder'
import { evaluateRule, ruleContext, sortTracks } from '../../src/shared/rules'
import type { LibraryTrack, Rule } from '../../src/shared/types'
import { isDocked, snap, snapResize } from '../../src/main/windows/docking'
import { Queue } from '../../src/main/player/queue'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 23)
const track = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack => ({
  id, title: id, artists: ['가수'], album: null, durationMs: 200_000, thumb: null, available: true, memo: '', tags: [], playedAt: [], listenedMs: 0, starts: 0, skips: 0, ...extra,
})

describe('순서 변경', () => {
  it('무작위 순서도 가장 적은 이동으로 정확히 맞춘다', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let round = 0; round < 200; round += 1) {
      const current = Array.from({ length: Math.floor(random() * 12) }, (_, index) => `s${index}`)
      const target = [...current].sort(() => random() - 0.5)
      const moves = minimalMoves(current, target)
      expect(applyMoves(current, moves)).toEqual(target)
      expect(moves.length).toBeLessThan(Math.max(1, current.length))
    }
    expect(minimalMoves(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])).toEqual([{ setId: 'd', before: 'a' }])
    expect(minimalMoves(['a', 'b', 'c'], ['b', 'c', 'a'])).toEqual([{ setId: 'a', before: null }])
    expect(minimalMoves(['a', 'b'], ['a', 'b'])).toEqual([])
    expect(() => minimalMoves(['a', 'b'], ['a', 'c'])).toThrow()
    expect(() => minimalMoves(['a', 'b'], ['a', 'a'])).toThrow()
  })

  it('고른 곡을 한데 모아 옮긴다', () => {
    expect(moveTogether(['a', 'b', 'c', 'd'], ['a', 'c'], null)).toEqual(['b', 'd', 'a', 'c'])
    expect(moveTogether(['a', 'b', 'c', 'd'], ['b', 'd'], 'a')).toEqual(['b', 'd', 'a', 'c'])
    expect(moveTogether(['a', 'b', 'c', 'd'], ['b', 'c'], 'c')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('중복 곡의 개수를 지키며 내용을 맞춘다', () => {
    const current = [{ setId: '1', trackId: 'a' }, { setId: '2', trackId: 'b' }, { setId: '3', trackId: 'a' }]
    expect(contentChanges(current, ['a', 'c', 'c'])).toEqual({ remove: [current[1], current[2]], add: ['c', 'c'] })
    expect(orderFor(current, ['a', 'a', 'b'])).toEqual(['1', '3', '2'])
  })
})

describe('중복 찾기', () => {
  it('같은 영상과 비슷한 곡을 구분한다', () => {
    const items = [
      { track: track('1', { title: '여름의 끝' }) }, { track: track('1', { title: '여름의 끝' }) },
      { track: track('2', { title: '여름의 끝 (Official Video)', artists: ['가수(Singer)'], durationMs: 202_000 }) },
      { track: track('3', { title: '여름의 끝 (Live)', durationMs: 201_000 }) }, { track: track('4', { title: '여름의 끝', durationMs: 260_000 }) },
      { track: track('5', { title: '여름의 끝', artists: ['다른 가수'] }) },
    ]
    const groups = findDuplicates(items)
    expect(groups.map((group) => [group.kind, group.items.map((item) => item.track.id)])).toEqual([['exact', ['1', '1']], ['similar', ['1', '2']]])
    expect(normalizeTitle('Love (feat. 누구)')).toBe(normalizeTitle('LOVE'))
    expect(normalizeTitle('Love (Remix)')).not.toBe(normalizeTitle('Love'))
  })
})

describe('조건', () => {
  const tracks = [
    track('a', { tags: ['Drive'], playedAt: [NOW - 40 * DAY, NOW - 2 * DAY, NOW - DAY], starts: 4, skips: 1, artists: ['아이유'] }),
    track('b', { playedAt: [NOW - 200 * DAY], durationMs: 400_000 }), track('c', { available: false, playedAt: [NOW - DAY] }), track('d'),
  ]
  const context = ruleContext([{ id: 'P', items: [{ setId: '1', trackId: 'b' }] } as never], NOW)
  const run = (conditions: Rule['conditions'], extra: Partial<Rule> = {}) =>
    evaluateRule(tracks, { match: 'all', conditions, sort: { key: 'title', descending: false }, limit: null, ...extra }, context).map((item) => item.id)

  it('기간, 태그, 목록, 통계 조건을 적용하고 재생할 수 없는 곡은 뺀다', () => {
    expect(run([{ field: 'plays', op: 'min', value: 2, days: 30 }])).toEqual(['a'])
    expect(run([{ field: 'plays', op: 'max', value: 0, days: 0 }])).toEqual(['d'])
    expect(run([{ field: 'played', op: 'not', value: 90 }])).toEqual(['b', 'd'])
    expect(run([{ field: 'tag', op: 'is', value: 'drive' }])).toEqual(['a'])
    expect(run([{ field: 'playlist', op: 'not', value: 'P' }])).toEqual(['a', 'd'])
    expect(run([{ field: 'minutes', op: 'min', value: 5 }])).toEqual(['b'])
    expect(run([{ field: 'skipRate', op: 'max', value: 30 }])).toEqual(['a'])
    expect(run([{ field: 'artist', op: 'is', value: '아이' }, { field: 'minutes', op: 'min', value: 5 }], { match: 'any' })).toEqual(['a', 'b'])
  })

  it('쓰다 만 조건은 무시하고, 조건이 하나도 없으면 비운다', () => {
    expect(run([{ field: 'tag', op: 'is', value: ' ' }])).toEqual([])
    expect(run([{ field: 'tag', op: 'is', value: '' }, { field: 'minutes', op: 'min', value: 5 }])).toEqual(['b'])
    expect(run([{ field: 'minutes', op: 'min', value: 1 }], { sort: { key: 'plays', descending: true }, limit: 2 })).toEqual(['a', 'b'])
  })

  it('값이 없는 곡은 정렬 방향과 관계없이 뒤에 둔다', () => {
    const rows = tracks.map((item) => ({ track: item }))
    expect(sortTracks(rows, { key: 'skipRate', descending: true })[0].track.id).toBe('a')
    expect(sortTracks(rows, { key: 'skipRate', descending: false })[0].track.id).toBe('a')
    expect(sortTracks(rows, { key: 'lastPlayedAt', descending: false }).map((row) => row.track.id)).toEqual(['b', 'a', 'c', 'd'].sort((x, y) => (x === 'b' ? -1 : y === 'b' ? 1 : x === 'd' ? 1 : y === 'd' ? -1 : 0)))
  })
})

describe('창 붙이기', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  const library = { x: 500, y: 400, width: 1000, height: 500 }
  it('화면 끝과 다른 창의 가장자리에 붙는다', () => {
    expect(snap({ x: 9, y: 300, width: 400, height: 160 }, [], area)).toEqual({ x: 0, y: 300 })
    expect(snap({ x: 1530, y: 890, width: 400, height: 160 }, [], area)).toEqual({ x: 1520, y: 880 })
    expect(snap({ x: 508, y: 232, width: 400, height: 160 }, [library], area)).toEqual({ x: 500, y: 240 })
    expect(snap({ x: 600, y: 100, width: 400, height: 160 }, [library], area)).toEqual({ x: 600, y: 100 })
    // 세로로 멀리 떨어진 창의 옆 가장자리에는 끌려가지 않는다.
    expect(snap({ x: 95, y: 20, width: 400, height: 160 }, [library], area)).toEqual({ x: 95, y: 20 })
  })
  it('맞닿은 창만 붙은 것으로 본다', () => {
    expect(isDocked({ x: 500, y: 240, width: 400, height: 160 }, library)).toBe(true)
    expect(isDocked({ x: 500, y: 230, width: 400, height: 160 }, library)).toBe(false)
    expect(isDocked({ x: 50, y: 240, width: 400, height: 160 }, library)).toBe(false)
  })
})

describe('대기열', () => {
  const songs = ['a', 'b', 'c', 'd'].map((id) => track(id))
  const now = (queue: Queue) => queue.current?.track.id
  it('반복 방식에 따라 끝에서 멈추거나 이어간다', () => {
    const queue = new Queue()
    queue.replace(songs, 3)
    expect(queue.next(true)).toBe(false)
    queue.repeat = 'one'
    expect([queue.next(true), now(queue)]).toEqual([true, 'd'])
    expect([queue.next(false), now(queue)]).toEqual([true, 'a'])
    queue.repeat = 'all'
    expect([queue.previous(), now(queue)]).toEqual([true, 'd'])
  })
  it('셔플은 지금 곡부터 모든 곡을 한 번씩 재생하고, 끄면 보이는 순서로 돌아온다', () => {
    const queue = new Queue(() => 0.3)
    queue.replace(songs, 2)
    queue.setShuffle(true)
    const heard = [now(queue)]
    while (queue.next(true)) heard.push(now(queue))
    expect(heard[0]).toBe('c')
    expect([...heard].sort()).toEqual(['a', 'b', 'c', 'd'])
    queue.select(queue.items[1].key)
    queue.setShuffle(false)
    queue.next(true)
    expect(now(queue)).toBe('c')
  })
  it('다음에 넣기, 빼기, 옮기기를 해도 현재 곡을 지킨다', () => {
    const queue = new Queue()
    queue.replace(songs, 1)
    queue.add([track('x')], 'next')
    expect(queue.items.map((item) => item.track.id)).toEqual(['a', 'b', 'x', 'c', 'd'])
    queue.move([queue.items[4].key], queue.items[0].key)
    expect(queue.items.map((item) => item.track.id)).toEqual(['d', 'a', 'b', 'x', 'c'])
    expect(queue.remove([queue.items[0].key])).toBe(false)
    expect(queue.remove([queue.currentKey!])).toBe(true)
    expect(now(queue)).toBe('x')
    expect(queue.remove(queue.items.map((item) => item.key))).toBe(true)
    expect(queue.current).toBeNull()
    queue.add([track('z')], 'last')
    expect(now(queue)).toBe('z')
  })
})

it('시간 표기를 읽고 쓴다', () => {
  expect([parseDuration('3:15'), parseDuration('1:02:03'), parseDuration('조회수 3회')]).toEqual([195_000, 3_723_000, null])
  expect([formatSpan(40_000), formatSpan(720_000), formatSpan(11_520_000), formatSpan(7_200_000)]).toEqual(['40초', '12분', '3시간 12분', '2시간'])
})

describe('창 크기 조절', () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1040 }
  const player = { x: 300, y: 100, width: 420, height: 168 }
  const below = { x: 300, y: 268, width: 420, height: 600 }

  it('끌고 있는 가장자리만 플레이어 끝에 맞춘다', () => {
    expect(snapResize({ ...below, width: 432 }, 'right', [player], screen)).toEqual(below)
    expect(snapResize({ ...below, x: 291, width: 429 }, 'left', [player], screen)).toEqual(below)
    expect(snapResize({ ...below, width: 432, height: 765 }, 'bottom-right', [player], screen)).toEqual({ ...below, height: 772 })
    expect(snapResize({ ...below, width: 432 }, 'bottom', [player], screen)).toEqual({ ...below, width: 432 })
  })

  it('멀거나 떨어져 있으면 그대로 둔다', () => {
    expect(snapResize({ ...below, width: 440 }, 'right', [player], screen)).toEqual({ ...below, width: 440 })
    expect(snapResize({ ...below, y: 400, width: 432 }, 'right', [player], screen)).toEqual({ ...below, y: 400, width: 432 })
  })
})
