// Board social features: like / share / views / comments (markup, public Worker routes, moderation).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { mergeBoard, renderDetail, renderTeachingDetail, listedPins, teachingStudios } from '../admin/render.js';
import { boardSocialBlock, BOARD_ENGAGE_API, BOARD_VIEW_WINDOW_MS, UI } from '../admin/board-social.js';
import { ENGAGE_API } from '../admin/blog.js';
import worker, { SCHEMA, BOARD_VIEW_WINDOW_MS as WORKER_BOARD_WINDOW, COMMENT_BODY_MAX, COMMENT_NICK_MAX, cleanText } from '../worker/engage/worker.js';

const read = f => JSON.parse(readFileSync(new URL('../content/' + f, import.meta.url)));
const text = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const site = read('site.json');
const board = await mergeBoard(read('board.json'), async f => read(f));
const pin = listedPins(board)[0];
const page = (opts = {}) => renderDetail(site, board, pin, opts);

test('every board detail page has the social block with the Worker base and a 30-minute view window', () => {
  assert.equal(BOARD_ENGAGE_API, ENGAGE_API, 'board uses the same /engage route as the blog');
  assert.equal(BOARD_VIEW_WINDOW_MS, WORKER_BOARD_WINDOW);
  for (const p of listedPins(board).slice(0, 40)) {
    const h = renderDetail(site, board, p, {});
    assert.equal((h.match(/class="bs"/g) || []).length, 1, p.slug);
    assert.ok(h.includes('data-api="' + ENGAGE_API + '"'), p.slug);
    assert.ok(h.includes('data-view-window="1800000"'), p.slug);
    assert.ok(h.includes('assets/board-social.js'), p.slug);
    assert.ok(h.includes('data-slug="' + p.slug + '"'), p.slug);
  }
});

test('teaching studio pages do not get the board social block', () => {
  const t = read('teaching.json');
  const s = teachingStudios(t)[0];
  if (!s) return;
  const h = renderTeachingDetail(site, t, s, {});
  assert.ok(!h.includes('class="bs"'));
  assert.ok(!h.includes('board-social.js'));
});

test('controls, platforms and the Xiaohongshu note are present in all three languages', () => {
  const h = page();
  for (const k of ['like', 'liked', 'views', 'comments', 'shareHead', 'commentsHead', 'submit', 'hint', 'xhsNote', 'wechatHint', 'empty']) {
    assert.ok(h.includes('>' + UI[k]['zh-Hant'] + '<'), k + ' zh-Hant');
    assert.ok(h.includes('>' + UI[k].en + '<'), k + ' en');
  }
  assert.ok(h.includes('data-l="zh-Hans"'));
  for (const s of ['转发这件作品', '次浏览', '则留言', '留言内容', '送出留言', '用微信扫描这张 QR code', '小红书没有网页分享功能', '复制链接', '昵称', '微信', '微博', '为这件作品点赞']) assert.ok(h.includes(s), s);
  for (const bad of ['拷贝', '暱称', '网址列', '个人数据']) assert.ok(!h.includes(bad), bad);
  for (const re of [/social-plugins\.line\.me\/lineit\/share\?url=/, /facebook\.com\/sharer\/sharer\.php\?u=/, /https:\/\/x\.com\/intent\/post\?text=/, /threads\.net\/intent\/post\?text=/, /https:\/\/wa\.me\/\?text=/, /service\.weibo\.com\/share\/share\.php\?url=/]) assert.match(h, re);
  for (const k of ['native', 'wechat', 'xhs', 'copy']) assert.match(h, new RegExp('data-share="' + k + '"'));
  assert.match(h, /class="sb sb-wechat"[^>]*type|type="button" class="sb sb-wechat"/);
  assert.match(h, /class="qr-pop" hidden/);
  assert.match(h, /class="bs-form" novalidate hidden/, 'form stays hidden until the Worker says comments are open');
  assert.match(h, /class="bs-act bs-like"[^>]*hidden/, 'like / views / comment link stay hidden until the Worker answers');
  assert.ok(!/<script src="[^"]*qrcode\.js/.test(h), 'QR library loads only when the WeChat button is used');
});

test('wording rules: 項目 not 專案, no 室内置筑 in zh-Hans, no inline handlers', () => {
  const h = page();
  assert.ok(!h.includes('專案') && !h.includes('专案'));
  assert.ok(!h.includes('室内置筑'));
  const block = boardSocialBlock({ slug: 'x', url: 'https://yuchuntsai.com/board/x/', titles: { 'zh-Hant': 't', 'zh-Hans': 't', en: 't' } });
  assert.ok(!/ on[a-z]+=/i.test(block));
  for (const k of Object.keys(UI)) {
    assert.ok(!JSON.stringify(UI[k]).includes('專案'), k);
  }
});

