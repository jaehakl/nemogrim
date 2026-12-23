import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Entry, Folder, Library, LibraryTrack, Playlist, Rule, SmartPlaylist, Track } from '@shared/types'
import { transaction } from '../db/database'
import type { RemoteContent, RemotePlaylist } from '../youtube/api'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** 편집을 되돌리는 데 필요한 정보. 곡 배열은 순서대로 적은 videoId다. */
export type JournalChange =
  | { type: 'content'; lists: { id: string; before: string[]; after: string[] }[] }
  | { type: 'rename'; id: string; before: string; after: string }
  | { type: 'create'; id: string; after: string[] }
  | { type: 'delete'; title: string; folderId: number | null; tracks: string[]; smartId: number | null }

const JOURNAL_LIMIT = 50
const NEW_LIST_GRACE_MS = 60_000
const placeholders = (values: unknown[]) => values.map(() => '?').join(', ')

export const normalizeTag = (value: string) => value.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim() || null

function requireTitle(value: string): string {
  const title = value.trim()
  if (!title) throw new Error('제목을 입력하세요')
  return title.slice(0, 150)
}

/** 처음 보는 곡이면 저장하고 true를 돌려준다. */
export function addTrack(db: DatabaseSync, track: Track): boolean {
  return db.prepare('INSERT OR IGNORE INTO tracks (id, title, artists, album, duration_ms, thumb, available) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(track.id, track.title, JSON.stringify(track.artists), track.album, track.durationMs, track.thumb, Number(track.available)).changes > 0
}

export class LibraryStore {
  constructor(readonly db: DatabaseSync) {}

  private all = (sql: string, ...values: SQLInputValue[]) => this.db.prepare(sql).all(...values) as Row[]
  private get = (sql: string, ...values: SQLInputValue[]) => this.db.prepare(sql).get(...values) as Row | undefined
  private run = (sql: string, ...values: SQLInputValue[]) => this.db.prepare(sql).run(...values)

  // ---- 읽기 ----

  library(): Library {
    const tags = this.group('SELECT track_id, name FROM track_tags JOIN tags ON tags.id = tag_id ORDER BY name', (row) => row.name as string)
    const plays = this.group('SELECT track_id, started_at FROM plays WHERE counted = 1 ORDER BY started_at', (row) => row.started_at as number)
    const totals = new Map(this.all(`SELECT track_id, SUM(listened_ms) AS listened, SUM(source = 'app') AS starts, SUM(skipped) AS skips,
      MIN(started_at) AS first, MAX(started_at) AS last,
      MIN(CASE WHEN suggested THEN started_at END) AS first_suggested, MAX(CASE WHEN suggested THEN started_at END) AS last_suggested
      FROM plays GROUP BY track_id`).map((row) => [row.track_id as string, row]))
    const kept = new Set(this.all('SELECT track_id FROM playlist_items UNION SELECT track_id FROM track_tags').map((row) => row.track_id as string))
    const tracks = this.all('SELECT * FROM tracks ORDER BY title').map((row): LibraryTrack => {
      const total = totals.get(row.id)
      return {
        ...toTrack(row), memo: row.memo, tags: tags.get(row.id) ?? [], playedAt: plays.get(row.id) ?? [],
        listenedMs: total?.listened ?? 0, starts: total?.starts ?? 0, skips: total?.skips ?? 0,
        lastStartedAt: total?.last ?? null, suggestedAt: total?.last_suggested ?? null,
        suggestedOnly: total !== undefined && total.first === total.first_suggested && !row.memo && !kept.has(row.id),
      }
    })
    return {
      tracks, playlists: this.playlists(), smart: this.smartPlaylists(),
      folders: this.all('SELECT id, title FROM folders ORDER BY title COLLATE NOCASE') as Folder[],
      undo: (this.get('SELECT label FROM edit_journal ORDER BY id DESC LIMIT 1')?.label as string | undefined) ?? null,
    }
  }

  private group<T>(sql: string, value: (row: Row) => T): Map<string, T[]> {
    const result = new Map<string, T[]>()
    for (const row of this.all(sql)) {
      const list = result.get(row.track_id)
      if (list) list.push(value(row))
      else result.set(row.track_id, [value(row)])
    }
    return result
  }

  playlists(): Playlist[] {
    const items = new Map<string, Entry[]>()
    for (const row of this.all('SELECT * FROM playlist_items ORDER BY playlist_id, position')) {
      const list = items.get(row.playlist_id) ?? []
      list.push({ setId: row.set_video_id, trackId: row.track_id })
      items.set(row.playlist_id, list)
    }
    return this.all('SELECT * FROM playlists ORDER BY position').map((row) => ({
      id: row.id, title: row.title, kind: row.kind, editable: Boolean(row.editable), reorderable: Boolean(row.reorderable),
      folderId: row.folder_id, thumb: row.thumb, syncedAt: row.synced_at, items: items.get(row.id) ?? [],
    }))
  }

  playlist(id: string): Playlist {
    const playlist = this.playlists().find((item) => item.id === id)
    if (!playlist) throw new Error('재생목록을 찾을 수 없습니다')
    return playlist
  }

  smartPlaylists(): SmartPlaylist[] {
    return this.all('SELECT * FROM smart_playlists ORDER BY title COLLATE NOCASE').map((row) => ({
      id: row.id, title: row.title, folderId: row.folder_id, rule: JSON.parse(row.rule) as Rule, linkedId: row.linked_id,
    }))
  }

  smart(id: number): SmartPlaylist {
    const smart = this.smartPlaylists().find((item) => item.id === id)
    if (!smart) throw new Error('자동 목록을 찾을 수 없습니다')
    return smart
  }

  /** 요청한 순서대로 돌려준다. 모르는 곡은 빠진다. */
  tracks(ids: string[]): Track[] {
    const statement = this.db.prepare('SELECT * FROM tracks WHERE id = ?')
    return ids.flatMap((id) => {
      const row = statement.get(id) as Row | undefined
      return row ? [toTrack(row)] : []
    })
  }

  // ---- 동기화 ----

  private writeTracks(tracks: Track[]): void {
    const statement = this.db.prepare(`INSERT INTO tracks (id, title, artists, album, duration_ms, thumb, available)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title,
      artists = CASE WHEN excluded.artists = '[]' THEN artists ELSE excluded.artists END,
      album = COALESCE(excluded.album, album), duration_ms = COALESCE(excluded.duration_ms, duration_ms),
      thumb = COALESCE(excluded.thumb, thumb), available = excluded.available`)
    for (const track of tracks) {
      statement.run(track.id, track.title, JSON.stringify(track.artists), track.album, track.durationMs, track.thumb, Number(track.available))
    }
  }

  saveTracks(tracks: Track[]): void {
    transaction(this.db, () => this.writeTracks(tracks))
  }

  /** 계정의 목록 구성을 맞춘다. 폴더 지정은 유지하고, 계정에서 사라진 목록만 지운다. */
  savePlaylists(remote: RemotePlaylist[]): void {
    transaction(this.db, () => {
      const statement = this.db.prepare(`INSERT INTO playlists (id, position, title, kind, editable, thumb) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET position = excluded.position, title = excluded.title, editable = excluded.editable, thumb = excluded.thumb`)
      remote.forEach((item, index) => statement.run(item.id, index, item.title, item.kind, Number(item.editable), item.thumb))
      const ids = remote.map((item) => item.id)
      // 방금 만든 목록은 보관함 응답에 늦게 나타날 수 있어 잠시 남겨 둔다.
      this.run(`DELETE FROM playlists WHERE id NOT IN (${placeholders(ids)}) AND COALESCE(synced_at, 0) < ?`, ...ids, Date.now() - NEW_LIST_GRACE_MS)
      this.run('UPDATE smart_playlists SET linked_id = NULL WHERE linked_id NOT IN (SELECT id FROM playlists)')
    })
  }

  addPlaylist(id: string, title: string, folderId: number | null = null): void {
    this.run(`INSERT INTO playlists (id, position, title, kind, editable, reorderable, folder_id, synced_at)
      VALUES (?, (SELECT COALESCE(MIN(position), 0) - 1 FROM playlists WHERE kind = 'account'), ?, 'account', 1, 1, ?, ?)`,
    id, title, folderId, Date.now())
  }

  removePlaylist(id: string): void {
    transaction(this.db, () => {
      this.run('DELETE FROM playlists WHERE id = ?', id)
      this.run('UPDATE smart_playlists SET linked_id = NULL WHERE linked_id = ?', id)
    })
  }

  renamePlaylist(id: string, title: string): void {
    this.run('UPDATE playlists SET title = ? WHERE id = ?', requireTitle(title), id)
  }

  saveContent(id: string, content: RemoteContent): void {
    transaction(this.db, () => {
      this.writeTracks(content.entries.map((entry) => entry.track))
      this.run('DELETE FROM playlist_items WHERE playlist_id = ?', id)
      const statement = this.db.prepare('INSERT INTO playlist_items (playlist_id, position, set_video_id, track_id) VALUES (?, ?, ?, ?)')
      content.entries.forEach((entry, index) => statement.run(id, index, entry.setId, entry.track.id))
      this.run('UPDATE playlists SET synced_at = ?, reorderable = ? WHERE id = ?', Date.now(), Number(content.reorderable), id)
    })
  }

  // ---- 폴더, 태그, 메모 ----

  createFolder(title: string): number {
    return Number(this.run('INSERT INTO folders (title) VALUES (?)', requireTitle(title)).lastInsertRowid)
  }

  renameFolder(id: number, title: string): void {
    this.run('UPDATE folders SET title = ? WHERE id = ?', requireTitle(title), id)
  }

  /** 안에 있던 목록은 폴더 밖으로 나온다. */
  deleteFolder(id: number): void {
    this.run('DELETE FROM folders WHERE id = ?', id)
  }

  setFolder(target: { playlistId?: string; smartId?: number }, folderId: number | null): void {
    if (target.playlistId !== undefined) this.run('UPDATE playlists SET folder_id = ? WHERE id = ?', folderId, target.playlistId)
    if (target.smartId !== undefined) this.run('UPDATE smart_playlists SET folder_id = ? WHERE id = ?', folderId, target.smartId)
  }

  changeTags(trackIds: string[], change: { add?: string[]; remove?: string[] }): void {
    transaction(this.db, () => {
      for (const name of (change.add ?? []).map(normalizeTag)) {
        if (!name) continue
        this.run('INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING', name)
        const tagId = this.get('SELECT id FROM tags WHERE name = ?', name)!.id
        for (const id of trackIds) this.run('INSERT OR IGNORE INTO track_tags (track_id, tag_id) VALUES (?, ?)', id, tagId)
      }
      for (const name of change.remove ?? []) {
        for (const id of trackIds) this.run('DELETE FROM track_tags WHERE track_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)', id, name)
      }
      this.run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM track_tags)')
    })
  }

  setMemo(trackId: string, memo: string): void {
    this.run('UPDATE tracks SET memo = ? WHERE id = ?', memo, trackId)
  }

  // ---- 자동 목록 ----

  saveSmart(input: { id?: number; title: string; rule: Rule }): number {
    const title = requireTitle(input.title)
    const rule = JSON.stringify(input.rule)
    if (input.id === undefined) return Number(this.run('INSERT INTO smart_playlists (title, rule) VALUES (?, ?)', title, rule).lastInsertRowid)
    this.run('UPDATE smart_playlists SET title = ?, rule = ? WHERE id = ?', title, rule, input.id)
    return input.id
  }

  deleteSmart(id: number): void {
    this.run('DELETE FROM smart_playlists WHERE id = ?', id)
  }

  linkSmart(id: number, playlistId: string | null): void {
    this.run('UPDATE smart_playlists SET linked_id = ? WHERE id = ?', playlistId, id)
  }

  // ---- 편집 기록 ----

  addJournal(label: string, change: JournalChange): void {
    this.run('INSERT INTO edit_journal (label, created_at, change) VALUES (?, ?, ?)', label, Date.now(), JSON.stringify(change))
    this.run('DELETE FROM edit_journal WHERE id NOT IN (SELECT id FROM edit_journal ORDER BY id DESC LIMIT ?)', JOURNAL_LIMIT)
  }

  lastJournal(): { id: number; label: string; change: JournalChange } | null {
    const row = this.get('SELECT * FROM edit_journal ORDER BY id DESC LIMIT 1')
    return row ? { id: row.id, label: row.label, change: JSON.parse(row.change) as JournalChange } : null
  }

  dropJournal(id: number): void {
    this.run('DELETE FROM edit_journal WHERE id = ?', id)
  }

  // ---- 설정 ----

  setting<T>(key: string, fallback: T): T {
    const row = this.get('SELECT value FROM settings WHERE key = ?', key)
    return row ? JSON.parse(row.value) as T : fallback
  }

  saveSetting(key: string, value: unknown): void {
    this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
  }
}

const toTrack = (row: Row): Track => ({
  id: row.id, title: row.title, artists: JSON.parse(row.artists) as string[], album: row.album,
  durationMs: row.duration_ms, thumb: row.thumb, available: Boolean(row.available),
})
