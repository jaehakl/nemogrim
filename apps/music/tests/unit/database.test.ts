import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openDatabase } from '../../src/main/db/database'
import { LibraryStore } from '../../src/main/library/store'

test('이전 버전의 DB를 기록을 지키며 바꾸고, 더 새로운 DB는 열지 않는다', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nemogrim-music-db-'))
  const path = join(folder, 'music.sqlite3')
  try {
    // v1은 plays에 suggested만 없다.
    let db: DatabaseSync = openDatabase(path)
    db.exec(`ALTER TABLE plays DROP COLUMN suggested; PRAGMA user_version = 1;
      INSERT INTO tracks (id, title, memo) VALUES ('a', '곡', '메모');
      INSERT INTO plays (track_id, started_at, listened_ms, counted, source) VALUES ('a', 5, 60000, 1, 'app');`)
    db.close()
    for (let count = 0; count < 2; count += 1) {
      db = openDatabase(path)
      expect(new LibraryStore(db).library().tracks).toMatchObject([{ id: 'a', memo: '메모', playedAt: [5], lastStartedAt: 5, suggestedAt: null, suggestedOnly: false }])
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 })
      db.close()
    }
    db = new DatabaseSync(path)
    db.exec('PRAGMA user_version = 3')
    db.close()
    expect(() => openDatabase(path)).toThrow('스키마 버전')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
