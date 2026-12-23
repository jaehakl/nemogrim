import type { Condition, LibraryTrack, Playlist, Rule, Sort, SortKey } from './types'

const DAY = 86_400_000

export interface RuleContext {
  now: number
  /** 목록 ID별로 들어 있는 곡 */
  members: ReadonlyMap<string, ReadonlySet<string>>
}

export const ruleContext = (playlists: Playlist[], now = Date.now()): RuleContext => ({
  now, members: new Map(playlists.map((playlist) => [playlist.id, new Set(playlist.items.map((item) => item.trackId))])),
})

export const skipRate = (track: LibraryTrack) => (track.starts ? track.skips / track.starts : null)
export const lastPlayedAt = (track: LibraryTrack) => track.playedAt.at(-1) ?? null

export function playsSince(track: LibraryTrack, since: number): number {
  let count = 0
  for (let index = track.playedAt.length - 1; index >= 0 && track.playedAt[index] >= since; index -= 1) count += 1
  return count
}

const contains = (value: string, query: string) => value.toLocaleLowerCase('ko').includes(query.trim().toLocaleLowerCase('ko'))
const compare = (value: number, op: 'min' | 'max', limit: number) => (op === 'min' ? value >= limit : value <= limit)

function matches(track: LibraryTrack, condition: Condition, context: RuleContext): boolean {
  switch (condition.field) {
    case 'tag': return track.tags.some((tag) => tag.toLocaleLowerCase('ko') === condition.value.trim().toLocaleLowerCase('ko')) === (condition.op === 'is')
    case 'title': return contains(track.title, condition.value) === (condition.op === 'is')
    case 'artist': return track.artists.some((artist) => contains(artist, condition.value)) === (condition.op === 'is')
    case 'album': return contains(track.album ?? '', condition.value) === (condition.op === 'is')
    case 'playlist': return Boolean(context.members.get(condition.value)?.has(track.id)) === (condition.op === 'is')
    case 'minutes': return track.durationMs !== null && compare(track.durationMs / 60_000, condition.op, condition.value)
    case 'plays': return compare(condition.days ? playsSince(track, context.now - condition.days * DAY) : track.playedAt.length, condition.op, condition.value)
    case 'played': return (playsSince(track, context.now - condition.value * DAY) > 0) === (condition.op === 'is')
    case 'skipRate': {
      const rate = skipRate(track)
      return rate !== null && compare(rate * 100, condition.op, condition.value)
    }
  }
}

/** 값을 아직 쓰지 않은 조건은 없는 것으로 본다. */
export const isComplete = (condition: Condition) =>
  typeof condition.value === 'string' ? condition.value.trim() !== '' : Number.isFinite(condition.value)

export function matchesAll(track: LibraryTrack, match: Rule['match'], conditions: Condition[], context: RuleContext): boolean {
  const active = conditions.filter(isComplete)
  if (!active.length) return true
  return match === 'all'
    ? active.every((condition) => matches(track, condition, context))
    : active.some((condition) => matches(track, condition, context))
}

const VALUES: Record<Exclude<SortKey, 'position'>, (track: LibraryTrack) => string | number | null> = {
  title: (track) => track.title,
  artist: (track) => track.artists.join(', ') || null,
  album: (track) => track.album,
  durationMs: (track) => track.durationMs,
  plays: (track) => track.playedAt.length,
  lastPlayedAt,
  listenedMs: (track) => track.listenedMs,
  skipRate,
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })

/** 값이 없는 곡은 방향과 관계없이 뒤로 보내고, 값이 같으면 원래 순서를 지킨다. */
export function sortTracks<T extends { track: LibraryTrack }>(rows: T[], sort: Sort): T[] {
  if (sort.key === 'position') return sort.descending ? [...rows].reverse() : rows
  const value = VALUES[sort.key]
  const direction = sort.descending ? -1 : 1
  return rows.map((row) => ({ row, value: value(row.track) })).sort((a, b) => {
    if (a.value === null || b.value === null) return a.value === b.value ? 0 : a.value === null ? 1 : -1
    return direction * (typeof a.value === 'string' ? collator.compare(a.value, b.value as string) : a.value - (b.value as number))
  }).map(({ row }) => row)
}

export function evaluateRule(tracks: LibraryTrack[], rule: Rule, context: RuleContext): LibraryTrack[] {
  // 조건이 하나도 완성되지 않은 규칙이 보관함 전체를 뜻하지 않게 한다.
  if (!rule.conditions.some(isComplete)) return []
  const rows = tracks.filter((track) => track.available && !track.suggestedOnly && matchesAll(track, rule.match, rule.conditions, context)).map((track) => ({ track }))
  const sorted = sortTracks(rows, rule.sort).map(({ track }) => track)
  return rule.limit ? sorted.slice(0, rule.limit) : sorted
}
