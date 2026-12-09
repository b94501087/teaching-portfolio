# Blog engagement worker

Public API for read counts, likes, bookmark counts, and email subscribers on `yuchuntsai.com` blog posts.
GitHub Pages only serves the static site. This Worker is deployed separately and is not part of the Pages artifact (`build/build.mjs` skips `worker/`).

The CMS worker in `worker/worker.js` stays on `yuchuntsai.com/api/*` behind Cloudflare Access. This one uses `yuchuntsai.com/engage/*` and must stay public, because visitors are not logged in.

Storage is one D1 database (no KV): `counts`, `marks` (debounced views and one like / bookmark per browser id), `rl` (per-IP rate limits), `subscribers`, board `comments`, and `meta` (last-purge timestamp).

The browser debounces a read for 12 hours in `localStorage`. The Worker applies the same 12-hour window per browser id and a per-IP cap, so refreshing or rotating ids does not inflate the count. Visits from external links are counted the same way as in-site visits. If the API is unreachable, the pages hide the numbers and keep likes, bookmarks, and sharing on the device.

The only front-end config value is `ENGAGE_API` in `admin/blog.js` (`https://yuchuntsai.com/engage`). Change it only if this route changes, then rebuild the site.

## What to do in Cloudflare

Use the Cloudflare account that owns the `yuchuntsai.com` zone. The zone's DNS records must be proxied (orange cloud), the same way the CMS worker's route is.

From the repo root:

```sh
cd worker/engage
npx wrangler login
npx wrangler d1 create yuchuntsai-engage
```

`d1 create` prints a `database_id`. Paste it into `worker/engage/wrangler.toml`, replacing `00000000-0000-0000-0000-000000000000`.

```sh
npx wrangler d1 execute yuchuntsai-engage --remote --file=schema.sql
npx wrangler secret put RATE_SALT
```

`RATE_SALT` is a long random string. It is the salt for hashed browser ids and IP addresses. The Worker also creates the tables on first request, so a missed schema step still comes up; running the file makes the database ready before the first visitor.

```sh
npx wrangler deploy
```

That publishes the Worker named `yuchuntsai-engage` on the route `yuchuntsai.com/engage/*`.

Do not add `/engage/*` to the Cloudflare Access application. Access currently covers `/admin*` and `/api/*` only. If Access is applied to the whole hostname or to `/engage*`, browsers cannot call the API and the site hides the counts.

Check:

```sh
curl -s https://yuchuntsai.com/engage/health
```

A ready database returns `{"ok":true}`.

Optional local run:

```sh
npx wrangler d1 execute yuchuntsai-engage --local --file=schema.sql
npx wrangler dev
```

Subscribers are rows in the `subscribers` table:

```sh
npx wrangler d1 execute yuchuntsai-engage --remote --command "SELECT email, lang, created_at FROM subscribers ORDER BY created_at"
```

## Board (作品) likes, views, shares and comments

The same Worker and the same D1 database also serve `/board/<slug>/` (counters are stored under the key `board/<slug>`, so they never mix with blog slugs).
A board view counts once per browser per 30 minutes; a like is one per browser id (toggle). Comments need a nickname, are limited to 30 / 1000 characters,
pass a Cloudflare Turnstile check, are held as `pending`, and are shown only after they are approved at `/admin/comments.html`
(Cloudflare Access, the single allowed account). Only hashes of the IP and the browser id are stored.

Extra steps (the first deploy of this feature only):

```sh
cd worker/engage
npx wrangler d1 execute yuchuntsai-engage --remote --file=schema.sql   # adds the comments table; safe to re-run
# Turnstile: Cloudflare dashboard -> Turnstile -> Add widget (hostname yuchuntsai.com, Managed). Free plan.
#   paste the Site key into TURNSTILE_SITEKEY in wrangler.toml, then:
npx wrangler secret put TURNSTILE_SECRET
npx wrangler deploy
```

While `TURNSTILE_SECRET` is not set, comments are off (the form is hidden) and likes, views and sharing keep working.
The moderation routes live on `yuchuntsai.com/api/moderation/*`; they need the Cloudflare Access app that already covers `/api/*` (do not exclude them),
and the Worker checks the Access JWT itself. They fail closed if `TEAM_DOMAIN` / `POLICY_AUD` are missing.

Local run with a throw-away database (nothing is created in Cloudflare):

