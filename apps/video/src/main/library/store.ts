import { basename, extname } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Clip, Edit, Favorite, ItemType, Library, PlaybackMode, Video, VideoUsage } from '@shared/types'
import { transaction } from '../db/database'
import { choosePlayback, type MediaInfo } from '../media/probe'

type Row = Record<string, SQLInputValue>

export interface NewVideo {
  path: string
  pathKey: string
  sizeBytes: number
  modifiedAt: number
}

/** `#` 접두어와 불필요한 공백을 정리한다. 빈 값은 null. */
export function normalizeTag(value: string): string | null {
  return value.normalize('NFC').replace(/^#+/, '').replace(/[\s,]+/g, ' ').trim().slice(0, 60) || null
}

function requireTitle(value: string): string {
  const title = value.trim()
  if (!title) throw new Error('제목을 입력하세요')
  return title
}

const placeholders = (values: readonly unknown[]) => values.map(() => '?').join(',')

export class LibraryStore {
  /** 디스크에서 찾을 수 없는 영상. 실행 중에만 유지한다. */
  readonly missing = new Set<number>()

  constructor(private readonly db: DatabaseSync) {}

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[]
  }

  private get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined
  }

  private run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params)
  }

  private tagsByItem(type: ItemType): Map<number, string[]> {
    const map = new Map<number, string[]>()
    const rows = this.all(
      `SELECT link.item_id AS id, tags.name AS name FROM ${type}_tags link
       JOIN tags ON tags.id = link.tag_id ORDER BY tags.name`)
    for (const row of rows) {
      const id = row.id as number
      map.set(id, [...(map.get(id) ?? []), row.name as string])
    }
    return map
  }

  private toVideo(row: Row, tags: string[]): Video {
    const media = row.media ? (JSON.parse(row.media as string) as MediaInfo) : null
    const path = row.path as string
    return {
      id: row.id as number,
      path,
      fileName: basename(path),
      ext: extname(path).slice(1).toLowerCase(),
      title: row.title as string,
      memo: row.memo as string,
      kind: media?.kind ?? 'video',
      sizeBytes: row.size_bytes as number,
      modifiedAt: row.modified_at as number,
      durationMs: media?.durationMs ?? null,
      width: media?.width ?? null,
      height: media?.height ?? null,
      fps: media?.fps ?? null,
      videoCodec: media?.videoCodec ?? null,
      audioCodec: media?.audioTracks[0]?.codec ?? null,
      audioTracks: media?.audioTracks ?? [],
      subtitleTracks: media?.subtitleTracks ?? [],
      playback: row.playback as PlaybackMode,
      status: row.status as Video['status'],
      error: row.error as string | null,
      missing: this.missing.has(row.id as number),
      lastPositionMs: row.last_position_ms as number,
      lastPlayedAt: row.last_played_at as number | null,
      playCount: row.play_count as number,
      createdAt: row.created_at as number,
      tags,
    }
  }

  library(): Library {
    const videoTags = this.tagsByItem('video')
    const favoriteTags = this.tagsByItem('favorite')
    const editTags = this.tagsByItem('edit')
    const clips = new Map<number, Clip[]>()
    for (const row of this.all('SELECT * FROM edit_clips ORDER BY edit_id, position')) {
      const editId = row.edit_id as number
      const list = clips.get(editId) ?? []
      list.push({
        id: `db-${row.id}`,
        videoId: row.video_id as number,
        inMs: row.in_ms as number,
        outMs: row.out_ms as number,
      })
      clips.set(editId, list)
    }
    return {
      videos: this.all('SELECT * FROM videos ORDER BY id DESC')
        .map((row) => this.toVideo(row, videoTags.get(row.id as number) ?? [])),
      favorites: this.all('SELECT * FROM favorites ORDER BY id DESC').map((row) => ({
        id: row.id as number,
        videoId: row.video_id as number,
        startMs: row.start_ms as number,
        endMs: row.end_ms as number,
        title: row.title as string,
        description: row.description as string,
        createdAt: row.created_at as number,
        tags: favoriteTags.get(row.id as number) ?? [],
      })),
      edits: this.all('SELECT * FROM edits ORDER BY id DESC').map((row) => ({
        id: row.id as number,
        title: row.title as string,
        memo: row.memo as string,
        createdAt: row.created_at as number,
        updatedAt: row.updated_at as number,
        clips: clips.get(row.id as number) ?? [],
        tags: editTags.get(row.id as number) ?? [],
      })),
    }
  }

  // ---- 원본 영상 ----

  /** 새 경로만 등록한다. 이미 있는 경로는 null. */
  addVideo(input: NewVideo, media: MediaInfo | null = null): number | null {
    const title = basename(input.path, extname(input.path))
    const result = this.run(
      `INSERT INTO videos (path, path_key, title, size_bytes, modified_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(path_key) DO NOTHING`,
      input.path, input.pathKey, title, input.sizeBytes, input.modifiedAt, Date.now())
    if (!result.changes) return null
    const id = Number(result.lastInsertRowid)
    if (media) this.setMedia(id, media)
    return id
  }

  /** 여러 등록을 한 트랜잭션으로 묶어 큰 폴더도 빠르게 추가한다. */
  addVideos(inputs: NewVideo[]): number[] {
    return transaction(this.db, () => inputs.map((input) => this.addVideo(input)).filter((id) => id !== null))
  }

  video(id: number): Video {
    const row = this.get('SELECT * FROM videos WHERE id = ?', id)
    if (!row) throw new Error('영상을 찾을 수 없습니다')
    return this.toVideo(row, [])
  }

  media(id: number): MediaInfo | null {
    const row = this.get('SELECT media FROM videos WHERE id = ?', id)
    return row?.media ? (JSON.parse(row.media as string) as MediaInfo) : null
  }

  setMedia(id: number, media: MediaInfo): void {
    this.run(`UPDATE videos SET media = ?, playback = ?, status = 'ready', error = NULL WHERE id = ?`,
      JSON.stringify(media), choosePlayback(media), id)
  }

  setFailed(id: number, message: string): void {
    this.run(`UPDATE videos SET status = 'failed', error = ? WHERE id = ?`, message, id)
  }

  setPending(id: number): void {
    this.run(`UPDATE videos SET status = 'pending', error = NULL WHERE id = ?`, id)
  }

  setPlayback(id: number, mode: PlaybackMode): void {
    this.run('UPDATE videos SET playback = ? WHERE id = ?', mode, id)
  }

  pendingVideoIds(): number[] {
    return this.all(`SELECT id FROM videos WHERE status = 'pending' ORDER BY id`).map((row) => row.id as number)
  }

  videoPaths(): { id: number; path: string }[] {
    return this.all('SELECT id, path FROM videos') as { id: number; path: string }[]
  }

  hasPathKey(pathKey: string): boolean {
    return Boolean(this.get('SELECT 1 FROM videos WHERE path_key = ?', pathKey))
  }

  relink(id: number, input: NewVideo): void {
    const owner = this.get('SELECT id FROM videos WHERE path_key = ?', input.pathKey)
    if (owner && owner.id !== id) throw new Error('이미 목록에 있는 파일입니다')
    this.run(
      `UPDATE videos SET path = ?, path_key = ?, size_bytes = ?, modified_at = ?, status = 'pending', error = NULL
       WHERE id = ?`,
      input.path, input.pathKey, input.sizeBytes, input.modifiedAt, id)
    this.missing.delete(id)
  }

  updateVideo(id: number, patch: { title?: string; memo?: string }): void {
    if (patch.title !== undefined) this.run('UPDATE videos SET title = ? WHERE id = ?', requireTitle(patch.title), id)
    if (patch.memo !== undefined) this.run('UPDATE videos SET memo = ? WHERE id = ?', patch.memo, id)
  }

  savePosition(id: number, positionMs: number): void {
    this.run('UPDATE videos SET last_position_ms = ? WHERE id = ?', Math.max(0, Math.round(positionMs)), id)
  }

  markPlayed(id: number): void {
    this.run('UPDATE videos SET play_count = play_count + 1, last_played_at = ? WHERE id = ?', Date.now(), id)
  }

  usage(ids: number[]): VideoUsage {
    const list = placeholders(ids)
    return {
      favorites: this.get(`SELECT count(*) AS n FROM favorites WHERE video_id IN (${list})`, ...ids)!.n as number,
      edits: this.get(`SELECT count(DISTINCT edit_id) AS n FROM edit_clips WHERE video_id IN (${list})`, ...ids)!
        .n as number,
    }
  }

  // ---- 즐겨찾기 ----

  createFavorite(input: Omit<Favorite, 'id' | 'createdAt'>): number {
    return transaction(this.db, () => {
      const result = this.run(
        `INSERT INTO favorites (video_id, start_ms, end_ms, title, description, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        input.videoId, Math.round(input.startMs), Math.round(input.endMs), requireTitle(input.title),
        input.description, Date.now())
      const id = Number(result.lastInsertRowid)
      this.applyTags('favorite', [id], input.tags, [])
      return id
    })
  }

  updateFavorite(id: number, patch: Partial<Omit<Favorite, 'id' | 'videoId' | 'createdAt'>>): void {
    transaction(this.db, () => {
      const row = this.get('SELECT * FROM favorites WHERE id = ?', id)
      if (!row) throw new Error('즐겨찾기를 찾을 수 없습니다')
      this.run('UPDATE favorites SET start_ms = ?, end_ms = ?, title = ?, description = ? WHERE id = ?',
        Math.round(patch.startMs ?? (row.start_ms as number)), Math.round(patch.endMs ?? (row.end_ms as number)),
        requireTitle(patch.title ?? (row.title as string)), patch.description ?? row.description, id)
      if (patch.tags) {
        this.run('DELETE FROM favorite_tags WHERE item_id = ?', id)
        this.applyTags('favorite', [id], patch.tags, [])
      }
    })
  }

  // ---- 편집본 ----

  private writeClips(editId: number, clips: Clip[]): void {
    this.run('DELETE FROM edit_clips WHERE edit_id = ?', editId)
    const insert = this.db.prepare(
      'INSERT INTO edit_clips (edit_id, position, video_id, in_ms, out_ms) VALUES (?, ?, ?, ?, ?)')
    clips.forEach((clip, position) =>
      insert.run(editId, position, clip.videoId, Math.round(clip.inMs), Math.round(clip.outMs)))
  }

  private nextEditTitle(): string {
    const titles = new Set(this.all('SELECT title FROM edits').map((row) => row.title))
    let number = 1
    while (titles.has(`새 편집 ${number}`)) number += 1
    return `새 편집 ${number}`
  }

  createEdit(input: { title?: string; memo?: string; clips: Clip[] }): Edit {
    const id = transaction(this.db, () => {
      const now = Date.now()
      const result = this.run('INSERT INTO edits (title, memo, created_at, updated_at) VALUES (?, ?, ?, ?)',
        input.title?.trim() || this.nextEditTitle(), input.memo ?? '', now, now)
      const editId = Number(result.lastInsertRowid)
      this.writeClips(editId, input.clips)
      return editId
    })
    return this.edit(id)
  }

  edit(id: number): Edit {
    const edit = this.library().edits.find((item) => item.id === id)
    if (!edit) throw new Error('편집 영상을 찾을 수 없습니다')
    return edit
  }

  updateEdit(id: number, patch: { title?: string; memo?: string; clips?: Clip[] }): void {
    transaction(this.db, () => {
      if (!this.get('SELECT 1 FROM edits WHERE id = ?', id)) throw new Error('편집 영상을 찾을 수 없습니다')
      if (patch.title !== undefined) this.run('UPDATE edits SET title = ? WHERE id = ?', requireTitle(patch.title), id)
      if (patch.memo !== undefined) this.run('UPDATE edits SET memo = ? WHERE id = ?', patch.memo, id)
      if (patch.clips) this.writeClips(id, patch.clips)
      this.run('UPDATE edits SET updated_at = ? WHERE id = ?', Date.now(), id)
    })
  }

  duplicateEdit(id: number): number {
    const source = this.edit(id)
    const copy = this.createEdit({ title: `${source.title} 복사본`, memo: source.memo, clips: source.clips })
    this.changeTags('edit', [copy.id], { add: source.tags })
    return copy.id
  }

  // ---- 공통 ----

  private applyTags(type: ItemType, ids: number[], add: string[], remove: string[]): void {
    for (const name of add.map(normalizeTag)) {
      if (!name) continue
      this.run('INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING', name)
      const tagId = this.get('SELECT id FROM tags WHERE name = ?', name)!.id
      for (const id of ids) this.run(`INSERT OR IGNORE INTO ${type}_tags (item_id, tag_id) VALUES (?, ?)`, id, tagId)
    }
    for (const name of remove) {
      this.run(
        `DELETE FROM ${type}_tags WHERE item_id IN (${placeholders(ids)})
         AND tag_id = (SELECT id FROM tags WHERE name = ?)`, ...ids, name)
    }
    this.pruneTags()
  }

  /** 아무 데도 쓰이지 않는 태그를 지운다. */
  private pruneTags(): void {
    this.run(`DELETE FROM tags WHERE id NOT IN (
      SELECT tag_id FROM video_tags UNION SELECT tag_id FROM favorite_tags UNION SELECT tag_id FROM edit_tags)`)
  }

  changeTags(type: ItemType, ids: number[], change: { add?: string[]; remove?: string[] }): void {
    assertType(type)
    transaction(this.db, () => this.applyTags(type, ids, change.add ?? [], change.remove ?? []))
  }

  /** 목록에서만 지운다. 원본 파일은 건드리지 않는다. */
  deleteItems(type: ItemType, ids: number[]): void {
    assertType(type)
    transaction(this.db, () => {
      this.run(`DELETE FROM ${type}s WHERE id IN (${placeholders(ids)})`, ...ids)
      this.pruneTags()
    })
  }
}

/** 테이블 이름에 쓰이므로 renderer가 보낸 값을 그대로 믿지 않는다. */
function assertType(type: string): asserts type is ItemType {
  if (!['video', 'favorite', 'edit'].includes(type)) throw new Error('잘못된 항목 종류입니다')
}