test('only the Quiet Bar look is shipped: no variant switch, share row is inline', () => {
  const h = boardSocialBlock({ slug: 's', url: 'https://yuchuntsai.com/board/s/', titles: { 'zh-Hant': '甲', 'zh-Hans': '甲', en: 'A' } });
  assert.doesNotMatch(h, /data-v=/);
  assert.doesNotMatch(h, /bs-sharetoggle/);
  assert.match(h, /class="bs-share"/);
  assert.match(h, /class="bs-bar"/);
  const css = text('style.css');
  assert.doesNotMatch(css, /data-v="b"|\[data-v=/);
  assert.doesNotMatch(css, /bs-sharetoggle/);
});

test('title text and slug are escaped in the markup', () => {
  const h = boardSocialBlock({ slug: 's', url: 'https://yuchuntsai.com/board/s/', titles: { 'zh-Hant': '</script><img src=x onerror=1>', en: 'x' } });
  assert.ok(!h.includes('</script><img'));
  assert.ok(h.includes('\\u003c/script>'));
});

test('CSS: numbers and units never break, 44px targets, focus ring, disabled state, 390px rules', () => {
  const css = text('style.css');
  assert.match(css, /\.bs-act\{[^}]*white-space:nowrap/);
  assert.match(css, /\.bs-act\{[^}]*min-height:44px/);
  assert.match(css, /\.bs-time\{[^}]*white-space:nowrap/);
  assert.match(css, /\.bs-act:focus-visible/);
  assert.match(css, /\.bs-act:disabled\{[^}]*opacity/);
  assert.match(css, /\.bs-ct\{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /@media\(max-width:700px\)\{\s*\.bs\{/);
});

test('share click handler declares sharePanel (no ReferenceError)', () => {
  const js = text('assets/board-social.js');
  assert.match(js, /var sharePanel = q\('\.bs-share'\)/);
  assert.doesNotMatch(js, /bs-sharetoggle|share-open/);
});

test('client scripts write server text with textContent only', () => {
  for (const f of ['assets/board-social.js', 'admin/comments.html']) {
    const s = text(f);
    assert.ok(!/\.innerHTML\s*=/.test(s), f + ' must not assign innerHTML');
    assert.ok(!/insertAdjacentHTML|document\.write|outerHTML\s*=/.test(s), f);
  }
  assert.match(text('assets/board-social.js'), /ct\.textContent = c\.body/);
  assert.match(text('admin/comments.html'), /b\.textContent = c\.body/);
});

/* ---------- Worker ---------- */
function d1(db) {
  function wrap(sql, params) {
    return {
      bind(...more) { return wrap(sql, more); },
      async first() { const row = db.prepare(sql).get(...params); return row === undefined ? null : row; },
      async all() { return { results: db.prepare(sql).all(...params) }; },
      async run() { const info = db.prepare(sql).run(...params); return { success: true, meta: { changes: info.changes } }; }
    };
  }
  return { prepare(sql) { return wrap(sql, []); }, batch(stmts) { return Promise.all(stmts.map(s => s.run())); } };
}
const DUMMY = '1x0000000000000000000000000000000AA';
function makeEnv(over = {}) {
  const db = new DatabaseSync(':memory:');
  let t = 1_800_000_000_000;
  const env = { DB: d1(db), ALLOWED_ORIGIN: 'https://yuchuntsai.com', RATE_SALT: 'test-salt', ALLOWED_EMAIL: 'yuchuntsai@sjarchdesign.page', TURNSTILE_SECRET: 'real-secret', TURNSTILE_SITEKEY: 'site-key',
    verifyTurnstile: async tok => tok === 'good', now: () => t, ...over };
  env.advance = ms => { t += ms; };
  return { env, db };
}
function req(path, { method = 'GET', body, ip = '203.0.113.10', origin = 'https://yuchuntsai.com', headers = {} } = {}) {
  const h = { Origin: origin, 'CF-Connecting-IP': ip, ...headers };
  if (!origin) delete h.Origin;
  if (method !== 'GET') h['Content-Type'] = 'application/json';
  return new Request('https://yuchuntsai.com' + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
}
async function call(env, path, opts) {
  const res = await worker.fetch(req(path, opts), env);
  return { status: res.status, json: await res.json() };
}
const B = { ns: 'board', slug: 'a-body-without-rights' };
const vidN = n => 'vid-' + String(n).padStart(8, '0');
const comment = (over = {}) => ({ ...B, vid: vidN(1), nick: '小林', body: '很有力量的作品。', lang: 'zh-Hant', token: 'good', ...over });
async function approveAll(env) {
  const devEnv = { ...env, DEV_ADMIN: '1', TURNSTILE_SECRET: DUMMY };
  const list = await call(devEnv, '/api/moderation/comments?status=pending', { ip: '', headers: { 'CF-Connecting-IP': '' } });
  for (const c of list.json.comments) await call(devEnv, '/api/moderation/comments/' + c.id, { method: 'POST', body: { action: 'approve' }, headers: { 'X-CMS': '1' } });
  return list.json.comments.length;
}

test('schema creates the comments table and index', () => {
  const db = new DatabaseSync(':memory:');
  for (const sql of SCHEMA) db.exec(sql);
  const cols = db.prepare('PRAGMA table_info(comments)').all().map(c => c.name);
  for (const c of ['id', 'slug', 'nick', 'body', 'lang', 'status', 'ip_hash', 'vid_hash', 'created_at', 'reviewed_at']) assert.ok(cols.includes(c), c);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='comments_slug_status'").get());
  const schemaSql = text('worker/engage/schema.sql');
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS comments/);
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS meta/);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get());
});

test('board counters are separate from blog counters; one like per browser; counts show comments only for board', async () => {
  const { env } = makeEnv();
  const blog = await call(env, '/engage/like', { method: 'POST', body: { slug: B.slug, vid: vidN(1), on: true } });
  assert.deepEqual([blog.json.likes, 'comments' in blog.json], [1, false]);
  const first = await call(env, '/engage/like', { method: 'POST', body: { ...B, vid: vidN(1), on: true } });
  assert.equal(first.json.likes, 1);
  const again = await call(env, '/engage/like', { method: 'POST', body: { ...B, vid: vidN(1), on: true } });
  assert.equal(again.json.likes, 1, 'the same browser cannot like twice');
  const other = await call(env, '/engage/like', { method: 'POST', body: { ...B, vid: vidN(2), on: true } });
  assert.equal(other.json.likes, 2);
  const undo = await call(env, '/engage/like', { method: 'POST', body: { ...B, vid: vidN(2), on: false } });
  assert.equal(undo.json.likes, 1);
  const counts = await call(env, '/engage/counts?ns=board&slug=' + B.slug);
  assert.equal(counts.json.likes, 1);
  assert.equal(counts.json.comments, 0);
  assert.equal(counts.json.commentsOpen, true);
  assert.equal(counts.json.sitekey, 'site-key');
  const blogCounts = await call(env, '/engage/counts?slug=' + B.slug);
  assert.equal(blogCounts.json.likes, 1);
  assert.ok(!('commentsOpen' in blogCounts.json));
  assert.equal((await call(env, '/engage/counts?ns=nope&slug=x')).status, 400);
});

test('board views count once per browser per 30 minutes', async () => {
  const { env } = makeEnv();
  const v = () => call(env, '/engage/view', { method: 'POST', body: { ...B, vid: vidN(7) } });
  assert.equal((await v()).json.views, 1);
  env.advance(29 * 60 * 1000);
  const r2 = await v();
  assert.deepEqual([r2.json.counted, r2.json.views], [false, 1]);
  env.advance(2 * 60 * 1000);
  const r3 = await v();
  assert.deepEqual([r3.json.counted, r3.json.views], [true, 2]);
  const blogView = await call(env, '/engage/view', { method: 'POST', body: { slug: B.slug, vid: vidN(7) } });
  assert.equal(blogView.json.views, 1, 'blog key is separate and has its own 12 h window');
});

test('comments: held as pending, public only after approval, plain text, limits', async () => {
  const { env, db } = makeEnv();
  const ok = await call(env, '/engage/comment', { method: 'POST', body: comment() });
  assert.deepEqual([ok.status, ok.json.status], [200, 'pending']);
  assert.deepEqual((await call(env, '/engage/comments?ns=board&slug=' + B.slug)).json.comments, [], 'pending comments are not public');
  assert.equal((await call(env, '/engage/counts?ns=board&slug=' + B.slug)).json.comments, 0);
  assert.equal(await approveAll(env), 1);
  const list = (await call(env, '/engage/comments?ns=board&slug=' + B.slug)).json.comments;
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['at', 'body', 'id', 'nick'], 'no hashes or addresses are returned');
  assert.equal((await call(env, '/engage/counts?ns=board&slug=' + B.slug)).json.comments, 1);
  // personal data: only hashes are stored
  const row = db.prepare('SELECT * FROM comments').get();
  assert.ok(!JSON.stringify(row).includes('203.0.113.10'));
  assert.match(row.ip_hash, /^[0-9a-f]{32}$/);
  assert.match(row.vid_hash, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(row).includes(vidN(1)));
  // markup is kept as text, never interpreted, control characters removed
  const x = await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(2), nick: '<b>x</b>', body: '<img src=x onerror=alert(1)>\u0000\u202E hi' }) });
  assert.equal(x.status, 200);
  const stored = db.prepare('SELECT nick, body FROM comments WHERE id = 2').get();
  assert.equal(stored.nick, '<b>x</b>');
  assert.equal(stored.body, '<img src=x onerror=alert(1)> hi');
  // limits
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), body: 'x'.repeat(COMMENT_BODY_MAX + 1) }) })).json.error, 'bad-body');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), nick: 'n'.repeat(COMMENT_NICK_MAX + 1) }) })).json.error, 'bad-nick');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), nick: '  ' }) })).json.error, 'bad-nick');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), body: 'a' }) })).json.error, 'bad-body');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), body: 'see http://a.example http://b.example http://c.example' }) })).json.error, 'too-many-links');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(3), slug: 'Bad Slug' }) })).json.error, 'bad-slug');
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: { ...comment(), ns: 'blog' } })).json.error, 'bad-ns');
  assert.equal(cleanText('a'.repeat(5), 4, false), null);
  assert.equal(cleanText('  a \n b  ', 10, false), 'a b');
});

