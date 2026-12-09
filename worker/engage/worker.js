// Public blog engagement API for yuchuntsai.com.
// Route: yuchuntsai.com/engage/*  — must NOT sit behind Cloudflare Access (unlike /api/* and /admin*).
//
//   GET  /engage/health
//   GET  /engage/counts?slug=
//   POST /engage/view       { slug, vid?, src?: "external"|"site"|"direct" }
//   POST /engage/like       { slug, vid, on }
//   POST /engage/bookmark   { slug, vid, on }
//   POST /engage/subscribe  { email, lang? }
//
// Board (作品) social features reuse the same routes with ns:"board" (query ?ns=board or body.ns):
//   the counter key becomes "board/<slug>", so board and blog slugs can never collide, and the
//   board view window is 30 minutes (BOARD_VIEW_WINDOW_MS) instead of the blog's 12 hours.
//   GET  /engage/counts?ns=board&slug=        { views, likes, comments, commentsOpen, sitekey }
//   GET  /engage/comments?ns=board&slug=      approved comments only (plain text)
//   POST /engage/comment  { ns, slug, nick, body, lang, vid, token, website }
//                                             -> stored as "pending"; Cloudflare Turnstile checked first
// Moderation (behind Cloudflare Access, route yuchuntsai.com/api/moderation/*, same Access app as /api/*):
//   GET  /api/moderation/comments?status=pending|approved|rejected
//   POST /api/moderation/comments/:id  { action: "approve" | "reject" | "delete" }
//
// Reads from outside the site (external referrers and typed URLs) are counted the same as
// in-site visits. A visitor is debounced for VIEW_WINDOW_MS (12h) per browser id, with a
// per-IP cap so rotating ids cannot inflate the numbers. Likes and bookmarks are one per
// browser id; the same id toggling on/off moves the count by one.
//
// Storage is one D1 database (counts, marks, rate limits, subscribers, comments, meta). No KV.
// Addresses are hashed with RATE_SALT before they are stored.

export const VIEW_WINDOW_MS = 12 * 60 * 60 * 1000;
export const BOARD_VIEW_WINDOW_MS = 30 * 60 * 1000;
export const COMMENT_NICK_MAX = 30;
export const COMMENT_BODY_MAX = 1000;
export const COMMENT_BODY_MIN = 2;
export const COMMENT_MAX_LINKS = 2;

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS counts (
  slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, kind)
)`,
  `CREATE TABLE IF NOT EXISTS marks (
  actor TEXT NOT NULL,
  slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  state INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (actor, slug, kind)
)`,
  `CREATE TABLE IF NOT EXISTS rl (
  ip TEXT NOT NULL,
  bucket TEXT NOT NULL,
  n INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  PRIMARY KEY (ip, bucket)
)`,
  `CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  lang TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS comments (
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
)`,
  `CREATE INDEX IF NOT EXISTS comments_slug_status ON comments (slug, status, created_at)`,
  `CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
)`
];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VID = /^[A-Za-z0-9_-]{8,80}$/;
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const LANGS = new Set(['en', 'zh-Hant', 'zh-Hans']);

const schemaReady = new WeakMap();

export default {
  async fetch(request, env, ctx) {
    try {
      const res = await handle(request, env);
      try { await maybePurge(env, ctx); } catch (_) { /* never fail the visitor request */ }
      return res;
    } catch (e) {
      const status = e.status || 500;
      const origin = originOf(request, env);
      return json({ ok: false, error: e.expose ? e.message : 'error' }, status, origin === false ? '' : origin);
    }
  },
  // Backup only: not registered in wrangler.toml (this account's Free cron slots are already used).
  // Can still be triggered with `wrangler dev --test-scheduled`, or if a cron is added later.
  async scheduled(event, env, ctx) {
    const run = purgeExpired(env);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(run);
    return run;
  }
};

// Deletes: pending or rejected comments older than 1 year; like/view/bookmark marks older than 90 days;
// rate-limit rows whose window started more than 2 days ago. Approved (public) comments and the running totals in `counts` are never removed.
export const PURGE_META_KEY = 'last_purge';
export const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const lastClaimed = new WeakMap();

// Request-triggered cleanup: at most about once per 24 hours. Claims the slot first
// (write the timestamp, then purge) so concurrent requests only run a few cleanups a day.
// The actual DELETE runs in ctx.waitUntil when a Worker context is provided, so it does not delay the response.
export async function maybePurge(env, ctx) {
  if (!env || !env.DB) return { ok: false, skipped: 'no-db' };
  const now = clock(env);
  const interval = num(env, 'PURGE_INTERVAL_MS', PURGE_INTERVAL_MS);
  const memorised = lastClaimed.get(env.DB);
  if (memorised && now - memorised < interval) return { ok: true, skipped: true };
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(PURGE_META_KEY).first();
  const prev = row ? Number(row.value) : 0;
  if (prev && now - prev < interval) {
    lastClaimed.set(env.DB, prev);
    return { ok: true, skipped: true };
  }
  const claim = await env.DB.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value
     WHERE meta.value <= ?`
  ).bind(PURGE_META_KEY, now, now - interval).run();
  const changes = (claim && claim.meta && Number(claim.meta.changes)) || 0;
  if (!changes) {
    const again = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(PURGE_META_KEY).first();
    if (again) lastClaimed.set(env.DB, Number(again.value));
    return { ok: true, skipped: true };
  }
  lastClaimed.set(env.DB, now);
  const run = purgeExpired(env);
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(run);
    return { ok: true, scheduled: true };
  }
  return run;
}

