import { DatabaseSync } from 'node:sqlite'

const SCHEMA_VERSION = 1

const tagTable = (owner: string) => `
  CREATE TABLE ${owner}_tags (
    item_id INTEGER NOT NULL REFERENCES ${owner}s(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, tag_id)
  ) WITHOUT ROWID;
  CREATE INDEX ix_${owner}_tags_tag ON ${owner}_tags(tag_id);`

const SCHEMA = `
  CREATE TABLE videos (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    memo TEXT NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL,
    modified_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
    error TEXT,
    media TEXT,                -- ffprobe 결과(MediaInfo) JSON
    playback TEXT NOT NULL DEFAULT 'direct' CHECK (playback IN ('direct', 'transcode')),
    last_position_ms INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER,
    play_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE favorites (
    id INTEGER PRIMARY KEY,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    CHECK (end_ms > start_ms)
  );
  CREATE INDEX ix_favorites_video ON favorites(video_id);
  CREATE TABLE edits (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    memo TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE edit_clips (
    id INTEGER PRIMARY KEY,
    edit_id INTEGER NOT NULL REFERENCES edits(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    in_ms INTEGER NOT NULL CHECK (in_ms >= 0),
    out_ms INTEGER NOT NULL,
    CHECK (out_ms > in_ms)
  );
  CREATE INDEX ix_edit_clips_edit ON edit_clips(edit_id, position);
  CREATE INDEX ix_edit_clips_video ON edit_clips(video_id);
  CREATE TABLE tags (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );
  ${['video', 'favorite', 'edit'].map(tagTable).join('\n')}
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