test('comments: Turnstile is required, honeypot stores nothing, duplicates collapse, comments stay off without a secret', async () => {
  const { env, db } = makeEnv();
  const bad = await call(env, '/engage/comment', { method: 'POST', body: comment({ token: 'bad' }) });
  assert.deepEqual([bad.status, bad.json.error], [403, 'captcha']);
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ token: '' }) })).status, 403);
  const hp = await call(env, '/engage/comment', { method: 'POST', body: comment({ website: 'http://spam.example' }) });
  assert.equal(hp.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments').get().n, 0);
  await call(env, '/engage/comment', { method: 'POST', body: comment() });
  await call(env, '/engage/comment', { method: 'POST', body: comment() });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments').get().n, 1);
  const off = makeEnv({ TURNSTILE_SECRET: '', verifyTurnstile: undefined });
  const r = await call(off.env, '/engage/comment', { method: 'POST', body: comment() });
  assert.deepEqual([r.status, r.json.error], [503, 'comments-off']);
  const counts = await call(off.env, '/engage/counts?ns=board&slug=' + B.slug);
  assert.equal(counts.json.commentsOpen, false, 'the page hides the form and keeps likes / views / sharing');
  assert.equal(counts.json.likes, 0);
});

test('comments: per-IP rate limit and per-work pending cap', async () => {
  const { env } = makeEnv({ COMMENT_LIMIT: '3', COMMENT_PENDING_CAP: '4' });
  for (let i = 0; i < 3; i++) assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(i), body: 'hello ' + i }) })).status, 200);
  assert.equal((await call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(9), body: 'hello 9' }) })).status, 429);
  const o = (n, ip) => call(env, '/engage/comment', { method: 'POST', ip, body: comment({ vid: vidN(20 + n), body: 'other ' + n }) });
  assert.equal((await o(1, '198.51.100.1')).status, 200);
  const capped = await o(2, '198.51.100.2');
  assert.deepEqual([capped.status, capped.json.error], [429, 'busy']);
});

