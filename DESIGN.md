# DESIGN.md — yuchuntsai.com

Style notes for AI-assisted design work on this site. Only the parts that have been decided are written down.
The method (colour roles, type scale, component states, 390px layout) follows the awesome-design-md description style
(borrowed only as a way of writing things down; no brand look is copied). Colours and fonts are this site's own.
This file is not published: `build/build.mjs` skips it.

## Site tokens (as already used in style.css)

| Role | Value | Use |
| --- | --- | --- |
| Page background | `#f0f0f0` (board list), `#fff` (detail, blog) | |
| Ink | `#111` | titles, numbers, active state |
| Body text | `#333` | paragraphs |
| Secondary text | `#666` (AA on white), `#888` for captions only | labels, dates |
| Hairline | `#e5e5e5` / `#ddd` | dividers, input borders |
| Soft panel | `#f6f6f4` | author box, subscribe box, comment form |
| Focus ring | 2px `#111`, offset 2px | every interactive element |
| Error / OK | `#B3261E` / `#1B6B3A` | form messages only |

Font: 台北黑體 Taipei Sans TC (self-hosted, open licence), fallback Noto Sans TC, PingFang TC, Microsoft JhengHei. Body 14px/1.4 on the board,
15px/1.75 for reading text. Radius 4–6px for controls, 6–8px for panels. No drop shadows on this component.

## Board social (like / share / views / comments)

Location: every `/board/<slug>/` page, one block (`section.bs`) after the last image and before the "back" link. Teaching studio pages do not get it.
Goal: let a visitor like, share to the usual platforms, see how many people have viewed, and leave a (moderated) comment. Nothing may get in the way of reading the work.
Scope: `admin/board-social.js` (markup), `assets/board-social.js` (behaviour), the `.bs*` block at the end of `style.css`, the Worker in `worker/engage/`.

### Components

**Action bar** (`.bs-bar`): like, comment count (links to the comment list), and view count.
Each item is icon (20px stroke) + number (`tabular-nums`, 700, ink) + label (14px, `#444`). Number and unit are one nowrap unit (`1,234 次瀏覽`).
Like, comment link and view count start hidden and appear only when the Worker answers; if it does not, only the share controls remain.

**Button states**

| State | Look |
| --- | --- |
| Like, off | stroke heart, `#444`, label 讚 / Like |
| Like, on | filled heart, label 已讚 / Liked, 700, ink `#111` |
| Hover (pointer devices only) | text and icon go to ink `#111`; share badges: border + glyph take the brand colour |
| Focus (keyboard) | 2px `#111` outline, 2px offset, never removed |
| Disabled / busy | opacity .45, `not-allowed` (like while the request is in flight, submit while sending) |
| Min size | 44px high touch target, `touch-action: manipulation` |

**Share** (`.bs-share`): LINE, Facebook, X, Threads, WhatsApp, WeChat (opens a QR dialog), Weibo, Xiaohongshu (copies the link, because it has no web share URL; a visible note says so), Copy link.
On phones and touch devices a "Share…" button also appears and calls `navigator.share`. Share URLs follow the language on screen (`?lang=en` / `?lang=zh-Hans`, zh-Hant is the canonical URL).
Brand colours: LINE `#06C755`, Facebook `#1877F2`, X / Threads `#000`, WhatsApp `#25D366`, WeChat `#07C160`, Weibo `#E6162D`, Xiaohongshu `#FF2442`, copy / system `#444`.

**QR dialog** (`.qr-pop`, shared with the blog): white card 320px max, QR drawn locally (no third-party service), the vendored `assets/qrcode.js` loads only when WeChat is pressed. Esc, the Close button or a click outside closes it and returns focus.

**Comments** (`.bs-comments`): list newest first, each with nickname (700, 14px), date (12px `#666`, ISO `yyyy-mm-dd`, nowrap) and body (15px/1.75, `white-space: pre-wrap`, `overflow-wrap: anywhere`, so long strings and URLs wrap inside the card).
Form: nickname (max 30), comment (max 1000, live counter), Cloudflare Turnstile, one hidden honeypot field, submit. A comment is held for review; the form says so. Server text is only ever written with `textContent`.
Empty state: 「還沒有留言，來說第一句話。」 If the Worker reports comments closed, the form is replaced by a one-line note.

### Adopted look — Quiet Bar (2026-12-05)

Kevin chose variant A「安靜長條」on 2026-12-05 (Taipei). Variant B「底部浮動列」(sticky dock, brand-coloured share sheet, liked colour `#C2185B`) was dropped: there is no `data-v` switch and no dock CSS in `style.css`.

