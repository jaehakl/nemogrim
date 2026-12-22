import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../src/shared/types'
import { openDatabase } from '../../src/main/db/database'
import { LibraryStore } from '../../src/main/library/store'
import type { BackendEvent, PlayerBackend } from '../../src/main/player/backend'
import { PlayerController } from '../../src/main/player/controller'
import { queryStats } from '../../src/main/stats/queries'
import { countsAsPlay, PlayRecorder } from '../../src/main/stats/recorder'
import { importTakeout } from '../../src/main/stats/takeout'

let db: DatabaseSync
let store: LibraryStore
const START = new Date(2026, 11, 20, 9, 30).getTime()
const songs: Track[] = ['a', 'b', 'c'].map((id) => ({ id, title: id, artists: [id === 'c' ? 'X' : 'Y'], album: '앨범', durationMs: 100_000, thumb: null, available: true }))
const plays = () => db.prepare('SELECT track_id, listened_ms, counted, skipped FROM plays ORDER BY id').all().map((row) => Object.values(row))

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  db = openDatabase(':memory:')
  store = new LibraryStore(db)
  store.saveTracks(songs)
})
afterEach(() => {
  vi.useRealTimers()
  db.close()
})

class Backend implements PlayerBackend {
  emit!: (event: BackendEvent) => void
  loads: string[] = []
  load = vi.fn((_load: number, track: Track) => void this.loads.push(track.id))
  play = vi.fn()
  pause = vi.fn()
  seek = vi.fn()
  setVolume = vi.fn()
  setSpectrum = vi.fn()
  listen(listener: (event: BackendEvent) => void) { this.emit = listener }
}

function setup() {
  const backend = new Backend()
  const errors: string[] = []
  const player = new PlayerController(backend, new PlayRecorder(db, () => {}), { state: () => {}, progress: () => {}, spectrum: () => {}, error: (message) => errors.push(message), save: () => {} }, null)
  const listen = (ms: number, load = backend.load.mock.lastCall![0]) => {
    for (let at = 0; at <= ms; at += 250) {
      backend.emit({ type: 'time', load, positionMs: at, durationMs: 100_000, playing: true, buffering: false })
      if (at < ms) vi.advanceTimersByTime(250)
    }
  }
  return { backend, player, errors, listen }
}

describe('재생', () => {
  it('곡이 끝나면 앱 대기열의 다음 곡으로 넘어가고 끝에서 멈춘다', () => {
    const { backend, player, listen } = setup()
    player.playTracks(songs, 1)
    listen(1000)
    expect(player.state.status).toBe('playing')
    backend.emit({ type: 'ended', load: 1 })
    expect(backend.loads).toEqual(['b', 'c'])
    // 앞 곡의 늦은 소식은 무시한다.
    backend.emit({ type: 'ended', load: 1 })
    expect(backend.loads).toHaveLength(2)
    listen(1000)
    backend.emit({ type: 'ended', load: 2 })
    expect([player.state.status, backend.loads.length]).toEqual(['stopped', 2])
  })

  it('들은 시간을 재서 재생, 건너뜀, 일시정지를 구분한다', () => {
    const { backend, player, listen } = setup()
    player.playTracks(songs, 0)
    listen(20_000)
    player.pause()
    vi.advanceTimersByTime(600_000)
    backend.emit({ type: 'time', load: 1, positionMs: 20_000, durationMs: 100_000, playing: false, buffering: false })
    player.play()
    listen(15_000)
    player.next()
    listen(5000)
    player.next()
    listen(1000)
    player.shutdown()
    expect(plays()).toEqual([['a', 35_000, 1, 0], ['b', 5000, 0, 1], ['c', 1000, 0, 0]])
    expect([countsAsPlay(20_000, 40_000), countsAsPlay(20_000, 41_000), countsAsPlay(30_000, null)]).toEqual([true, false, true])
  })

  it('재생하지 못한 곡은 넘기고, 계속 실패하면 멈춘다', () => {
    const { backend, player, errors } = setup()
    player.setRepeat('all')
    player.playTracks(songs, 0)
    backend.emit({ type: 'error', load: 1, message: '재생할 수 없는 곡입니다' })
    expect(backend.loads).toEqual(['a', 'b'])
    vi.advanceTimersByTime(26_000)
    backend.emit({ type: 'error', load: 3, message: '오류' })
    expect([player.state.status, errors.length, backend.loads.length, plays()]).toEqual(['stopped', 3, 3, []])
  })

  it('3초 넘게 들은 뒤의 이전 곡은 처음으로 돌아간다', () => {
    const { backend, player, listen } = setup()
    player.playTracks(songs, 1)
    listen(4000)
    player.previous()
    expect(backend.seek).toHaveBeenCalledWith(0)
    player.previous()
    expect(backend.loads).toEqual(['b', 'a'])
  })
})