test('moderation: only the Access-authenticated account; fails closed; dev bypass never works with a real secret', async () => {
  const { env } = makeEnv();
  await call(env, '/engage/comment', { method: 'POST', body: comment() });
  const get = (e, h) => call(e, '/api/moderation/comments?status=pending', { headers: h || {} });
  assert.equal((await get(env)).status, 503, 'no TEAM_DOMAIN / POLICY_AUD: fail closed, a bare header is not proof');
  assert.equal((await get({ ...env, TEAM_DOMAIN: 't.cloudflareaccess.com', POLICY_AUD: 'aud' })).status, 403, 'missing JWT');
  assert.equal((await get({ ...env, TEAM_DOMAIN: 't.cloudflareaccess.com', POLICY_AUD: 'aud' }, { 'Cf-Access-Jwt-Assertion': 'a.b.c' })).status, 403, 'bad JWT');
  assert.equal((await get({ ...env, TEAM_DOMAIN: 't.cloudflareaccess.com', POLICY_AUD: 'aud' }, { 'Cf-Access-Authenticated-User-Email': 'yuchuntsai@sjarchdesign.page' })).status, 403, 'email header alone is not accepted');
  assert.equal((await get({ ...env, DEV_ADMIN: '1' })).status, 503, 'DEV_ADMIN is ignored while TURNSTILE_SECRET is a real secret');
  const dev = { ...env, DEV_ADMIN: '1', TURNSTILE_SECRET: DUMMY };
  const ok = await get(dev);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.comments.length, 1);
  assert.ok('body' in ok.json.comments[0]);
  // writes need X-CMS and a same-origin Origin
  const id = ok.json.comments[0].id;
  assert.equal((await call(dev, '/api/moderation/comments/' + id, { method: 'POST', body: { action: 'approve' } })).status, 403);
  assert.equal((await call(dev, '/api/moderation/comments/' + id, { method: 'POST', origin: 'https://evil.example', body: { action: 'approve' }, headers: { 'X-CMS': '1' } })).status, 403);
  assert.equal((await call(dev, '/api/moderation/comments/' + id, { method: 'POST', body: { action: 'nope' }, headers: { 'X-CMS': '1' } })).status, 400);
  assert.equal((await call(dev, '/api/moderation/comments/999', { method: 'POST', body: { action: 'approve' }, headers: { 'X-CMS': '1' } })).status, 404);
  assert.equal((await call(dev, '/api/moderation/comments/' + id, { method: 'POST', body: { action: 'reject' }, headers: { 'X-CMS': '1' } })).status, 200);
  assert.equal((await call(dev, '/api/moderation/comments?status=rejected')).json.comments.length, 1);
  assert.equal((await call(dev, '/api/moderation/comments/' + id, { method: 'POST', body: { action: 'delete' }, headers: { 'X-CMS': '1' } })).status, 200);
  assert.equal((await call(dev, '/api/moderation/comments?status=rejected')).json.comments.length, 0);
});

test('wrangler config: entry exports only the handler; moderation route and Access identifiers are set', () => {
  const toml = text('worker/engage/wrangler.toml');
  assert.match(toml, /main = "entry\.js"/);
  assert.match(toml, /yuchuntsai\.com\/api\/moderation\/\*/);
  assert.match(toml, /ALLOWED_EMAIL = "yuchuntsai@sjarchdesign\.page"/);
  assert.match(toml, /TURNSTILE_SITEKEY = ""/);
  assert.ok(!/TURNSTILE_SECRET\s*=/.test(toml), 'the secret is never written to the repo');
  assert.equal(text('worker/engage/entry.js').match(/export /g).length, 1);
});

/* ---------- QA round 2 (board_social_QA, 2026-12-05): B1, R1–R5, S1, S2 ---------- */
import vm from 'node:vm';
import { injectHans } from '../admin/hans.js';
import { COMMENT_MAX_REQUEST_BYTES, MAX_REQUEST_BYTES, COMMENT_RETENTION_MS, MARK_RETENTION_MS, RATE_RETENTION_MS, PURGE_INTERVAL_MS, PURGE_META_KEY, purgeExpired, maybePurge } from '../worker/engage/worker.js';