export async function purgeExpired(env) {
  if (!env || !env.DB) return { ok: false, error: 'no-db' };
  await ensureSchema(env);
  const now = clock(env);
  const commentCut = now - num(env, 'COMMENT_RETENTION_MS', COMMENT_RETENTION_MS);
  const markCut = now - num(env, 'MARK_RETENTION_MS', MARK_RETENTION_MS);
  // rate() stores window_start in unix seconds, not milliseconds.
  const rateCut = Math.floor((now - num(env, 'RATE_RETENTION_MS', RATE_RETENTION_MS)) / 1000);
  const comments = await env.DB.prepare(
    "DELETE FROM comments WHERE status != 'approved' AND created_at < ?"
  ).bind(commentCut).run();
  const marks = await env.DB.prepare('DELETE FROM marks WHERE at < ?').bind(markCut).run();
  const rl = await env.DB.prepare('DELETE FROM rl WHERE window_start < ?').bind(rateCut).run();
  const changes = row => (row && row.meta && Number(row.meta.changes)) || 0;
  return { ok: true, comments: changes(comments), marks: changes(marks), rl: changes(rl) };
}

export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path.startsWith('/api/moderation')) return moderation(request, env, url, path);

  const origin = originOf(request, env);

  if (request.method === 'OPTIONS') {
    if (origin === false) return json({ ok: false, error: 'origin' }, 403, '');
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (request.method !== 'GET' && request.method !== 'POST') return json({ ok: false, error: 'method' }, 405, originOk(origin));
  if (request.method === 'POST' && origin === false) return json({ ok: false, error: 'origin' }, 403, '');

  if (!env.DB) return json({ ok: false, error: 'no-db' }, 503, originOk(origin));
  await ensureSchema(env);

  if (request.method === 'GET' && path === '/engage/health') return json({ ok: true }, 200, originOk(origin));

  if (request.method === 'GET' && path === '/engage/counts') {
    const ns = cleanNs(url.searchParams.get('ns'));
    const slug = cleanSlug(url.searchParams.get('slug'));
    return json({ ok: true, ...(await readCounts(env.DB, key(ns, slug), ns, env)) }, 200, originOk(origin));
  }

  if (request.method === 'GET' && path === '/engage/comments') {
    const ns = cleanNs(url.searchParams.get('ns'));
    const slug = cleanSlug(url.searchParams.get('slug'));
    return json({ ok: true, comments: await approvedComments(env.DB, key(ns, slug)) }, 200, originOk(origin));
  }

  if (request.method !== 'POST') return json({ ok: false, error: 'not-found' }, 404, originOk(origin));
  if (!/application\/json/i.test(request.headers.get('Content-Type') || '')) return json({ ok: false, error: 'type' }, 415, originOk(origin));

  const body = await readJson(request, path === '/engage/comment' ? COMMENT_MAX_REQUEST_BYTES : MAX_REQUEST_BYTES);
  const ip = await hash(env, 'ip|' + (request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || '0'));

  if (path === '/engage/view') return json(await addView(env, body, ip), 200, originOk(origin));
  if (path === '/engage/like') return json(await setMark(env, body, ip, 'like'), 200, originOk(origin));
  if (path === '/engage/bookmark') return json(await setMark(env, body, ip, 'bookmark'), 200, originOk(origin));
  if (path === '/engage/subscribe') return json(await subscribe(env, body, ip), 200, originOk(origin));
  if (path === '/engage/comment') return json(await addComment(env, body, ip, request), 200, originOk(origin));

  return json({ ok: false, error: 'not-found' }, 404, originOk(origin));
}

