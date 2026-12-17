CREATE TABLE IF NOT EXISTS posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  type         TEXT NOT NULL CHECK (type IN ('problem', 'solution')),
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  area_code    TEXT,
  category     TEXT NOT NULL,
  display_name TEXT,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'approved', 'rejected', 'hidden')),
  pii_warning  INTEGER NOT NULL DEFAULT 0,
  ai_check     TEXT NOT NULL DEFAULT 'not_checked', -- Phase 6で使用
  created_at   TEXT NOT NULL,
  reviewed_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts (status, id);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id       INTEGER NOT NULL REFERENCES posts (id),
  reason        TEXT NOT NULL,
  reporter_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  resolved_at   TEXT,
  UNIQUE (post_id, reporter_hash)
);
CREATE INDEX IF NOT EXISTS idx_reports_open ON reports (resolved_at, post_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key     TEXT PRIMARY KEY,
  count   INTEGER NOT NULL,
  last_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_last ON rate_limits (last_at);