test('B1: /privacy/ names the board data collected (comments, hashed IP, Turnstile, yct-board-social) in all three languages, and no longer says the site sets no cookies without qualification', () => {
  const p = text('privacy/index.html');
  const hans = injectHans(p, { legal: true });
  const zh = ['留言', '暱稱', '留言內容', '經雜湊處理的 IP 位址', '經雜湊處理的瀏覽器識別碼', 'Cloudflare Turnstile', 'challenges.cloudflare.com', 'yct-board-social', 'cf_clearance', 'cf.turnstile.u', '待審', '作品頁'];
  for (const k of zh) assert.ok(p.includes(k), 'zh-Hant: ' + k);
  const en = ['Comments:', 'nickname', 'hashed IP address', 'hashed browser ID', 'Cloudflare Turnstile', 'challenges.cloudflare.com', 'yct-board-social', 'cf_clearance', 'cf.turnstile.u', 'pending', 'work page'];
  for (const k of en) assert.ok(p.includes(k), 'en: ' + k);
  const hs = ['留言', '昵称', '经哈希处理的 IP 地址', 'Cloudflare Turnstile', 'yct-board-social', '作品页', '待审'];
  for (const k of hs) assert.ok(hans.includes(k), 'zh-Hans: ' + k);
  // the old unqualified sentence is gone; the page points to Turnstile's cookie / storage section instead
  assert.ok(!p.includes('本站程式碼也不設定 Cookie'));
  assert.ok(p.includes('本站自己的程式碼不設定 Cookie'));
  assert.ok(p.includes('its own code sets no cookies. Cookies or browser storage that Cloudflare and Turnstile may use'));
  // retention and deletion for comments are stated
  assert.ok(p.includes('作品頁留言：審核通過而公開的留言'));
  assert.ok(p.includes('滿 1&nbsp;年後自動刪除'));
  assert.ok(p.includes('deleted automatically after they reach 1&nbsp;year'));
  assert.ok(!p.includes('最長保存 1 年') && !p.includes('for at most 1 year'));
  assert.ok(!p.includes('次月初') && !p.includes('following month'));
  assert.ok(p.includes('滿 90&nbsp;天後自動刪除') && p.includes('kept for 90&nbsp;days and then deleted automatically'));
  assert.ok(p.includes('滿 2&nbsp;天後自動刪除') && p.includes('kept for 2&nbsp;days and then deleted automatically'));
  assert.ok(p.includes('上述刪除由系統每日檢查') && p.includes('These deletions are checked daily'));
  assert.ok(p.includes('會延至下次使用時處理') && p.includes('may wait until the next use'));
  assert.ok(p.includes('即上述儲存在 localStorage 的隨機識別碼'));
  assert.ok(p.includes('that is, the random ID stored in localStorage described above'));
  assert.ok(p.includes('生效日期：2026-12-10') && p.includes('Effective date: 2026-12-10'));
  assert.ok(!p.includes('生效日期：上線當日'));
  assert.ok(!p.includes('計數用的雜湊資料保存 1 年'));
  assert.ok(p.includes('刪除留言：寄信至'));
  // what the code really stores matches the policy
  const sql = text('worker/engage/schema.sql');
  for (const col of ['nick', 'body', 'lang', 'status', 'ip_hash', 'vid_hash', 'created_at']) assert.ok(sql.includes(col + ' '), 'comments column ' + col);
  assert.match(text('assets/board-social.js'), /var KEY = 'yct-board-social'/);
  assert.match(text('assets/board-social.js'), /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
  assert.ok(!/document\.cookie/.test(text('assets/board-social.js')));
});

test('R1: /engage/comment takes up to 8 KiB (1000 CJK characters + a 1300-character Turnstile token), every other POST stays at 4 KiB, over 8 KiB is 413', async () => {
  assert.equal(COMMENT_MAX_REQUEST_BYTES, 8192);
  assert.equal(MAX_REQUEST_BYTES, 4096);
  const { env } = makeEnv({ verifyTurnstile: async tok => tok.length > 1000 });
  const tok = 'T'.repeat(1300);
  const cjk = '設'.repeat(1000);
  assert.ok(new TextEncoder().encode(JSON.stringify(comment({ body: cjk, token: tok }))).length > 4096, 'the case really exceeds the old 4 KiB cap');
  const a = await call(env, '/engage/comment', { method: 'POST', body: comment({ body: cjk, token: tok, vid: vidN(11) }), ip: '203.0.113.21' });
  assert.equal(a.status, 200); assert.equal(a.json.status, 'pending');
  const emoji = '🙂'.repeat(1000);
  const b = await call(env, '/engage/comment', { method: 'POST', body: comment({ body: emoji, token: tok, vid: vidN(12) }), ip: '203.0.113.22' });
  assert.equal(b.status, 200);
  const worst = await call(env, '/engage/comment', { method: 'POST', body: comment({ body: cjk, nick: '設'.repeat(30), token: 'T'.repeat(2048), vid: vidN(13) }), ip: '203.0.113.23' });
  assert.equal(worst.status, 200, '1000 CJK + 30-character nickname + a 2048-character token (the Turnstile maximum)');
  const big = await call(env, '/engage/comment', { method: 'POST', body: comment({ body: 'x', token: 'T'.repeat(9000), vid: vidN(14) }), ip: '203.0.113.24' });
  assert.equal(big.status, 413); assert.equal(big.json.error, 'too-large');
  // like / view / subscribe are still held to 4 KiB
  const like = await call(env, '/engage/like', { method: 'POST', body: { ...B, vid: vidN(15), on: true, pad: 'p'.repeat(5000) }, ip: '203.0.113.25' });
  assert.equal(like.status, 413);
  // the front end names the problem instead of "failed to send"
  const js = text('assets/board-social.js');
  assert.match(js, /r\.status === 413\) e2 = 'too-large'/);
  assert.match(js, /errTooLarge/);
  for (const l of ['zh-Hant', 'zh-Hans', 'en']) assert.ok(page().includes('data-m="errTooLarge"') && new RegExp('data-m="errTooLarge"[^]*?data-l="' + l + '"').test(page()));
});

test('S1/S2: ZWJ and ZWNJ survive (family emoji, Persian), bidi and zero-width space are still removed, blank-looking nicknames and comments are refused', async () => {
  const family = '👨‍👩‍👧‍👦';
  assert.equal(cleanText(family + ' 一家人', 50, false), family + ' 一家人');
  assert.equal(cleanText('می\u200Cخواهم', 50, false), 'می\u200Cخواهم');
  assert.equal(cleanText('a\u200Bb\u202Ec\u2066d\uFEFFe', 50, false), 'abcde');
  const { env } = makeEnv();
  let n = 20;
  const send = over => call(env, '/engage/comment', { method: 'POST', body: comment({ vid: vidN(++n), ...over }), ip: '198.51.100.' + n });
  assert.equal((await send({ nick: '\u3164' })).json.error, 'bad-nick');
  assert.equal((await send({ nick: '\u2800\u2800' })).json.error, 'bad-nick');
  assert.equal((await send({ body: '\u3164\u2800' })).json.error, 'bad-body');
  assert.equal((await send({ body: '。。！！' })).json.error, 'bad-body');
  assert.equal((await send({ nick: family, body: '很棒 ' + family })).status, 200);
});

test('R2: space for the bar and the comments is reserved before the Worker answers; released once if there is no back end', () => {
  const css = text('style.css'), js = text('assets/board-social.js'), html = page();
  assert.match(css, /\.bs-bar\{[^}]*min-height:50px/);
  assert.match(css, /\.bs-comments\{min-height:730px\}/);
  assert.match(css, /\.bs-comments\{min-height:760px\}/);
  assert.match(css, /\.bs-off-bar \.bs-bar,\.bs-off-cm \.bs-comments\{display:none\}/);
  assert.match(css, /\.bs-off-bar-hold \.bs-bar,\.bs-off-cm-hold \.bs-comments\{visibility:hidden\}/);
  assert.match(css, /@media \(scripting:none\)\{\.bs-bar,\.bs-comments\{display:none\}\}/);
  assert.match(css, /\.bs-ts\{[^}]*min-height:65px/);
  assert.ok(!/<div class="bs-comments"[^>]*hidden/.test(html), 'the comments section is no longer hidden until the Worker answers');
  assert.match(js, /classList\.add\('bs-live'\)/); assert.match(js, /classList\.add\('bs-off'\)/);
  // the list is fetched before the first paint, so the list and the form arrive together
  assert.match(js, /function reveal\(j\)/);
});

