import type { DatabaseSync } from 'node:sqlite'
import type { Instrument, InstrumentPatch, Region } from '@shared/instrument'
import type { Song } from '@shared/song'
import type { SongFile, SongSummary } from '@shared/types'
import { transaction } from '../db/database'

interface InstrumentRow {
  id: number
  name: string
  program: number
  drums: number
  source: string
  folder: string
  settings: string
  regions: string
}

type Settings = Pick<Instrument, 'attack' | 'release' | 'gain' | 'oneShot'>

const DEFAULTS: Settings = { attack: 0.003, release: 0.25, gain: 0, oneShot: false }

const toInstrument = (row: InstrumentRow): Instrument => ({
  id: row.id, name: row.name, program: row.program, drums: row.drums === 1, source: row.source, folder: row.folder,
  ...DEFAULTS, ...(JSON.parse(row.settings) as Partial<Settings>), regions: JSON.parse(row.regions) as Region[],
})

const cleanTitle = (title: string, fallback: string) => title.trim().slice(0, 200) || fallback

export class Store {
  constructor(private readonly db: DatabaseSync) {}

  songs(): SongSummary[] {
    return this.db.prepare('SELECT id, title, updated_at AS updatedAt FROM songs ORDER BY updated_at DESC, id DESC').all() as unknown as SongSummary[]
  }

  song(id: number): SongFile {
    const row = this.db.prepare('SELECT id, title, data FROM songs WHERE id = ?').get(id) as { id: number; title: string; data: string } | undefined
    if (!row) throw new Error('곡을 찾을 수 없습니다')
    return { id: row.id, title: row.title, song: JSON.parse(row.data) as Song }
  }

  createSong(title: string, song: Song): number {
    const now = Date.now()
    return Number(this.db.prepare('INSERT INTO songs (title, data, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(cleanTitle(title, '제목 없는 곡'), JSON.stringify(song), now, now).lastInsertRowid)
  }

  saveSong(id: number, song: Song): void {
    this.db.prepare('UPDATE songs SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(song), Date.now(), id)
  }

  renameSong(id: number, title: string): void {
    this.db.prepare('UPDATE songs SET title = ? WHERE id = ?').run(cleanTitle(title, '제목 없는 곡'), id)
  }

  duplicateSong(id: number): number {
    const { title, song } = this.song(id)
    return this.createSong(`${title} 사본`, song)
  }

  deleteSongs(ids: number[]): void {
    const remove = this.db.prepare('DELETE FROM songs WHERE id = ?')
    transaction(this.db, () => ids.forEach((id) => remove.run(id)))
  }

  instruments(): Instrument[] {
    return (this.db.prepare('SELECT * FROM instruments ORDER BY id').all() as unknown as InstrumentRow[]).map(toInstrument)
  }

  instrument(id: number): Instrument {
    const row = this.db.prepare('SELECT * FROM instruments WHERE id = ?').get(id) as InstrumentRow | undefined
    if (!row) throw new Error('악기를 찾을 수 없습니다')
    return toInstrument(row)
  }

  createInstrument(fields: Pick<Instrument, 'name' | 'program' | 'drums'> & Partial<Omit<Instrument, 'id'>>): number {
    return transaction(this.db, () => {
      const { name, program, drums, source = 'user', folder = '', regions = [], ...settings } = fields
      const id = Number(this.db.prepare(
        'INSERT INTO instruments (name, program, drums, source, folder, settings, regions) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(cleanTitle(name, '새 악기'), program, drums ? 1 : 0, source, folder, JSON.stringify(settings), JSON.stringify(regions)).lastInsertRowid)
      if (!folder) this.db.prepare('UPDATE instruments SET folder = ? WHERE id = ?').run(`user-${id}`, id)
      return id
    })
  }

  updateInstrument(id: number, patch: InstrumentPatch): void {
    const { name, program, drums, regions, attack, release, gain, oneShot } = { ...this.instrument(id), ...patch }
    this.db.prepare('UPDATE instruments SET name = ?, program = ?, drums = ?, settings = ?, regions = ? WHERE id = ?')
      .run(cleanTitle(name, '새 악기'), program, drums ? 1 : 0, JSON.stringify({ attack, release, gain, oneShot }), JSON.stringify(regions), id)
  }

  deleteInstrument(id: number): void {
    this.db.prepare('DELETE FROM instruments WHERE id = ?').run(id)
  }

  /** 기본 악기를 다시 받아도 트랙이 고른 악기가 바뀌지 않도록 이름이 같으면 id를 유지한다. */
  replaceSource(source: string, items: Omit<Instrument, 'id' | 'source'>[]): void {
    const existing = new Map(this.instruments().filter((item) => item.source === source).map((item) => [item.name, item.id]))
    for (const item of items) {
      const id = existing.get(item.name)
      if (id === undefined) this.createInstrument({ ...item, source })
      else this.updateInstrument(id, item)
    }
  }

  deleteSource(source: string): void {
    this.db.prepare('DELETE FROM instruments WHERE source = ?').run(source)
  }
}
