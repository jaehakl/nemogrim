import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../src/shared/types'
import { openDatabase } from '../../src/main/db/database'
import { LibraryStore } from '../../src/main/library/store'
import type { BackendEvent, PlayerBackend } from '../../src/main/player/backend'
import { PlayerController, type SavedPlayer } from '../../src/main/player/controller'
import { queryStats } from '../../src/main/stats/queries'
import { countsAsPlay, PlayRecorder } from '../../src/main/stats/recorder'
import type { UpNext, UpNextRequest } from '../../src/main/youtube/api'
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

function setup(recommend: (request: UpNextRequest) => Promise<UpNext> = async () => { throw new Error('추천을 부르면 안 된다') }, saved: SavedPlayer | null = null) {
  const kept: { value: SavedPlayer | null } = { value: null }
  const backend = new Backend()
  const errors: string[] = []
  const player = new PlayerController(backend, new PlayRecorder(db, () => {}), { state: () => {}, progress: () => {}, spectrum: () => {}, error: (message) => errors.push(message), save: (value) => void (kept.value = structuredClone(value)) }, recommend, saved)
  const listen = (ms: number, load = backend.load.mock.lastCall![0]) => {
    for (let at = 0; at <= ms; at += 250) {
      backend.emit({ type: 'time', load, positionMs: at, durationMs: 100_000, playing: true, buffering: false })
      if (at < ms) vi.advanceTimersByTime(250)
    }
  }
  const end = () => backend.emit({ type: 'ended', load: backend.load.mock.lastCall![0] })
  const ids = () => player.state.queue.map((item) => item.track.id).join(' ')
  return { backend, player, errors, listen, end, ids, kept }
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

describe('추천 이어 듣기', () => {
  const rec = (id: string): Track => ({ ...songs[0], id, title: id })
  const flush = () => vi.advanceTimersByTimeAsync(0)
  /** 요청마다 새 곡 두 개를 준다. */
  const source = () => {
    let page = 0
    return vi.fn(async (_request: UpNextRequest): Promise<UpNext> => {
      page += 1
      return { tracks: [rec(`r${page}1`), rec('a'), { ...rec(`x${page}`), available: false }, rec(`r${page}2`)], next: `token${page}` }
    })
  }

  it('켜면 마지막 곡을 기준으로 미리 받아 대기열이 끝난 뒤 이어 간다', async () => {
    const ask = source()
    const { backend, player, listen, end, ids } = setup(ask)
    player.playTracks(songs, 2)
    expect(ask).not.toHaveBeenCalled()
    player.setAutoplay(true)
    await flush()
    // 이미 있는 곡과 재생할 수 없는 곡은 뺀다.
    expect([ask.mock.calls[0][0], ids()]).toEqual([{ videoId: 'c' }, 'a b c r11 r12'])
    listen(1000)
    end()
    await flush()
    expect(backend.loads).toEqual(['c', 'r11'])
    expect([ask.mock.calls[1][0], ids()]).toEqual([{ next: 'token1' }, 'a b c r11 r12 r21 r22'])
    // 들은 추천곡만 저장하고, 추천으로 들었다고 남긴다.
    listen(40_000)
    const tracks = store.library().tracks
    expect(tracks.map((track) => track.id)).toEqual(['a', 'b', 'c', 'r11'])
    expect(tracks.find((track) => track.id === 'r11')).toMatchObject({ suggestedOnly: true, suggestedAt: expect.any(Number) })
    expect(tracks.find((track) => track.id === 'c')).toMatchObject({ suggestedOnly: false, suggestedAt: null })
  })

  it('끄면 아직 듣지 않은 추천곡을 빼고, 늦게 온 추천도 버린다', async () => {
    const { player, ids } = setup(source())
    player.setAutoplay(true)
    player.playTracks(songs, 2)
    await flush()
    player.setAutoplay(false)
    expect(ids()).toBe('a b c')
    player.setAutoplay(true)
    player.setAutoplay(false)
    await flush()
    expect(ids()).toBe('a b c')
    player.setAutoplay(true)
    player.playTracks([songs[0]], 0)
    player.playTracks([songs[1]], 0)
    await flush()
    // 앞서 틀던 목록의 추천은 섞이지 않는다.
    expect(ids()).toMatch(/^b r\d1 a r\d2$/)
  })

  it('반복 중에는 추천을 받지 않는다', async () => {
    const ask = source()
    const { backend, player, listen, end } = setup(ask)
    player.setRepeat('all')
    player.setAutoplay(true)
    player.playTracks(songs, 2)
    listen(1000)
    end()
    await flush()
    expect([ask.mock.calls.length, backend.loads]).toEqual([0, ['c', 'a']])
  })

  it('추천이 늦으면 기다렸다가 잇고, 실패하면 알리고 멈춘다', async () => {
    let answer!: { resolve: (page: UpNext) => void; reject: (error: Error) => void }
    const { backend, player, errors, listen, end } = setup(() => new Promise((resolve, reject) => { answer = { resolve, reject } }))
    player.setAutoplay(true)
    player.playTracks([songs[0]], 0)
    listen(1000)
    end()
    expect(player.state.status).toBe('loading')
    answer.resolve({ tracks: [rec('r1')], next: null })
    await flush()
    expect(backend.loads).toEqual(['a', 'r1'])
    listen(1000)
    answer.reject(new Error('끊김'))
    await flush()
    // 미리 받다가 실패한 것은 알리지 않고 곡이 끝날 때 다시 시도한다.
    expect(errors).toEqual([])
    end()
    answer.reject(new Error('끊김'))
    await flush()
    expect([player.state.status, errors]).toEqual(['stopped', ['추천곡을 이어서 재생하지 못했습니다: 끊김']])
  })

  it('기다리는 동안 멈추거나 끄면 바로 정지하고, 답이 없으면 포기한다', async () => {
    const { player, errors, listen, end } = setup(() => new Promise(() => {}))
    for (const stop of [() => player.pause(), () => player.setAutoplay(false)]) {
      player.setAutoplay(true)
      player.playTracks([songs[0]], 0)
      listen(1000)
      end()
      expect(player.state.status).toBe('loading')
      stop()
      expect(player.state.status).toBe('stopped')
    }
    player.setAutoplay(true)
    player.playTracks([songs[0]], 0)
    listen(1000)
    end()
    await vi.advanceTimersByTimeAsync(26_000)
    expect([player.state.status, errors.length]).toEqual(['stopped', 1])
  })

  it('고른 믹스는 이어 듣기를 꺼 두어도 이어지고, 직접 넣은 곡이 먼저 나온다', async () => {
    const ask = source()
    const { backend, player, listen, ids } = setup(ask)
    player.playTracks([songs[0]], 0)
    listen(1000)
    player.playStation({ tracks: [rec('a'), rec('m1'), rec('m2')], next: 'mix' }, songs[0])
    await flush()
    // 듣고 있던 곡에서 시작하면 끊지 않는다.
    expect([backend.loads, ask.mock.calls[0][0], ids()]).toEqual([['a'], { next: 'mix' }, 'a m1 m2 r11 r12'])
    expect(player.state.queue.map((item) => item.suggested)).toEqual([false, true, true, true, true])
    player.enqueue([songs[1]], 'last')
    expect(ids()).toBe('a b m1 m2 r11 r12')
    player.setShuffle(true)
    player.next()
    player.next()
    expect(backend.loads).toEqual(['a', 'b', 'm1'])
  })

  it('다시 켠 뒤 이어받는 값이 만료되었으면 마지막 곡으로 다시 찾는다', async () => {
    const first = setup(source())
    first.player.playStation({ tracks: [rec('m1'), rec('m2')], next: 'old' }, null)
    await flush()
    const ask = vi.fn(async (request: UpNextRequest): Promise<UpNext> => {
      if ('next' in request) throw new Error('만료')
      return { tracks: [rec('n1')], next: null }
    })
    const { player, ids } = setup(ask, first.kept.value)
    player.play()
    await flush()
    expect([ask.mock.calls.map(([request]) => request), ids()]).toEqual([[{ next: 'token1' }, { videoId: 'r12' }], 'm1 m2 r11 a r12 n1'])
  })

  it('추천 기능이 생기기 전의 설정도 읽는다', () => {
    const { player } = setup(undefined, { tracks: songs, index: 1, volume: 50, shuffle: false, repeat: 'off' })
    expect(player.state).toMatchObject({ autoplay: false, volume: 50 })
    expect(player.state.queue.every((item) => !item.suggested && !item.auto)).toBe(true)
  })

  it('재생하지 못한 추천곡은 저장하지 않는다', async () => {
    const { backend, player } = setup(source())
    player.playStation({ tracks: [rec('m1'), rec('m2')], next: null }, null)
    backend.emit({ type: 'time', load: 1, positionMs: 0, durationMs: 100_000, playing: true, buffering: false })
    expect(store.tracks(['m1'])).toHaveLength(1)
    backend.emit({ type: 'error', load: 1, message: '오류' })
    expect([store.tracks(['m1']), plays()]).toEqual([[], []])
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