/* A tiny DOM, enough to run assets/board-social.js and look at what it does with each Worker. */
function fakeEl(name) {
  const attrs = {}, cls = new Set(), kids = {};
  const el = {
    name, hidden: false, textContent: '', value: '', disabled: false, style: {}, children: [], _attrs: attrs,
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: c => cls.has(c), _set: cls },
    getAttribute: k => (k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = String(v); }, hasAttribute: k => k in attrs, removeAttribute: k => { delete attrs[k]; },
    getBoundingClientRect: () => ({ top: 5000, bottom: 5050 }), addEventListener() {}, appendChild(c) { el.children.push(c); return c; }, removeChild() {}, focus() {}, contains: () => false, closest: () => null,
    querySelector: sel => (kids[sel] = kids[sel] || fakeEl(sel)), querySelectorAll: () => []
  };
  return el;
}
function runBoardScript(workerReply, { api = 'https://x.test/engage', store = {} } = {}) {
  const root = fakeEl('.bs'); root._attrs['data-slug'] = 'whale'; root._attrs['data-api'] = api; root._attrs['data-view-window'] = '1800000';
  root.querySelector('.bs-data').textContent = '{"title":{"zh-Hant":"鯨"}}';
  const calls = [];
  const fetch = (url, o) => { const m = (o && o.method) || 'GET'; calls.push(m + ' ' + url.replace(api, '')); const j = workerReply(m, url); return Promise.resolve({ status: j ? 200 : 500, json: () => Promise.resolve(j) }); };
  const doc = { documentElement: fakeEl('html'), readyState: 'complete', querySelector: s => (s === '.bs[data-slug]' ? root : null), createElement: n => fakeEl(n), head: fakeEl('head'), body: fakeEl('body'), addEventListener() {} };
  doc.documentElement._attrs['data-lang'] = 'zh-Hant';
  const ctx = { document: doc, window: null, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, navigator: {}, location: { href: 'https://yuchuntsai.com/board/whale/' }, fetch, URL, setTimeout, Promise, JSON, Array, Number, String, Date, Math, Uint8Array, Object, encodeURIComponent, isNaN, console, crypto: { getRandomValues: a => a } };
  ctx.window = ctx; ctx.innerHeight = 800; ctx.window.matchMedia = () => ({ matches: false });
  vm.runInNewContext(text('assets/board-social.js'), ctx);
  return { root, calls, store };
}
const tick = () => new Promise(r => setTimeout(r, 20));

test('R3: an old Worker (no commentsOpen) shows nothing and writes nothing; the board-aware Worker is read first, then the view is counted', async () => {
  const oldW = runBoardScript((m, u) => ({ ok: true, views: 5, likes: 1, bookmarks: 0 }));
  await tick();
  assert.deepEqual(oldW.calls, ['GET /counts?ns=board&slug=whale'], 'only a read: no POST /view reaches the old Worker, so no blog counter is touched');
  assert.ok(oldW.root.classList.contains('bs-off') && !oldW.root.classList.contains('bs-live'));
  const down = runBoardScript(() => null);
  await tick();
  assert.deepEqual(down.calls, ['GET /counts?ns=board&slug=whale']);
  assert.ok(down.root.classList.contains('bs-off'));
  const good = runBoardScript((m, u) => ({ ok: true, views: m === 'POST' ? 6 : 5, likes: 1, bookmarks: 0, comments: 0, commentsOpen: false, sitekey: '' }));
  await tick(); await tick();
  assert.deepEqual(good.calls, ['GET /counts?ns=board&slug=whale', 'POST /view']);
  assert.ok(good.root.classList.contains('bs-live') && !good.root.classList.contains('bs-off'));
  assert.ok(JSON.parse(good.store['yct-board-social']).views.whale, 'the view time is saved only after a board-aware answer');
  // viewed 5 minutes ago: numbers are read and shown, no second view is written
  const recent = runBoardScript(() => ({ ok: true, views: 5, likes: 1, bookmarks: 0, comments: 0, commentsOpen: true, sitekey: 'k' }),
    { store: { 'yct-board-social': JSON.stringify({ vid: 'abcdef0123456789', views: { whale: Date.now() - 5 * 60 * 1000 } }) } });
  await tick(); await tick();
  assert.deepEqual(recent.calls, ['GET /counts?ns=board&slug=whale']);
  assert.ok(recent.root.classList.contains('bs-live'));
});

test('R3: README and QA-PACKAGE state the hard rule: deploy and confirm the Worker first, then merge the site', () => {
  for (const f of ['worker/engage/README.md']) assert.ok(text(f).includes('先部署 Worker'), f);
  const s = text('worker/engage/README.md');
  assert.match(s, /commentsOpen/);
  assert.match(s, /先部署 Worker.*再合併網站/s);
});