- One hairline-framed bar under the last image: `♡ 24 已讚　💬 4 則留言　👁 501 次瀏覽`.
- Below it a quiet row of 40px outlined circles (glyph `#222`, border `#d6d6d6`); on hover or focus glyph and border take the brand colour. Labels are for screen readers (tooltip on hover). The Xiaohongshu glyph is 30px so the wordmark stays legible.
- Comments: flat list separated by hairlines, 32px ink-filled initial. Form on a `#f6f6f4` panel, outlined submit button (fills ink on hover).
- Liked state is ink `#111`, so the page stays black and white like the rest of the site.

### 390px phone

- No horizontal overflow (checked at 390 and 1280).
- The bar stays one line (gap 14px); share circles wrap to a second row (8px gap); form inputs 16px so iOS does not zoom.

### Copy

Three languages (繁中 / 简中 / English). zh-Hans is OpenCC of zh-Hant with explicit mainland wording where OpenCC is off (複製連結 → 复制链接, 昵称, 地址栏, 个人信息). Use 「項目」, never 「專案」. Never write 室内置筑 in zh-Hans.

### Decisions adopted

- Look: Quiet Bar only (see above). 2026-12-05, Kevin.
- Everything else in this file remains the default (anonymous likes, 30-minute view window, moderated comments, the share platforms listed above).

### Decisions after QA round 2 (2026-12-05)

- **Reserved space (no layout shift).** `.bs-bar` is always 50px high (44px target + 2px padding + hairlines) and, until the Worker answers, `.bs-comments` keeps `min-height` 490px (514px at ≤700px: the height of an open form with no comments). Both are released when the block turns `.bs-live`. With no usable back end the script adds `.bs-off`: a part that is on screen keeps its space blank (`visibility:hidden`), a part that is off screen is removed (`display:none`), so nothing the visitor is looking at jumps. Without JS (`@media (scripting:none)`) both are removed. Measured at 390px with a 1.5 s Worker: CLS ≈ 0.0008 (open form, no comments), ≈ 0.010 (3 comments), ≈ 0.019 (comments closed); old Worker 0.
- **Show only for the board-aware Worker.** Numbers, like, comments and views appear only when the answer carries a boolean `commentsOpen`; the view is written only after that read succeeds. An older Worker (blog counters only) leaves the share row alone.
- **Comments arrive together.** The approved comments are fetched before the first paint of the block, so the list and the form appear in the reserved space together.
- **Turnstile failure is a state, not a dead end.** `.bs-ts` reserves 65px. If the widget script cannot load (blocked network, 12 s timeout) or the widget errors, the form says so in the language on screen and keeps what was typed; the generic "complete the verification above" appears only when the widget is on the page. Readers who cannot reach Cloudflare can still like, view and share; whether to offer them another way to comment is Kevin's call.
- **QR dialog** is named by `aria-labelledby` (title) and `aria-describedby` (hint), traps Tab and Shift+Tab on Close, closes with Esc, Close or the backdrop, and returns focus to the WeChat button.
- **Too-large submit** shows 「送出的內容太大，請縮短留言後再試。」 (the Worker accepts up to 8 KiB on `/engage/comment`, 4 KiB elsewhere).

### Decisions after QA round 3 (2026-12-05)

- **Cleanup (no Cron Trigger).** The account already uses all five Free-plan cron slots on another Worker (`yuefan-bingzhuo`), which must not be touched. Cleanup is triggered from the fetch handler: if the `meta` table says the last run was more than 24 hours ago, the Worker writes the new timestamp first and then runs `purgeExpired` in `ctx.waitUntil`, so the visitor response is not delayed. Concurrent requests only start a few cleanups a day. Retention is unchanged: pending or rejected comments older than 1 year, marks older than 90 days, rate-limit rows older than 2 days; approved comments and `counts` are never removed. If nobody uses likes, views or comments for a long time, cleanup waits until the next request; the privacy policy says so. The `scheduled` handler stays in the code as a backup only and is not registered in `wrangler.toml`. The manual SQL in the README remains a backup.
- **Comments min-height stays after the Worker answers.** `.bs-comments` keeps a floor of 760px at ≤700px (730px otherwise), including when comments are closed, so the "back" link below does not move. Measured with Wang's method (390×844, 0.4 s delay, scroll to `.bs`, 4 s, 5 runs): 0 comments / 3 comments / closed all 0.0008; old Worker 0.
- **Closed state copy.** When comments are not open, only 「留言功能暫時未開放。」 is shown; 「還沒有留言，來說第一句話。」 is hidden.
- **Privacy policy.** Effective date is 2026-12-05 (change it if the page goes live on another day). Retention wording matches the cleanup. "瀏覽器識別碼" is glossed as the random ID stored in localStorage.

### Decisions after the cron change (2026-12-05)

- Do not register a Cron Trigger. Cleanup is request-triggered as described above. Privacy policy wording is “滿 90 天／2 天／1 年後自動刪除（系統每日檢查）”, with a clause that deletion may wait until the next use if the features are unused.