```sh
npx wrangler d1 execute yuchuntsai-engage --local --persist-to ../../.board-dev --file=schema.sql
npx wrangler dev --local --persist-to ../../.board-dev \
  --var TURNSTILE_SITEKEY:1x00000000000000000000AA TURNSTILE_SECRET:1x0000000000000000000000000000000AA DEV_ADMIN:1 RATE_SALT:dev
# build the site against it:  BOARD_SOCIAL_API=http://127.0.0.1:8787/engage node build/build.mjs
```

The two 1x… values are Cloudflare's published test keys (always pass). `DEV_ADMIN` only skips Access while the Turnstile secret is that test secret.
Entry point is `entry.js` (exports only the handler); `worker.js` also exports constants for the tests.

### 上線順序（硬性步驟，不可顛倒）

1. **先部署 Worker 並確認**：`npx wrangler deploy` 之後，用 GET 確認新版已經在跑：
   `curl -s "https://yuchuntsai.com/engage/counts?ns=board&slug=<任一作品>"` 的回應必須含布林欄位 `commentsOpen`（此時是 `false`，因為還沒設 `TURNSTILE_SECRET`）。
   回應只有 `{views,likes,bookmarks}`、沒有 `commentsOpen` ＝ 舊版 Worker，**不要合併網站**。
2. **再合併網站**（GitHub Pages 合併即上線，沒有技術閘門，只靠這個順序）。新前端只在回應含 `commentsOpen` 時才顯示讚、瀏覽與留言；
   舊版 Worker 會被當成「沒有後端」，頁面只留轉發列，也不會送出瀏覽，所以不會寫進部落格同名 slug 的計數。
3. **確認 `/privacy/` 已上線並含留言與 Turnstile 的說明**（三語），**然後才**設定 `TURNSTILE_SECRET` 並填 `TURNSTILE_SITEKEY` 重新部署，留言才會開放。
   在隱私權政策上線之前不要開留言。
4. **回滾順序相反**：先還原網站（revert 合併），再把 Worker 退回前一版；`comments` 表留著，不要刪 D1。

### 自動清理（由請求順帶觸發，不用 Cron）

這個帳號的 5 個 Workers Free cron 名額已被其他 Worker（`yuefan-bingzhuo`）用完，那個項目不能碰，所以 **本 Worker 不註冊 Cron Trigger**（`wrangler.toml` 沒有 `[triggers] crons`）。部署不會占用 cron 名額，也不會因為清理而改方案或產生費用。

改由 `fetch` handler 順帶觸發：每次收到請求（在寫回回應之後）先讀 D1 的 `meta` 表看上次清理時間。若已超過 24 小時，先寫入新的時間戳再以 `ctx.waitUntil(purgeExpired)` 在背景清理，不拖延這次回應。先更新時間戳，同一時間進來的請求通常只會再清一次；同一天最多也只會清少數幾次。多數請求只多一次 D1 讀取，不會每次都寫入。

每次會：

- 刪掉超過 **1 年** 的待審或已拒絕留言（公開、已核准的留言不刪）
- 刪掉超過 **90 天** 的 `marks`（按讚、瀏覽、收藏的去重紀錄；到期後同一瀏覽器理論上可以再計一次，總數本身留在 `counts`）
- 刪掉視窗起始超過 **2 天** 的 `rl`（每 IP 限速紀錄；限速視窗本身是 1 小時）

若很長一段時間沒有人使用按讚、瀏覽或留言（也就沒有請求打到這個 Worker），清理會延到下次有人使用時。隱私政策已寫明這點。這是可接受的：到期資料只是多留一段空窗，不會提早刪；站上有人看作品頁時就會補上。

`scheduled` handler 仍留在程式裡當備援（例如本機 `wrangler dev --test-scheduled`，或以後若改為註冊 cron）。正式部署不會掛排程。

備援（要立刻清一次）才用手動 SQL：

```sh
npx wrangler d1 execute yuchuntsai-engage --remote --command \
 "DELETE FROM comments WHERE status != 'approved' AND created_at < (strftime('%s','now') - 31536000) * 1000"
npx wrangler d1 execute yuchuntsai-engage --remote --command \
 "DELETE FROM marks WHERE at < (strftime('%s','now') - 7776000) * 1000"
npx wrangler d1 execute yuchuntsai-engage --remote --command \
 "DELETE FROM rl WHERE window_start < (strftime('%s','now') - 172800) * 1000"
```

按讚與瀏覽數只是「同一瀏覽器一次」的約略數字：清除瀏覽器資料就能再投，每個 IP 每小時另有上限。在加強驗證之前，不要拿它們做排名或對外宣傳成精確數字。