async function ensureSchema(env) {
  let pending = schemaReady.get(env.DB);
  if (!pending) {
    pending = env.DB.batch(SCHEMA.map(sql => env.DB.prepare(sql))).catch(e => {
      schemaReady.delete(env.DB);
      throw e;
    });
    schemaReady.set(env.DB, pending);
  }
  return pending;
}

async function addView(env, body, ip) {
  const ns = cleanNs(body.ns);
  const slug = key(ns, cleanSlug(body.slug));
  const vid = cleanVid(body.vid, false);
  await rate(env, ip, 'view', num(env, 'VIEW_LIMIT', 60), num(env, 'RATE_WINDOW_SEC', 3600));
  const actor = await hash(env, 'view|' + (vid || 'ip:' + ip));
  const now = clock(env);
  const windowMs = ns === 'board' ? num(env, 'BOARD_VIEW_WINDOW_MS', BOARD_VIEW_WINDOW_MS) : num(env, 'VIEW_WINDOW_MS', VIEW_WINDOW_MS);
  const prev = await env.DB.prepare('SELECT at FROM marks WHERE actor = ? AND slug = ? AND kind = ?').bind(actor, slug, 'view').first();
  let counted = false;
  if (!prev || now - Number(prev.at) >= windowMs) {
    await bump(env.DB, slug, 'view', 1);
    await env.DB.prepare(
      `INSERT INTO marks (actor, slug, kind, state, at) VALUES (?, ?, 'view', 1, ?)
       ON CONFLICT(actor, slug, kind) DO UPDATE SET state = 1, at = excluded.at`
    ).bind(actor, slug, now).run();
    counted = true;
  }
  // src is accepted so external, in-site, and direct visits all take this same path.
  return { ok: true, counted, ...(await readCounts(env.DB, slug, ns, env)) };
}

async function setMark(env, body, ip, kind) {
  const ns = cleanNs(body.ns);
  const slug = key(ns, cleanSlug(body.slug));
  const vid = cleanVid(body.vid, true);
  if (typeof body.on !== 'boolean') throw err(400, 'bad-on');
  const limit = kind === 'like' ? num(env, 'LIKE_LIMIT', 40) : num(env, 'BOOKMARK_LIMIT', 40);
  await rate(env, ip, kind, limit, num(env, 'RATE_WINDOW_SEC', 3600));
  const actor = await hash(env, kind + '|' + vid);
  const now = clock(env);
  const row = await env.DB.prepare('SELECT state FROM marks WHERE actor = ? AND slug = ? AND kind = ?').bind(actor, slug, kind).first();
  const cur = row && Number(row.state) === 1 ? 1 : 0;
  const want = body.on ? 1 : 0;
  if (cur !== want) {
    await bump(env.DB, slug, kind, want === 1 ? 1 : -1);
    await env.DB.prepare(
      `INSERT INTO marks (actor, slug, kind, state, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(actor, slug, kind) DO UPDATE SET state = excluded.state, at = excluded.at`
    ).bind(actor, slug, kind, want, now).run();
  }
  return { ok: true, ...(await readCounts(env.DB, slug, ns, env)) };
}

