// Social features on every /board/<slug>/ page: like, share, view count, comments.
// The markup is static HTML; assets/board-social.js fills in numbers and comments from the public
// engage Worker (worker/engage). If that Worker cannot be reached, the page keeps only the share row.
//   Look: Quiet Bar (monochrome inline bar). Chosen by Kevin 2026-12-05.
import { toHans } from './hans.js';
import { ICONS } from './board-social-icons.js';

export const BOARD_ENGAGE_API = 'https://yuchuntsai.com/engage';
export const BOARD_VIEW_WINDOW_MS = 30 * 60 * 1000;
export const BOARD_COMMENT_NICK_MAX = 30;
export const BOARD_COMMENT_BODY_MAX = 1000;
const LANGS = ['zh-Hant', 'zh-Hans', 'en'];

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// zh-Hans is OpenCC(zh-Hant), like the rest of the site. Copy uses 項目, never 專案.
export const UI = {
  region: { 'zh-Hant': '互動', en: 'Reactions' },
  like: { 'zh-Hant': '讚', en: 'Like' },
  liked: { 'zh-Hant': '已讚', en: 'Liked' },
  likeAria: { 'zh-Hant': '為這件作品按讚', 'zh-Hans': '为这件作品点赞', en: 'Like this project' },
  likedAria: { 'zh-Hant': '已按讚，點一下取消', 'zh-Hans': '已点赞，点一下取消', en: 'Liked. Click to undo' },
  views: { 'zh-Hant': '次瀏覽', en: 'views' },
  comments: { 'zh-Hant': '則留言', en: 'comments' },
  commentsAria: { 'zh-Hant': '前往留言區', en: 'Go to comments' },
  shareHead: { 'zh-Hant': '轉發這件作品', en: 'Share this project' },
  native: { 'zh-Hant': '系統分享', en: 'Share…' },
  wechat: { 'zh-Hant': '微信', en: 'WeChat' },
  weibo: { 'zh-Hant': '微博', en: 'Weibo' },
  xhs: { 'zh-Hant': '小紅書', en: 'Xiaohongshu' },
  copy: { 'zh-Hant': '複製連結', 'zh-Hans': '复制链接', en: 'Copy link' },
  xhsNote: { 'zh-Hant': '小紅書沒有網頁分享功能：按下去會複製連結，再貼到小紅書即可。', 'zh-Hans': '小红书没有网页分享功能：点击会复制链接，再粘贴到小红书即可。', en: 'Xiaohongshu has no web share link: this copies the link so you can paste it there.' },
  copied: { 'zh-Hant': '已複製連結。', 'zh-Hans': '已复制链接。', en: 'Link copied.' },
  copiedXhs: { 'zh-Hant': '已複製連結，請到小紅書貼上。', 'zh-Hans': '已复制链接，请到小红书粘贴。', en: 'Link copied. Paste it into Xiaohongshu.' },
  copyFail: { 'zh-Hant': '無法自動複製，請手動複製網址列的連結。', 'zh-Hans': '无法自动复制，请手动复制地址栏中的链接。', en: 'Could not copy automatically. Please copy the address from the browser bar.' },
  wechatHint: { 'zh-Hant': '用微信掃描這張 QR code，就能在微信裡打開並轉發。', en: 'Scan this QR code with WeChat to open the page there and share it.' },
  qrTitle: { 'zh-Hant': '微信分享 QR code', 'zh-Hans': '微信分享 QR code', en: 'WeChat share QR code' },
  qrFail: { 'zh-Hant': '暫時無法產生 QR code，請改用「複製連結」。', 'zh-Hans': '暂时无法生成 QR code，请改用「复制链接」。', en: 'Could not draw the QR code. Please use “Copy link”.' },
  close: { 'zh-Hant': '關閉', en: 'Close' },
  commentsHead: { 'zh-Hant': '留言', en: 'Comments' },
  empty: { 'zh-Hant': '還沒有留言，來說第一句話。', en: 'No comments yet. Be the first.' },
  nick: { 'zh-Hant': '暱稱', 'zh-Hans': '昵称', en: 'Nickname' },
  body: { 'zh-Hant': '留言內容', en: 'Comment' },
  submit: { 'zh-Hant': '送出留言', en: 'Post comment' },
  sending: { 'zh-Hant': '送出中…', en: 'Sending…' },
  hint: { 'zh-Hant': '留言會先經過審核才會公開顯示。請勿張貼廣告或個人資料。', 'zh-Hans': '留言会先经过审核才会公开显示。请勿发布广告或个人信息。', en: 'Comments are reviewed before they appear. Please do not post ads or personal details.' },
  okMsg: { 'zh-Hant': '已收到你的留言，審核通過後會顯示在這裡。', en: 'Thanks. Your comment will appear here once it has been reviewed.' },
  errNeed: { 'zh-Hant': '請填寫暱稱和留言內容。', 'zh-Hans': '请填写昵称和留言内容。', en: 'Please fill in a nickname and a comment.' },
  errCaptcha: { 'zh-Hant': '請先完成上方的驗證。', en: 'Please complete the verification above first.' },
  errCaptchaWait: { 'zh-Hant': '驗證元件還在載入，請稍候幾秒再按送出。', en: 'The verification widget is still loading. Please wait a few seconds and press Post again.' },
  errCaptchaLoad: { 'zh-Hant': '驗證元件無法載入，所在網路可能無法連到 Cloudflare 驗證，暫時無法留言。你仍然可以按讚與轉發。', en: 'The verification widget could not be loaded. Your network may not be able to reach Cloudflare’s verification service, so commenting is not available for now. You can still like and share.' },
  errTooLarge: { 'zh-Hant': '送出的內容太大，請縮短留言後再試。', en: 'The comment is too large to send. Please shorten it and try again.' },
  errRate: { 'zh-Hant': '留言太頻繁，請稍後再試。', en: 'Too many comments. Please try again later.' },
  errLinks: { 'zh-Hant': '留言裡的連結太多，請減少連結。', en: 'Too many links in the comment. Please remove some.' },
  errGeneric: { 'zh-Hant': '送出失敗，請稍後再試。', en: 'Could not post the comment. Please try again later.' },
  closed: { 'zh-Hant': '留言功能暫時未開放。', en: 'Comments are not open right now.' }
};