test('R4: the WeChat QR dialog has an accessible name and description, traps Tab, closes on Esc, and returns focus to the button', () => {
  const html = page(), js = text('assets/board-social.js');
  assert.match(html, /<div class="qr-pop" hidden role="dialog" aria-modal="true" aria-labelledby="bs-qr-title" aria-describedby="bs-qr-hint">/);
  assert.match(html, /id="bs-qr-title"/); assert.match(html, /id="bs-qr-hint"/);
  assert.match(js, /e\.key === 'Escape'/); assert.match(js, /e\.key === 'Tab'/); assert.match(js, /e\.shiftKey/);
  assert.match(js, /pop\._focus = document\.activeElement/); assert.match(js, /pop\._focus\.focus\(\)/);
  assert.match(js, /addEventListener\('focusin'/);
});

test('R5: when Turnstile cannot load, the visitor gets a clear message in all three languages instead of "complete the verification above"', () => {
  const html = page(), js = text('assets/board-social.js');
  assert.match(html, /data-m="errCaptchaLoad"/);
  for (const [l, s] of [['zh-Hant', '驗證元件無法載入，所在網路可能無法連到 Cloudflare 驗證，暫時無法留言'], ['zh-Hans', '验证组件无法加载，所在网络可能无法连到 Cloudflare 验证，暂时无法留言'], ['en', 'could not be loaded']]) {
    assert.ok(new RegExp('data-m="errCaptchaLoad"[^]*?data-l="' + l + '"[^>]*>[^<]*' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(html), l);
  }
  assert.match(js, /tsFailed = true/);
  assert.match(js, /fmsg\('errCaptchaLoad', 'err'\)/);
  assert.match(js, /setTimeout\(function \(\) \{ if \(!done && !window\.turnstile\) fail\(\); \}, 12000\)/);
  assert.match(js, /'error-callback'/);
  // the generic "complete the verification above" is only used when the widget really is on the page
  assert.match(js, /else fmsg\('errCaptcha', 'err'\);/);
  assert.ok(!UI.errCaptchaLoad['zh-Hant'].includes('專案'));
});

test('F1: wrangler.toml has no cron triggers; retention windows are unchanged', () => {
  assert.equal(COMMENT_RETENTION_MS, 365 * 24 * 60 * 60 * 1000);
  assert.equal(MARK_RETENTION_MS, 90 * 24 * 60 * 60 * 1000);
  assert.equal(RATE_RETENTION_MS, 2 * 24 * 60 * 60 * 1000);
  assert.equal(PURGE_INTERVAL_MS, 24 * 60 * 60 * 1000);
  const toml = text('worker/engage/wrangler.toml');
  assert.doesNotMatch(toml, /\[triggers\]/);
  assert.doesNotMatch(toml, /\bcrons\b/);
  const readme = text('worker/engage/README.md');
  assert.match(readme, /請求順帶觸發/);
  assert.match(readme, /備援/);
  assert.ok(readme.includes('不註冊 Cron Trigger'));
  assert.ok(!readme.includes('0 16 1 * *'));
});

test('F1: purgeExpired deletes pending/rejected comments older than 1 year and marks older than 90 days; approved comments and recent marks stay', async () => {
  const { env, db } = makeEnv();
  const now = env.now();
  const y = now - COMMENT_RETENTION_MS - 1000;
  const almost = now - COMMENT_RETENTION_MS + 86_400_000; // 1 day short of 1 year
  const oldMark = now - MARK_RETENTION_MS - 1000;
  const newMark = now - 10 * 24 * 60 * 60 * 1000;
  const oldRl = Math.floor((now - RATE_RETENTION_MS - 1000) / 1000);
  const newRl = Math.floor((now - 60 * 60 * 1000) / 1000);

  await purgeExpired(env); // creates the schema on a fresh database
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'A', 'old pending', 'zh-Hant', 'pending', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'B', 'old rejected', 'zh-Hant', 'rejected', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'C', 'old approved', 'zh-Hant', 'approved', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'D', 'recent pending', 'zh-Hant', 'pending', 'i', 'v', ?)"
  ).bind('board/a', almost).run();
  await env.DB.prepare("INSERT INTO marks (actor, slug, kind, state, at) VALUES ('x', 'board/a', 'like', 1, ?)").bind(oldMark).run();
  await env.DB.prepare("INSERT INTO marks (actor, slug, kind, state, at) VALUES ('y', 'board/a', 'like', 1, ?)").bind(newMark).run();
  await env.DB.prepare("INSERT INTO marks (actor, slug, kind, state, at) VALUES ('z', 'board/a', 'view', 1, ?)").bind(oldMark).run();
  await env.DB.prepare("INSERT INTO rl (ip, bucket, n, window_start) VALUES ('h1', 'comment', 3, ?)").bind(oldRl).run();
  await env.DB.prepare("INSERT INTO rl (ip, bucket, n, window_start) VALUES ('h2', 'comment', 1, ?)").bind(newRl).run();
  await env.DB.prepare("INSERT INTO counts (slug, kind, n) VALUES ('board/a', 'like', 9)").run();

  const r = await purgeExpired(env);
  assert.equal(r.ok, true);
  assert.equal(r.comments, 2, 'old pending + old rejected');
  assert.equal(r.marks, 2, 'old like + old view');
  assert.equal(r.rl, 1);
  const left = db.prepare('SELECT nick, status FROM comments ORDER BY nick').all();
  assert.deepEqual(left.map(x => x.nick + ':' + x.status), ['C:approved', 'D:pending']);
  const marks = db.prepare('SELECT actor, kind FROM marks ORDER BY actor').all();
  assert.deepEqual(marks.map(x => x.actor + ':' + x.kind), ['y:like']);
  const rl = db.prepare('SELECT ip FROM rl ORDER BY ip').all();
  assert.deepEqual(rl.map(x => x.ip), ['h2']);
  assert.equal(db.prepare("SELECT n FROM counts WHERE slug = 'board/a' AND kind = 'like'").get().n, 9);

  // scheduled handler is kept as a backup; a second run deletes nothing more
  let waited;
  const ev = await worker.scheduled({}, env, { waitUntil(p) { waited = p; } });
  assert.equal((await waited).comments, 0);
  assert.equal((await ev).ok, true);
});