describe('통계', () => {
  const add = (id: string, at: number, listened: number, counted = 1, skipped = 0) =>
    db.prepare(`INSERT INTO plays (track_id, started_at, listened_ms, counted, skipped, source) VALUES (?, ?, ?, ?, ?, 'app')`).run(id, at, listened, counted, skipped)
  const DAY = 86_400_000

  it('기간별 합계, 순위, 시간대, 빈 날짜를 계산한다', () => {
    add('a', START, 60_000)
    add('a', START - DAY, 60_000)
    add('c', START - DAY + 3_600_000, 90_000)
    add('b', START, 3000, 0, 1)
    add('b', START + 1, 3000, 0, 1)
    add('c', START - 100 * DAY, 90_000)
    const week = queryStats(db, 7, START + 1000)
    expect(week).toMatchObject({ plays: 3, listenedMs: 216_000, tracks: 2, skipRate: 0.4, timelineUnit: 'day', importedPlays: 0 })
    expect(week.timeline.map((item) => item.plays)).toEqual([0, 0, 0, 0, 0, 2, 1])
    expect(week.topTracks.map((item) => [item.id, item.plays])).toEqual([['a', 2], ['c', 1]])
    expect(week.topArtists.map((item) => item.name)).toEqual(['Y', 'X'])
    expect(week.hours[new Date(START).getDay()][9]).toBe(1)
    expect(week.mostSkipped).toEqual([{ id: 'b', name: 'b', detail: 'Y', starts: 2, skips: 2 }])
    const all = queryStats(db, null, START + 1000)
    expect([all.plays, all.timelineUnit, all.timeline.length]).toEqual([4, 'month', 4])
    expect(queryStats(db, 30, START + 400 * DAY)).toMatchObject({ plays: 0, skipRate: null })
  })

  it('Takeout 기록에서 음악만 넣고 다시 가져와도 겹치지 않는다', () => {
    const time = new Date(START).toISOString()
    const entry = (extra: object) => ({ header: 'YouTube Music', title: '새 노래 을(를) 시청함', titleUrl: 'https://music.youtube.com/watch?v=abcdefghijk', time, subtitles: [{ name: '가수 - Topic' }], ...extra })
    const text = JSON.stringify([entry({}), entry({ header: 'YouTube' }), entry({ titleUrl: undefined }), entry({ title: 'Watched Song', titleUrl: 'https://www.youtube.com/watch?v=ABCDEFGHIJK' })])
    expect(importTakeout(db, `\uFEFF${text}`)).toEqual({ added: 2, duplicates: 0, ignored: 2 })
    expect(importTakeout(db, text)).toEqual({ added: 0, duplicates: 2, ignored: 2 })
    const track = store.library().tracks.find((item) => item.id === 'abcdefghijk')!
    expect(track).toMatchObject({ title: '새 노래', artists: ['가수'], playedAt: [START], starts: 0, listenedMs: 0 })
    expect(queryStats(db, null, START + 1000)).toMatchObject({ plays: 2, importedPlays: 2, listenedMs: 0, skipRate: null })
    expect(() => importTakeout(db, '<html>')).toThrow('JSON')
  })
})