async function subscribe(env, body, ip) {
  const email = cleanEmail(body.email);
  const lang = LANGS.has(body.lang) ? body.lang : null;
  await rate(env, ip, 'subscribe', num(env, 'SUBSCRIBE_LIMIT', 8), num(env, 'RATE_WINDOW_SEC', 3600));
  const now = new Date(clock(env)).toISOString();
  await env.DB.prepare(
    `INSERT INTO subscribers (email, lang, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET lang = COALESCE(excluded.lang, subscribers.lang), updated_at = excluded.updated_at`
  ).bind(email, lang, now, now).run();
  return { ok: true };
}

async function bump(db, slug, kind, delta) {
  if (delta > 0) {
    await db.prepare(
      `INSERT INTO counts (slug, kind, n) VALUES (?, ?, 1)
       ON CONFLICT(slug, kind) DO UPDATE SET n = n + 1`
    ).bind(slug, kind).run();
    return;
  }
  await db.prepare(
    `UPDATE counts SET n = CASE WHEN n > 0 THEN n - 1 ELSE 0 END WHERE slug = ? AND kind = ?`
  ).bind(slug, kind).run();
}

async function readCounts(db, slug, ns, env) {
  const { results } = await db.prepare('SELECT kind, n FROM counts WHERE slug = ?').bind(slug).all();
  const out = { views: 0, likes: 0, bookmarks: 0 };
  for (const row of results || []) {
    if (row.kind === 'view') out.views = Number(row.n) || 0;
    else if (row.kind === 'like') out.likes = Number(row.n) || 0;
    else if (row.kind === 'bookmark') out.bookmarks = Number(row.n) || 0;
  }
  if (ns === 'board') {
    const c = await db.prepare("SELECT COUNT(*) AS n FROM comments WHERE slug = ? AND status = 'approved'").bind(slug).first();
    out.comments = c ? Number(c.n) || 0 : 0;
    // What the page may show: the comment form only while Turnstile is configured (or in local dev).
    out.commentsOpen = commentsEnabled(env || {});
    out.sitekey = String((env && env.TURNSTILE_SITEKEY) || '');
  }
  return out;
}

function cleanNs(s) {
  if (s == null || s === '' || s === 'blog') return 'blog';
  if (s === 'board') return 'board';
  throw err(400, 'bad-ns');
}
function key(ns, slug) { return ns === 'board' ? 'board/' + slug : slug; }

/* ---------------- comments ---------------- */
export function commentsEnabled(env) {
  return !!(env.TURNSTILE_SECRET || String(env.COMMENTS_DEV_NO_CAPTCHA) === '1' || typeof env.verifyTurnstile === 'function');
}

// Plain text only: strip control characters, collapse blank runs. The page renders it with textContent,
// and the moderation page does the same, so markup in a comment is shown as text and never runs.
export function cleanText(s, max, multiline) {
  let t = String(s == null ? '' : s).normalize('NFC').replace(/\r\n?/g, '\n');
  t = t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
  t = multiline ? t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n') : t.replace(/\s+/g, ' ');
  t = t.trim();
  return Array.from(t).length > max ? null : t;
}
const LINK = /(?:https?:\/\/|www\.)/gi;
// A nickname or comment needs at least one visible character (letter, number or pictograph): blank-looking
// fillers such as U+3164 or U+2800 are not enough.
const VISIBLE_RE = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
const FILLERS = /[\u115F\u1160\u17B4\u17B5\u3164\u2800\uFFA0]/g; // Hangul fillers, Khmer inherent vowels, Braille blank: letters by category, blank to the eye
const VISIBLE = { test: t => VISIBLE_RE.test(String(t).replace(FILLERS, '')) };