const txt = (o, l) => (l === 'zh-Hans' ? (o['zh-Hans'] || toHans(o['zh-Hant'])) : o[l]) || '';
const bi = (o, tag) => LANGS.map(l => '<' + tag + ' data-l="' + l + '" lang="' + l + '">' + esc(txt(o, l)) + '</' + tag + '>').join('');
const labels = o => esc(JSON.stringify(Object.fromEntries(LANGS.map(l => [l, txt(o, l)]))));
const aria = (o, first) => ' aria-label="' + esc(txt(o, first || 'zh-Hant')) + '" data-labels="' + labels(o) + '"';
export function icon(k, size) {
  const ic = ICONS[k];
  const n = size || 22;
  if (ic.t === 'fill') return '<svg class="ic ic-' + k + '" viewBox="0 0 24 24" width="' + n + '" height="' + n + '" aria-hidden="true" focusable="false" fill="currentColor">' + ic.p + '</svg>';
  return '<svg class="ic ic-' + k + '" viewBox="0 0 24 24" width="' + n + '" height="' + n + '" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + ic.p + '</svg>';
}

export function boardShareUrls(url, title) {
  const u = encodeURIComponent(url), t = encodeURIComponent(title || ''), both = encodeURIComponent(title ? title + '\n' + url : url);
  return {
    line: 'https://social-plugins.line.me/lineit/share?url=' + u,
    facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + u,
    x: 'https://x.com/intent/post?text=' + t + '&url=' + u,
    threads: 'https://www.threads.net/intent/post?text=' + both,
    whatsapp: 'https://wa.me/?text=' + both,
    weibo: 'https://service.weibo.com/share/share.php?url=' + u + '&title=' + t
  };
}

function shareLink(kind, label, href) {
  return '<a class="sb sb-' + kind + '" data-share="' + kind + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + icon(kind) + '<span class="sb-l">' + esc(label) + '</span></a>';
}
// Buttons whose name is translated carry data-labels; the script keeps aria-label / title / .sb-l in step with the page language.
function shareBtn(kind, ui, extra) {
  return '<button type="button" class="sb sb-' + kind + '" data-share="' + kind + '"' + aria(ui) + ' title="' + esc(txt(ui, 'zh-Hant')) + '"' + (extra || '') + '>' + icon(kind) + '<span class="sb-l">' + bi(ui, 'span') + '</span></button>';
}
function shareLinkT(kind, ui, href) {
  return '<a class="sb sb-' + kind + '" data-share="' + kind + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer"' + aria(ui) + ' title="' + esc(txt(ui, 'zh-Hant')) + '">' + icon(kind) + '<span class="sb-l">' + bi(ui, 'span') + '</span></a>';
}
function msg(cls, key) { return '<span class="' + cls + '" data-m="' + key + '" hidden>' + bi(UI[key], 'span') + '</span>'; }

/**
 * @param {{slug:string,url:string,titles:Object<string,string>}} p   titles keyed by language
 * @param {{api?:string}} [opts]
 */
