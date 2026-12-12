DROP TABLE IF EXISTS newsletter_items;

CREATE TABLE IF NOT EXISTS newsletter_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  link TEXT NOT NULL UNIQUE,
  description TEXT,
  content TEXT,
  type TEXT DEFAULT 'newsletter',
  pub_date TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_newsletter_pub_date ON newsletter_items(pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_newsletter_link ON newsletter_items(link);

-- Game sessions for /v1/games. The Worker also creates this table on first use.
CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  game TEXT NOT NULL,
  status TEXT NOT NULL,
  state TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_game_sessions_expires ON game_sessions(expires_at);