async function verifyCaptcha(env, token, request) {
  if (typeof env.verifyTurnstile === 'function') return !!(await env.verifyTurnstile(token));
  if (!env.TURNSTILE_SECRET) return String(env.COMMENTS_DEV_NO_CAPTCHA) === '1';
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  if (!r.ok) return false;
  const j = await r.json();
  return !!(j && j.success === true);
}

async function addComment(env, body, ip, request) {
  if (!commentsEnabled(env)) throw err(503, 'comments-off');
  if (cleanNs(body.ns) !== 'board') throw err(400, 'bad-ns');
  const slug = key('board', cleanSlug(body.slug));
  const vid = cleanVid(body.vid, true);
  // Honeypot: a real visitor never fills this hidden field. Answer "ok" and store nothing.
  if (typeof body.website === 'string' && body.website.trim()) return { ok: true, status: 'pending' };
  const nick = cleanText(body.nick, num(env, 'COMMENT_NICK_MAX', COMMENT_NICK_MAX), false);
  const text = cleanText(body.body, num(env, 'COMMENT_BODY_MAX', COMMENT_BODY_MAX), true);
  if (!nick || !VISIBLE.test(nick)) throw err(400, 'bad-nick');
  if (!text || Array.from(text).length < COMMENT_BODY_MIN || !VISIBLE.test(text)) throw err(400, 'bad-body');
  if ((text.match(LINK) || []).length > COMMENT_MAX_LINKS || (nick.match(LINK) || []).length) throw err(400, 'too-many-links');
  const lang = LANGS.has(body.lang) ? body.lang : null;
  await rate(env, ip, 'comment', num(env, 'COMMENT_LIMIT', 5), num(env, 'RATE_WINDOW_SEC', 3600));
  if (!(await verifyCaptcha(env, body.token, request))) throw err(403, 'captcha');
  const pend = await env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE slug = ? AND status = 'pending'").bind(slug).first();
  if (pend && Number(pend.n) >= num(env, 'COMMENT_PENDING_CAP', 50)) throw err(429, 'busy');
  const vh = await hash(env, 'cv|' + vid);
  const now = clock(env);
  const dup = await env.DB.prepare('SELECT id FROM comments WHERE slug = ? AND vid_hash = ? AND body = ?').bind(slug, vh, text).first();
  if (!dup) {
    await env.DB.prepare(
      `INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).bind(slug, nick, text, lang, ip, vh, now).run();
  }
  return { ok: true, status: 'pending' };
}

async function approvedComments(db, slug) {
  const { results } = await db.prepare(
    "SELECT id, nick, body, created_at FROM comments WHERE slug = ? AND status = 'approved' ORDER BY created_at DESC, id DESC LIMIT 100"
  ).bind(slug).all();
  return (results || []).map(r => ({ id: Number(r.id), nick: r.nick, body: r.body, at: Number(r.created_at) }));
}

/* ---------------- moderation (Cloudflare Access) ---------------- */
async function moderation(request, env, url, path) {
  try {
    const user = await authenticate(request, env);
    if (!env.DB) throw err(503, 'no-db');
    await ensureSchema(env);
    if (request.method !== 'GET') {
      const origin = request.headers.get('Origin');
      const allowed = env.ALLOWED_ORIGIN || ('https://' + url.host);
      if (origin && origin !== allowed && !(isDevRequest(request, env) && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) throw err(403, 'origin');
      if (request.headers.get('X-CMS') !== '1') throw err(403, 'x-cms');
    }
    if (request.method === 'GET' && path === '/api/moderation/comments') {
      const asked = url.searchParams.get('status');
      const status = ['pending', 'approved', 'rejected'].includes(asked) ? asked : 'pending';
      const { results } = await env.DB.prepare(
        'SELECT id, slug, nick, body, lang, status, created_at, reviewed_at FROM comments WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT 200'
      ).bind(status).all();
      return json({ ok: true, user, comments: results || [] }, 200, '');
    }
    const m = path.match(/^\/api\/moderation\/comments\/(\d{1,12})$/);
    if (m && request.method === 'POST') {
      const body = await readJson(request);
      const id = Number(m[1]);
      const row = await env.DB.prepare('SELECT id FROM comments WHERE id = ?').bind(id).first();
      if (!row) throw err(404, 'not-found');
      if (body.action === 'delete') {
        await env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
      } else if (body.action === 'approve' || body.action === 'reject') {
        await env.DB.prepare('UPDATE comments SET status = ?, reviewed_at = ? WHERE id = ?')
          .bind(body.action === 'approve' ? 'approved' : 'rejected', clock(env), id).run();
      } else throw err(400, 'bad-action');
      return json({ ok: true }, 200, '');
    }
    throw err(404, 'not-found');
  } catch (e) {
    return json({ ok: false, error: e.expose ? e.message : 'error' }, e.status || 500, '');
  }
}

// Local `wrangler dev` only. DEV_ADMIN=1 (command line or .dev.vars, never wrangler.toml) skips Access, and it only
// counts while the captcha is also in a dev mode: Cloudflare's published dummy Turnstile secret (1x0000…) or
// COMMENTS_DEV_NO_CAPTCHA=1. A deployed Worker with a real TURNSTILE_SECRET therefore ignores DEV_ADMIN.
function isDevRequest(request, env) {
  if (String(env.DEV_ADMIN) !== '1') return false;
  const secret = String(env.TURNSTILE_SECRET || '');
  return /^1x0{20,}/.test(secret) || (!secret && String(env.COMMENTS_DEV_NO_CAPTCHA) === '1');
}

async function authenticate(request, env) {
  const allowed = String(env.ALLOWED_EMAIL || '').toLowerCase();
  if (!allowed) throw err(500, 'no-allowed-email');
  if (isDevRequest(request, env)) return allowed;
  // Fail closed: without TEAM_DOMAIN + POLICY_AUD a bare email header is not proof of identity.
  if (!(env.TEAM_DOMAIN && env.POLICY_AUD)) throw err(503, 'access-not-configured');
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) throw err(403, 'access-required');
  const claims = await verifyAccessJwt(token, env);
  const email = String(claims.email || '').toLowerCase();
  if (!email || email !== allowed) throw err(403, 'forbidden');
  return email;
}

let certCache = { at: 0, keys: null };
async function accessKeys(team) {
  if (certCache.keys && Date.now() - certCache.at < 3600e3) return certCache.keys;
  const r = await fetch('https://' + team + '/cdn-cgi/access/certs');
  if (!r.ok) throw err(503, 'certs');
  const { keys } = await r.json();
  certCache = { at: Date.now(), keys };
  return keys;
}
function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
function b64urlToText(s) { return new TextDecoder().decode(b64urlToBytes(s)); }
export async function verifyAccessJwt(token, env) {
  const parts = token.split('.');
  if (parts.length !== 3) throw err(403, 'jwt');
  let header, payload;
  try { header = JSON.parse(b64urlToText(parts[0])); payload = JSON.parse(b64urlToText(parts[1])); } catch { throw err(403, 'jwt'); }
  if (header.alg !== 'RS256') throw err(403, 'jwt-alg');
  const team = String(env.TEAM_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  let keys = await accessKeys(team);
  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) { certCache.keys = null; keys = await accessKeys(team); jwk = keys.find(k => k.kid === header.kid); }
  if (!jwk) throw err(403, 'jwt-kid');
  const k = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw err(403, 'jwt-sig');
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp < now - 30) throw err(403, 'jwt-exp');
  if (payload.nbf && payload.nbf > now + 30) throw err(403, 'jwt-nbf');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.POLICY_AUD)) throw err(403, 'jwt-aud');
  if (payload.iss && payload.iss !== 'https://' + team) throw err(403, 'jwt-iss');
  return payload;
}

async function rate(env, ip, bucket, limit, windowSec) {
  const now = Math.floor(clock(env) / 1000);
  const row = await env.DB.prepare('SELECT n, window_start FROM rl WHERE ip = ? AND bucket = ?').bind(ip, bucket).first();
  if (!row || now - Number(row.window_start) >= windowSec) {
    await env.DB.prepare(
      `INSERT INTO rl (ip, bucket, n, window_start) VALUES (?, ?, 1, ?)
       ON CONFLICT(ip, bucket) DO UPDATE SET n = 1, window_start = excluded.window_start`
    ).bind(ip, bucket, now).run();
    return;
  }
  if (Number(row.n) >= limit) throw err(429, 'rate');
  await env.DB.prepare('UPDATE rl SET n = n + 1 WHERE ip = ? AND bucket = ?').bind(ip, bucket).run();
}

function cleanSlug(s) {
  if (typeof s !== 'string' || s.length > 80 || !SLUG.test(s)) throw err(400, 'bad-slug');
  return s;
}
function cleanVid(s, required) {
  if (s == null || s === '') {
    if (required) throw err(400, 'vid-required');
    return '';
  }
  if (typeof s !== 'string' || !VID.test(s)) throw err(400, 'bad-vid');
  return s;
}
function cleanEmail(s) {
  if (typeof s !== 'string') throw err(400, 'bad-email');
  const email = s.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw err(400, 'bad-email');
  return email;
}

// Every POST is capped at 4 KiB, except /engage/comment: a comment of 1000 CJK characters is about 3 KB in UTF-8
// (1000 emoji about 4 KB) and a real Turnstile token adds up to 2048 characters, so it gets 8 KiB.
// The cap is measured in bytes (Content-Length and the UTF-8 length of the body), not UTF-16 units.
export const MAX_REQUEST_BYTES = 4096;
export const COMMENT_MAX_REQUEST_BYTES = 8192;
// Retention for the request-triggered cleanup (see maybePurge). No Cron Trigger is registered.
export const COMMENT_RETENTION_MS = 365 * 24 * 60 * 60 * 1000; // pending / rejected comments
export const MARK_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;     // like / view / bookmark debounce records
export const RATE_RETENTION_MS = 2 * 24 * 60 * 60 * 1000;      // per-IP rate-limit windows (the window itself is 1 hour)
async function readJson(request, max) {
  const cap = max || MAX_REQUEST_BYTES;
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > cap) throw err(413, 'too-large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > cap) throw err(413, 'too-large');
  try { return JSON.parse(text || '{}'); } catch { throw err(400, 'bad-json'); }
}

function clock(env) {
  return typeof env.now === 'function' ? Number(env.now()) : Date.now();
}
function num(env, key, fallback) {
  const n = Number(env[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function hash(env, value) {
  const data = new TextEncoder().encode(String(env.RATE_SALT || 'yuchuntsai-engage') + '|' + value);
  const buf = await crypto.subtle.digest('SHA-256', data);
  let hex = '';
  for (const b of new Uint8Array(buf)) hex += b.toString(16).padStart(2, '0');
  return hex.slice(0, 32);
}

function originOf(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return '';
  const allowed = String(env.ALLOWED_ORIGIN || 'https://yuchuntsai.com');
  if (origin === allowed || origin === 'https://yuchuntsai.com') return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return false;
}
function originOk(origin) { return origin === false ? '' : origin; }

function err(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}
function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}
function json(obj, status, origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'CDN-Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders(origin || '')
  };
  return new Response(JSON.stringify(obj), { status, headers });
}
