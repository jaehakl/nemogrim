import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Ranked, Stats } from '@shared/types'

const DAY = 86_400_000
const TOP = 20
const FORGOTTEN_DAYS = 90
/** 날짜별 막대가 읽히는 최대 기간. 더 길면 달로 묶는다. */
const MAX_DAILY = 92

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const pad2 = (value: number) => String(value).padStart(2, '0')
const dayLabel = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
const monthLabel = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`

/** days가 null이면 전체 기간. 기간은 오늘을 포함한 달력 날짜로 센다. */
export function queryStats(db: DatabaseSync, days: number | null, now = Date.now()): Stats {
  const all = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).all(...values) as Row[]
  const today = new Date(now)
  const from = days === null ? 0 : new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1).getTime()
  const plays = all(`SELECT plays.*, tracks.title, tracks.artists, tracks.album FROM plays JOIN tracks ON tracks.id = track_id
    WHERE started_at >= ? ORDER BY started_at`, from)

  const groups = { track: new Map<string, Ranked>(), artist: new Map<string, Ranked>(), album: new Map<string, Ranked>() }
  const count = (group: Map<string, Ranked>, id: string, name: string, detail: string, row: Row) => {
    const entry = group.get(id) ?? { id, name, detail, plays: 0, listenedMs: 0 }
    entry.plays += row.counted
    entry.listenedMs += row.listened_ms
    group.set(id, entry)
  }
  const hours = Array.from({ length: 7 }, () => new Array<number>(24).fill(0))
  const skips = new Map<string, Stats['mostSkipped'][number]>()
  const buckets = new Map<string, { plays: number; listenedMs: number }>()
  const first = plays.length ? new Date(plays[0].started_at) : today
  const start = days === null ? first : new Date(from)
  const unit = (now - start.getTime()) / DAY > MAX_DAILY ? 'month' : 'day'
  const label = unit === 'day' ? dayLabel : monthLabel
  // 듣지 않은 날도 빈칸으로 보이도록 모든 구간을 먼저 만든다.
  for (const date = new Date(start.getFullYear(), start.getMonth(), unit === 'day' ? start.getDate() : 1); date.getTime() <= now;
    unit === 'day' ? date.setDate(date.getDate() + 1) : date.setMonth(date.getMonth() + 1)) {
    buckets.set(label(date), { plays: 0, listenedMs: 0 })
  }

  const totals = { plays: 0, listenedMs: 0, starts: 0, skips: 0, imported: 0 }
  const heard = new Set<string>()
  for (const row of plays) {
    const artists = JSON.parse(row.artists) as string[]
    const date = new Date(row.started_at)
    totals.plays += row.counted
    totals.listenedMs += row.listened_ms
    if (row.source === 'app') {
      totals.starts += 1
      totals.skips += row.skipped
      const skipped = skips.get(row.track_id) ?? { id: row.track_id, name: row.title, detail: artists.join(', '), starts: 0, skips: 0 }
      skipped.starts += 1
      skipped.skips += row.skipped
      skips.set(row.track_id, skipped)
    } else totals.imported += row.counted
    const bucket = buckets.get(label(date))
    if (bucket) {
      bucket.plays += row.counted
      bucket.listenedMs += row.listened_ms
    }
    if (!row.counted) continue
    heard.add(row.track_id)
    hours[date.getDay()][date.getHours()] += 1
    count(groups.track, row.track_id, row.title, artists.join(', '), row)
    for (const artist of artists) count(groups.artist, artist, artist, '', row)
    if (row.album) count(groups.album, `${row.album}|${artists[0] ?? ''}`, row.album, artists.join(', '), row)
  }
  const top = (group: Map<string, Ranked>) => [...group.values()]
    .sort((a, b) => b.plays - a.plays || b.listenedMs - a.listenedMs || a.name.localeCompare(b.name, 'ko')).slice(0, TOP)

  return {
    plays: totals.plays, listenedMs: totals.listenedMs, tracks: heard.size, importedPlays: totals.imported,
    skipRate: totals.starts ? totals.skips / totals.starts : null,
    topTracks: top(groups.track), topArtists: top(groups.artist), topAlbums: top(groups.album),
    timeline: [...buckets].map(([name, value]) => ({ label: name, ...value })), timelineUnit: unit, hours,
    forgotten: all(`SELECT tracks.id, title, artists, COUNT(*) AS plays, MAX(started_at) AS last FROM plays JOIN tracks ON tracks.id = track_id
      WHERE counted = 1 AND available = 1 GROUP BY tracks.id HAVING plays >= 3 AND last < ? ORDER BY plays DESC, last LIMIT ?`, now - FORGOTTEN_DAYS * DAY, TOP)
      .map((row) => ({ id: row.id, name: row.title, detail: (JSON.parse(row.artists) as string[]).join(', '), plays: row.plays, lastPlayedAt: row.last })),
    mostSkipped: [...skips.values()].filter((item) => item.skips >= 2).sort((a, b) => b.skips / b.starts - a.skips / a.starts || b.skips - a.skips).slice(0, TOP),
  }
}
