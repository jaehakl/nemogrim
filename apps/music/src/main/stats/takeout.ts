import type { DatabaseSync } from 'node:sqlite'
import type { TakeoutResult } from '@shared/types'
import { transaction } from '../db/database'

interface Activity {
  header?: string
  title?: string
  titleUrl?: string
  time?: string
  subtitles?: { name?: string }[]
}

const VIDEO_ID = /[?&]v=([\w-]{11})(?:&|$)/

/** `노래 제목 을(를) 시청함`, `Watched 노래 제목`에서 제목만 남긴다. */
const cleanTitle = (title: string) => title.replace(/^Watched\s+/, '').replace(/\s*(?:을\(를\)|을|를)\s*시청(?:함|했습니다)\.?$/, '').trim()

/** Google Takeout의 시청 기록(JSON)에서 유튜브 뮤직으로 들은 것만 넣는다. 다시 가져와도 겹치지 않는다. */
export function importTakeout(db: DatabaseSync, text: string): TakeoutResult {
  let entries: Activity[]
  try {
    entries = JSON.parse(text.replace(/^\uFEFF/, '')) as Activity[]
  } catch {
    throw new Error('JSON 파일이 아닙니다. Takeout에서 시청 기록 형식을 HTML 대신 JSON으로 선택하세요.')
  }
  if (!Array.isArray(entries)) throw new Error('시청 기록 파일이 아닙니다')
  const result: TakeoutResult = { added: 0, duplicates: 0, ignored: 0 }
  transaction(db, () => {
    const track = db.prepare('INSERT INTO tracks (id, title, artists) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING')
    // 앱에서 직접 재생한 기록과 1분 안에 겹치면 같은 재생이다.
    const same = db.prepare(`SELECT 1 FROM plays WHERE track_id = ? AND (started_at = ? OR (source = 'app' AND ABS(started_at - ?) < 60000)) LIMIT 1`)
    const play = db.prepare(`INSERT INTO plays (track_id, started_at, counted, source) VALUES (?, ?, 1, 'takeout')`)
    for (const entry of entries) {
      const id = VIDEO_ID.exec(entry?.titleUrl ?? '')?.[1]
      const time = Date.parse(entry?.time ?? '')
      if (entry?.header !== 'YouTube Music' || !id || !Number.isFinite(time)) {
        result.ignored += 1
        continue
      }
      if (same.get(id, time, time)) {
        result.duplicates += 1
        continue
      }
      const artist = entry.subtitles?.[0]?.name?.replace(/ - Topic$/, '').trim()
      track.run(id, cleanTitle(entry.title ?? '') || id, JSON.stringify(artist ? [artist] : []))
      play.run(id, time)
      result.added += 1
    }
  })
  return result
}