test('F1: maybePurge runs at most once in 24 hours, deletes only expired rows, and fetch uses waitUntil', async () => {
  const { env, db } = makeEnv();
  const now = env.now();
  const y = now - COMMENT_RETENTION_MS - 1000;
  const almost = now - COMMENT_RETENTION_MS + 10 * 86_400_000; // 10 days short of 1 year, still unexpired after a 24h advance
  const oldMark = now - MARK_RETENTION_MS - 1000;
  const newMark = now - 10 * 24 * 60 * 60 * 1000;
  await purgeExpired(env);
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'A', 'old pending', 'zh-Hant', 'pending', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'C', 'old approved', 'zh-Hant', 'approved', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'D', 'recent pending', 'zh-Hant', 'pending', 'i', 'v', ?)"
  ).bind('board/a', almost).run();
  await env.DB.prepare("INSERT INTO marks (actor, slug, kind, state, at) VALUES ('x', 'board/a', 'like', 1, ?)").bind(oldMark).run();
  await env.DB.prepare("INSERT INTO marks (actor, slug, kind, state, at) VALUES ('y', 'board/a', 'like', 1, ?)").bind(newMark).run();
  await env.DB.prepare("INSERT INTO counts (slug, kind, n) VALUES ('board/a', 'like', 9)").run();

  let waited;
  const first = await maybePurge(env, { waitUntil(p) { waited = p; } });
  assert.equal(first.ok, true);
  assert.equal(first.scheduled, true);
  const ran = await waited;
  assert.equal(ran.ok, true);
  assert.equal(ran.comments, 1, 'old pending only');
  assert.equal(ran.marks, 1, 'old like only');
  assert.deepEqual(db.prepare('SELECT nick FROM comments ORDER BY nick').all().map(x => x.nick), ['C', 'D']);
  assert.deepEqual(db.prepare('SELECT actor FROM marks').all().map(x => x.actor), ['y']);
  assert.equal(db.prepare("SELECT n FROM counts WHERE slug = 'board/a' AND kind = 'like'").get().n, 9);
  const stamped = db.prepare('SELECT value FROM meta WHERE key = ?').get(PURGE_META_KEY).value;
  assert.equal(stamped, now);

  // a new expired row written inside the 24-hour window is left until the next run
  await env.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'E', 'also old', 'zh-Hant', 'rejected', 'i', 'v', ?)"
  ).bind('board/a', y).run();
  env.advance(PURGE_INTERVAL_MS - 1);
  const second = await maybePurge(env);
  assert.equal(second.skipped, true);
  assert.deepEqual(db.prepare('SELECT nick FROM comments ORDER BY nick').all().map(x => x.nick), ['C', 'D', 'E']);
  assert.equal(db.prepare('SELECT value FROM meta WHERE key = ?').get(PURGE_META_KEY).value, now, 'timestamp stays on the first claim');

  // after 24 hours the leftover expired row is removed; approved and recent stay
  env.advance(2);
  const third = await maybePurge(env);
  assert.equal(third.ok, true);
  assert.equal(third.comments, 1, 'the leftover rejected row');
  assert.equal(third.marks, 0);
  assert.deepEqual(db.prepare('SELECT nick FROM comments ORDER BY nick').all().map(x => x.nick), ['C', 'D']);
  assert.equal(db.prepare("SELECT n FROM counts WHERE slug = 'board/a' AND kind = 'like'").get().n, 9);

  // fetch schedules the work on waitUntil and still returns immediately
  const { env: env2, db: db2 } = makeEnv();
  await purgeExpired(env2);
  await env2.DB.prepare(
    "INSERT INTO comments (slug, nick, body, lang, status, ip_hash, vid_hash, created_at) VALUES (?, 'A', 'old pending', 'zh-Hant', 'pending', 'i', 'v', ?)"
  ).bind('board/a', env2.now() - COMMENT_RETENTION_MS - 1).run();
  let fetchWaited;
  const res = await worker.fetch(
    new Request('https://yuchuntsai.com/engage/health'),
    env2,
    { waitUntil(p) { fetchWaited = p; } }
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  assert.ok(fetchWaited, 'waitUntil received the purge');
  assert.equal((await fetchWaited).comments, 1);
  assert.equal(db2.prepare('SELECT COUNT(*) AS n FROM comments').get().n, 0);
});

test('F1: concurrent maybePurge claims only once', async () => {
  const { env, db } = makeEnv();
  await purgeExpired(env);
  const results = await Promise.all([maybePurge(env), maybePurge(env), maybePurge(env)]);
  const ran = results.filter(r => r.ok && !r.skipped);
  const skipped = results.filter(r => r.skipped);
  assert.equal(ran.length, 1, 'only one claim succeeds');
  assert.equal(skipped.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM meta WHERE key = ?').get(PURGE_META_KEY).n, 1);
});

test('F2/S3: comments keep a floor height after the Worker answers; the empty prompt is hidden when comments are closed', () => {
  const css = text('style.css'), js = text('assets/board-social.js'), html = page();
  assert.match(css, /\.bs-comments\{min-height:730px\}/);
  assert.match(css, /\.bs-comments\{min-height:760px\}/);
  assert.match(js, /if \(empty\) empty\.hidden = true/);
  assert.match(html, /class="bs-empty"/);
  assert.match(html, /class="bs-closed"/);
});

test('terms include comment rules in all three languages, with the same effective date as the privacy policy', async () => {
  const { injectHans } = await import('../admin/hans.js');
  const t = text('terms/index.html');
  const hans = injectHans(t, { legal: true });
  const p = text('privacy/index.html');
  assert.ok(t.includes('生效日期：2026-12-10') && p.includes('生效日期：2026-12-10'));
  assert.ok(t.includes('Effective date: 2026-12-10') && p.includes('Effective date: 2026-12-10'));
  assert.ok(!t.includes('生效日期：上線當日') && !p.includes('生效日期：上線當日'));
  const zh = ['作品頁留言', '禁止張貼廣告、人身攻擊、歧視、騷擾', '個人資料（包含聯絡方式）', '先經審核才公開', '可不公開或刪除', '由留言者自負責任', '依', '隱私權政策', '聯絡方式'];
  for (const k of zh) assert.ok(t.includes(k), 'zh-Hant terms: ' + k);
  const en = ['Comments on work pages', 'advertisements, personal attacks, discriminatory or harassing', 'personal data (including your own or anyone else\'s contact details)', 'reviewed before they appear', 'decline to publish', 'or may delete', 'You are responsible for the content', 'privacy policy'];
  for (const k of en) assert.ok(t.includes(k), 'en terms: ' + k);
  const hs = ['作品页留言', '广告', '人身攻击', '歧视', '骚扰', '个人资料', '先经审核才公开', '可不公开或删除', '由留言者自负责任', '隐私权政策'];
  for (const k of hs) assert.ok(hans.includes(k), 'zh-Hans terms: ' + k);
  assert.ok(!t.includes('專案') && !hans.includes('专案') && !hans.includes('室内置筑') && !t.includes('尚缺') && !hans.includes('尚缺'));
});
