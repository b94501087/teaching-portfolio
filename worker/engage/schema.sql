-- yuchuntsai.com engagement store (Cloudflare D1).
-- Counts, per-visitor marks, rate limits, and email subscribers.
-- The Worker also creates these tables on first request (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS counts (
  slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, kind)
);

CREATE TABLE IF NOT EXISTS marks (
  actor TEXT NOT NULL,
  slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  state INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (actor, slug, kind)
);

CREATE TABLE IF NOT EXISTS rl (
  ip TEXT NOT NULL,
  bucket TEXT NOT NULL,
  n INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  PRIMARY KEY (ip, bucket)
);

CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  lang TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Board (作品) comments. Held as 'pending' until approved in /admin/comments.html.
-- Only hashes of the address and browser id are stored (never the plain IP). slug is "board/<slug>".
-- status: pending | approved | rejected.
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  nick TEXT NOT NULL,
  body TEXT NOT NULL,
  lang TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  ip_hash TEXT NOT NULL,
  vid_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);

CREATE INDEX IF NOT EXISTS comments_slug_status ON comments (slug, status, created_at);

-- Last-purge timestamp for request-triggered cleanup (no Cron Trigger).
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
