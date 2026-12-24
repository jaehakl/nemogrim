import { DatabaseSync } from 'node:sqlite'

const SCHEMA_VERSION = 1

const SCHEMA = `
  CREATE TABLE songs (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    data TEXT NOT NULL,          -- Song JSON
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE instruments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    program INTEGER NOT NULL CHECK (program BETWEEN 0 AND 127),
    drums INTEGER NOT NULL,
    source TEXT NOT NULL,        -- 'user' 또는 기본 악기의 이름
    folder TEXT NOT NULL,        -- samples 안의 폴더
    settings TEXT NOT NULL,      -- 어택, 릴리스 등 JSON
    regions TEXT NOT NULL        -- Region[] JSON
  );
`

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version === 0) {
    transaction(db, () => db.exec(`${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION};`))
  } else if (version !== SCHEMA_VERSION) {
    db.close()
    throw new Error(
      `DB 스키마 버전(v${version})이 현재 앱(v${SCHEMA_VERSION})과 다릅니다. ` +
      `${path} 파일을 백업한 뒤 옮기고 다시 시작하세요.`,
    )
  }
  return db
}

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
