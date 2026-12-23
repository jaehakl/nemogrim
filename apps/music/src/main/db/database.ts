import { DatabaseSync } from 'node:sqlite'

const SCHEMA_VERSION = 2

const SCHEMA = `
  CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artists TEXT NOT NULL DEFAULT '[]',   -- 가수 이름 JSON 배열
    album TEXT,
    duration_ms INTEGER,
    thumb TEXT,
    available INTEGER NOT NULL DEFAULT 1,
    memo TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL
  );
  CREATE TABLE playlists (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('liked', 'account')),
    editable INTEGER NOT NULL,
    reorderable INTEGER NOT NULL DEFAULT 0,
    thumb TEXT,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    synced_at INTEGER
  );
  CREATE TABLE playlist_items (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    set_video_id TEXT NOT NULL,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    PRIMARY KEY (playlist_id, position)
  ) WITHOUT ROWID;
  CREATE INDEX ix_playlist_items_track ON playlist_items(track_id);
  CREATE TABLE tags (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );
  CREATE TABLE track_tags (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (track_id, tag_id)
  ) WITHOUT ROWID;
  CREATE INDEX ix_track_tags_tag ON track_tags(tag_id);
  CREATE TABLE plays (
    id INTEGER PRIMARY KEY,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    listened_ms INTEGER NOT NULL DEFAULT 0,
    counted INTEGER NOT NULL DEFAULT 0,   -- 통계에서 1회로 세는 재생
    skipped INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL CHECK (source IN ('app', 'takeout')),
    suggested INTEGER NOT NULL DEFAULT 0, -- 유튜브 뮤직의 추천으로 재생
    UNIQUE (track_id, started_at, source)
  );
  CREATE INDEX ix_plays_started ON plays(started_at);
  CREATE TABLE smart_playlists (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    rule TEXT NOT NULL,
    linked_id TEXT
  );
  CREATE TABLE edit_journal (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    change TEXT NOT NULL                  -- 되돌리는 데 필요한 정보(JournalChange) JSON
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;
`

/** 각 버전의 DB를 바로 다음 버전으로 바꾸는 SQL */
const MIGRATIONS: Record<number, string> = {
  1: 'ALTER TABLE plays ADD COLUMN suggested INTEGER NOT NULL DEFAULT 0;',
}

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version === 0) {
    transaction(db, () => db.exec(`${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION};`))
  } else if (version < SCHEMA_VERSION) {
    transaction(db, () => {
      for (let from = version; from < SCHEMA_VERSION; from += 1) db.exec(MIGRATIONS[from])
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  } else if (version > SCHEMA_VERSION) {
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