export function boardSocialBlock(p, opts) {
  const api = (opts && opts.api) || BOARD_ENGAGE_API;
  const title = p.titles['zh-Hant'] || p.titles.en || '';
  const links = boardShareUrls(p.url, title);
  const payload = JSON.stringify({ slug: p.slug, url: p.url, title: p.titles }).replace(/</g, '\\u003c');
  const num = (key, hidden) => '<span class="bs-n" data-n="' + key + '"' + (hidden ? ' hidden' : '') + '>0</span>';
  let h = '<section class="bs" data-slug="' + esc(p.slug) + '" data-url="' + esc(p.url) + '" data-api="' + esc(api) + '" data-view-window="' + BOARD_VIEW_WINDOW_MS + '"' +
    ' data-nick-max="' + BOARD_COMMENT_NICK_MAX + '" data-body-max="' + BOARD_COMMENT_BODY_MAX + '" aria-label="' + esc(txt(UI.region, 'zh-Hant')) + '">\n';
  h += '<div class="bs-dock">\n';
  h += '<div class="bs-bar" role="group"' + aria(UI.region) + '>\n' +
    '<button type="button" class="bs-act bs-like" data-act="like" aria-pressed="false" hidden' + aria(UI.likeAria) + '>' + icon('like') + num('likes') +
    '<span class="bs-t when-off">' + bi(UI.like, 'span') + '</span><span class="bs-t when-on">' + bi(UI.liked, 'span') + '</span></button>\n' +
    '<a class="bs-act bs-jump" href="#bs-comments" hidden' + aria(UI.commentsAria) + '>' + icon('comment') + num('comments') + '<span class="bs-t">' + bi(UI.comments, 'span') + '</span></a>\n' +
    '<span class="bs-act bs-views" data-stat="views" hidden>' + icon('eye') + num('views') + '<span class="bs-t">' + bi(UI.views, 'span') + '</span></span>\n' +
    '</div>\n';
  h += '<div class="bs-share" id="bs-share" role="group" aria-labelledby="bs-share-h">\n' +
    '<p class="bs-share-h" id="bs-share-h">' + bi(UI.shareHead, 'span') + '</p>\n' +
    '<div class="bs-icons">' +
    '<button type="button" class="sb sb-native" data-share="native" hidden' + aria(UI.native) + ' title="' + esc(txt(UI.native, 'zh-Hant')) + '">' + icon('native') + '<span class="sb-l">' + bi(UI.native, 'span') + '</span></button>' +
    shareLink('line', 'LINE', links.line) + shareLink('facebook', 'Facebook', links.facebook) + shareLink('x', 'X', links.x) +
    shareLink('threads', 'Threads', links.threads) + shareLink('whatsapp', 'WhatsApp', links.whatsapp) +
    shareBtn('wechat', UI.wechat) + shareLinkT('weibo', UI.weibo, links.weibo) +
    shareBtn('xhs', UI.xhs) + shareBtn('copy', UI.copy) +
    '</div>\n' +
    '<p class="bs-xhs-note">' + bi(UI.xhsNote, 'span') + '</p>\n' +
    '<p class="bs-status" role="status" hidden></p>\n' +
    '</div>\n</div>\n';
  h += '<div class="bs-comments" id="bs-comments">\n' +
    '<h2 class="bs-ch2">' + bi(UI.commentsHead, 'span') + ' <span class="bs-ccount" data-n="comments"></span></h2>\n' +
    '<ul class="bs-list"></ul>\n<p class="bs-empty" hidden>' + bi(UI.empty, 'span') + '</p>\n' +
    '<form class="bs-form" novalidate hidden>\n' +
    '<label class="bs-f"><span class="bs-fl">' + bi(UI.nick, 'span') + '</span><input type="text" name="nick" maxlength="' + BOARD_COMMENT_NICK_MAX + '" autocomplete="nickname" required></label>\n' +
    '<label class="bs-f"><span class="bs-fl">' + bi(UI.body, 'span') + '</span><textarea name="body" rows="4" maxlength="' + BOARD_COMMENT_BODY_MAX + '" required></textarea></label>\n' +
    '<div class="bs-hp" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>\n' +
    '<div class="bs-ts"></div>\n' +
    '<div class="bs-foot"><span class="bs-count" aria-hidden="true">0/' + BOARD_COMMENT_BODY_MAX + '</span><button type="submit" class="bs-submit">' + bi(UI.submit, 'span') + '</button></div>\n' +
    '<p class="bs-fmsg" role="status" hidden></p>\n' +
    '<p class="bs-hint">' + bi(UI.hint, 'span') + '</p>\n</form>\n' +
    '<p class="bs-closed" hidden>' + bi(UI.closed, 'span') + '</p>\n</div>\n';
  h += ['copied', 'copiedXhs', 'copyFail', 'qrFail', 'okMsg', 'errNeed', 'errCaptcha', 'errCaptchaWait', 'errCaptchaLoad', 'errTooLarge', 'errRate', 'errLinks', 'errGeneric', 'sending'].map(k => msg('bs-m', k)).join('') + '\n';
  h += '<div class="qr-pop" hidden role="dialog" aria-modal="true" aria-labelledby="bs-qr-title" aria-describedby="bs-qr-hint"><div class="qr-card"><p class="bs-qr-title" id="bs-qr-title">' + bi(UI.qrTitle, 'span') + '</p><div class="qr-canvas"></div>' +
    '<p class="qr-hint-wechat" id="bs-qr-hint">' + bi(UI.wechatHint, 'span') + '</p>' +
    '<div class="qr-actions"><button type="button" data-qr-close>' + bi(UI.close, 'span') + '</button></div></div></div>\n';
  h += '<script type="application/json" class="bs-data">' + payload + '</script>\n</section>\n';
  return h;
}

export function boardSocialScripts(depth, opts) {
  const p = '../'.repeat(depth);
  const v = opts && opts.bsv ? '?v=' + esc(opts.bsv) : '';
  return '<script src="' + p + 'assets/board-social.js' + v + '"></script>\n';
}
