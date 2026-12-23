import type { DatabaseSync } from 'node:sqlite'
import type { Track } from '@shared/types'
import { addTrack } from '../library/store'

const COUNT_AFTER_MS = 30_000
/** 소식 사이가 이보다 길면 절전 등으로 멈춘 것이라 들은 시간에 넣지 않는다. */
const MAX_GAP_MS = 2000
const SAVE_EVERY_MS = 10_000

export const countsAsPlay = (listenedMs: number, durationMs: number | null) =>
  listenedMs >= COUNT_AFTER_MS || (durationMs !== null && durationMs > 0 && listenedMs >= durationMs / 2)

interface Current {
  track: Track
  suggested: boolean
  /** 이 재생 때문에 새로 저장한 곡인지 */
  added: boolean
  rowId: number | null
  listenedMs: number
  savedMs: number
  lastTick: number | null
}

/** 실제로 소리가 난 시간을 재서 재생 기록을 남긴다. */
export class PlayRecorder {
  private current: Current | null = null

  constructor(private readonly db: DatabaseSync, private readonly changed: () => void, private readonly now: () => number = Date.now) {}

  start(track: Track, suggested: boolean): void {
    this.current = { track, suggested, added: false, rowId: null, listenedMs: 0, savedMs: 0, lastTick: null }
  }

  tick(): void {
    const { current } = this
    if (!current) return
    const now = this.now()
    if (current.rowId === null) {
      // 추천곡은 실제로 들은 것만 남긴다.
      current.added ||= addTrack(this.db, current.track)
      // 같은 밀리초의 기록이 있으면 무시되므로 실제로 추가됐는지 확인한다.
      const result = this.db.prepare(`INSERT OR IGNORE INTO plays (track_id, started_at, source, suggested) VALUES (?, ?, 'app', ?)`)
        .run(current.track.id, now, Number(current.suggested))
      if (result.changes) {
        current.rowId = Number(result.lastInsertRowid)
        this.changed()
      }
    }
    if (current.lastTick !== null && now - current.lastTick <= MAX_GAP_MS) current.listenedMs += Math.max(0, now - current.lastTick)
    current.lastTick = now
    // 앱이 갑자기 꺼져도 대부분 남도록 중간중간 저장한다.
    if (current.listenedMs - current.savedMs >= SAVE_EVERY_MS) this.save(false)
  }

  hold(): void {
    if (this.current) this.current.lastTick = null
  }

  private save(skipped: boolean): void {
    const { current } = this
    if (!current || current.rowId === null) return
    const counted = countsAsPlay(current.listenedMs, current.track.durationMs)
    this.db.prepare('UPDATE plays SET listened_ms = ?, counted = ?, skipped = ? WHERE id = ?')
      .run(Math.round(current.listenedMs), Number(counted), Number(skipped && !counted), current.rowId)
    current.savedMs = current.listenedMs
  }

  /** switched: 다른 곡으로 넘김. 충분히 듣기 전이면 건너뛴 것으로 센다. */
  finish(reason: 'ended' | 'switched' | 'quit'): void {
    if (!this.current) return
    const recorded = this.current.rowId !== null
    this.save(reason === 'switched')
    this.current = null
    if (recorded) this.changed()
  }

  /** 재생에 실패한 곡은 기록하지 않는다. */
  discard(): void {
    const { current } = this
    if (current?.rowId != null && current.listenedMs < 1000) {
      this.db.prepare('DELETE FROM plays WHERE id = ?').run(current.rowId)
      if (current.added) {
        this.db.prepare(`DELETE FROM tracks WHERE id = ? AND memo = '' AND id NOT IN (SELECT track_id FROM plays
          UNION SELECT track_id FROM playlist_items UNION SELECT track_id FROM track_tags)`).run(current.track.id)
      }
      this.changed()
    } else this.save(false)
    this.current = null
  }
}
