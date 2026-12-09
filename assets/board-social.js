/* Board social features: like, share, view count, comments (plain text, moderated).
   Talks to the public engage Worker (data-api on .bs) with ns:"board". If it cannot be reached,
   the like / views / comments controls stay hidden and only the share row is shown.
   Everything from the server is written with textContent, never innerHTML. */
(function () {
  var KEY = 'yct-board-social';
  var VIEW_FALLBACK_MS = 30 * 60 * 1000;

  function load() {
    try { var o = JSON.parse(localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  function ensure(s) { s.likes = s.likes || {}; s.views = s.views || {}; return s; }
  function vid(s) {
    if (s.vid && /^[A-Za-z0-9_-]{8,80}$/.test(s.vid)) return s.vid;
    var bytes = new Uint8Array(16), hex = '', i;
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    for (i = 0; i < 16; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
    s.vid = hex; save(s); return hex;
  }
  function lang() { return document.documentElement.getAttribute('data-lang') || 'zh-Hant'; }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function boot(root) {
    var state = ensure(load());
    var slug = root.getAttribute('data-slug');
    var api = (root.getAttribute('data-api') || '').replace(/\/+$/, '');
    var base = (root.getAttribute('data-url') || location.href).split('#')[0].split('?')[0];
    var windowMs = Number(root.getAttribute('data-view-window')) || VIEW_FALLBACK_MS;
    var nickMax = Number(root.getAttribute('data-nick-max')) || 30;
    var bodyMax = Number(root.getAttribute('data-body-max')) || 1000;
    var data = {};
    try { data = JSON.parse(root.querySelector('.bs-data').textContent || '{}'); } catch (e) {}
    var live = false, open = false, sitekey = '', widget = null, tsLoading = null, tsFailed = false, gen = 0;

    function q(sel) { return root.querySelector(sel); }
    function qa(sel) { return root.querySelectorAll(sel); }
    function call(method, path, body) {
      if (!api) return Promise.resolve(null);
      var opts = { method: method, headers: { Accept: 'application/json' } };
      if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(api + path, opts).then(function (r) {
        return r.json().then(function (j) { return { status: r.status, json: j }; }, function () { return { status: r.status, json: null }; });
      }).catch(function () { return null; });
    }
    function ok(r) { return r && r.status >= 200 && r.status < 300 && r.json && r.json.ok ? r.json : null; }
    function msgText(key) {
      var n = q('.bs-m[data-m="' + key + '"]');
      if (!n) return '';
      var el = n.querySelector('[data-l="' + lang() + '"]');
      return (el || n).textContent || '';
    }

    /* ---------- numbers ---------- */
    function paint() {
      var on = !!state.likes[slug];
      var like = q('[data-act="like"]');
      if (like) { like.classList.toggle('on', on); like.setAttribute('aria-pressed', on ? 'true' : 'false'); }
      relabel();
    }
    // Only the board-aware Worker answers with a boolean commentsOpen. An older Worker (blog counters only)
    // ignores ns=board, so its numbers belong to a blog post of the same name: never show or write them.
    function supported(j) { return !!j && typeof j.views === 'number' && typeof j.commentsOpen === 'boolean'; }
    // No usable back end: collapse the reserved like / comments space once and keep only the share row.
    // A part that is on screen at that moment keeps its space (blank, not shown) so nothing the visitor is looking at jumps;
    // a part that is off screen is released, and the page below it simply moves up.
    function release(sel, cls) {
      var el = q(sel); if (!el) return;
      var r = el.getBoundingClientRect(), vh = window.innerHeight || document.documentElement.clientHeight || 0;
      root.classList.add(r.bottom <= 0 || r.top >= vh ? cls : cls + '-hold');
    }
    function off() {
      live = false; root.classList.remove('bs-live'); root.classList.add('bs-off');
      release('.bs-bar', 'bs-off-bar'); release('.bs-comments', 'bs-off-cm');
    }
    function show(j) {
      if (!supported(j)) return;
      live = true; root.classList.add('bs-live'); root.classList.remove('bs-off');
      ['views', 'likes', 'comments'].forEach(function (k) {
        if (typeof j[k] !== 'number') return;
        var els = qa('[data-n="' + k + '"]');
        for (var i = 0; i < els.length; i++) { els[i].textContent = fmt(j[k]); els[i].hidden = false; }
      });
      ['.bs-like', '.bs-jump', '.bs-views'].forEach(function (s) { var e = q(s); if (e) e.hidden = false; });
      var cc = q('.bs-ccount'); if (cc) cc.hidden = false;
      var form = q('.bs-form'), closed = q('.bs-closed');
      var empty = q('.bs-empty');
      if (j.commentsOpen) { sitekey = j.sitekey || ''; if (form) form.hidden = false; if (closed) closed.hidden = true; if (empty && !q('.bs-list li')) empty.hidden = false; }
      else { if (form) form.hidden = true; if (closed) closed.hidden = false; if (empty) empty.hidden = true; }
    }
    // First reveal: fetch the approved comments (if any) before painting, so the list and the form appear together
    // inside the space that was reserved, instead of the list pushing the form down.
    function reveal(j) {
      if (!supported(j)) { off(); return; }
      if (open) { show(j); return; }
      open = true;
      (j.comments > 0 ? loadComments() : Promise.resolve([])).then(function (list) { renderComments(list); show(j); });
    }

    /* ---------- like ---------- */
    var likeBtn = q('[data-act="like"]');
    if (likeBtn) likeBtn.addEventListener('click', function () {
      var want = !state.likes[slug], prev = !!state.likes[slug], mine = ++gen;
      if (want) state.likes[slug] = 1; else delete state.likes[slug];
      save(state); paint();
      likeBtn.disabled = true;
      call('POST', '/like', { ns: 'board', slug: slug, vid: vid(state), on: want }).then(function (r) {
        likeBtn.disabled = false;
        var j = ok(r);
        if (j) { show(j); return; }
        if (mine === gen) { if (prev) state.likes[slug] = 1; else delete state.likes[slug]; save(state); paint(); }
      });
    });

    /* ---------- views (one per browser per 30 min) ---------- */
    function start() {
      if (!api) { off(); return; }
      // Read first: the view is only written once the Worker has proved it is the board-aware version.
      call('GET', '/counts?ns=board&slug=' + encodeURIComponent(slug)).then(function (r) {
        var j = ok(r);
        if (!supported(j)) { off(); return; }
        var last = Number(state.views[slug]) || 0, now = Date.now();
        if (last && now - last < windowMs) { reveal(j); return; }
        call('POST', '/view', { ns: 'board', slug: slug, vid: vid(state), src: 'site' }).then(function (r2) {
          var j2 = ok(r2);
          if (supported(j2)) { state.views[slug] = now; save(state); reveal(j2); } else reveal(j);
        });
      });
    }

    /* ---------- share ---------- */
    function title() { var t = data.title || {}; return t[lang()] || t['zh-Hant'] || t.en || ''; }
    function shareUrl() { var l = lang(); return l === 'en' || l === 'zh-Hans' ? base + '?lang=' + l : base; }
    function fillLinks() {
      var page = shareUrl(), text = title(), both = encodeURIComponent(text ? text + '\n' + page : page), u = encodeURIComponent(page), t = encodeURIComponent(text);
      var pairs = {
        line: 'https://social-plugins.line.me/lineit/share?url=' + u,
        facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + u,
        x: 'https://x.com/intent/post?text=' + t + '&url=' + u,
        threads: 'https://www.threads.net/intent/post?text=' + both,
        whatsapp: 'https://wa.me/?text=' + both,
        weibo: 'https://service.weibo.com/share/share.php?url=' + u + '&title=' + t
      };
      Object.keys(pairs).forEach(function (k) { var a = q('a[data-share="' + k + '"]'); if (a) a.setAttribute('href', pairs[k]); });
      relabel();
      var st = q('.bs-status');
      if (st && !st.hidden && st.getAttribute('data-msg')) setStatus(st.getAttribute('data-msg'));
    }
    var LIKED = { 'zh-Hant': '已按讚，點一下取消', 'zh-Hans': '已点赞，点一下取消', en: 'Liked. Click to undo' };
    function relabel() {
      var els = qa('[data-labels]'), l = lang();
      for (var i = 0; i < els.length; i++) {
        var el = els[i], s = '';
        if (el.getAttribute('data-act') === 'like' && state.likes[slug]) s = LIKED[l] || LIKED['zh-Hant'];
        else {
          try { var m = JSON.parse(el.getAttribute('data-labels') || '{}'); s = m[l] || m['zh-Hant'] || ''; } catch (e) {}
        }
        if (!s) continue;
        el.setAttribute('aria-label', s);
        if (el.hasAttribute('title')) el.setAttribute('title', s);
      }
    }
    function setStatus(key) {
      var st = q('.bs-status'); if (!st) return;
      st.textContent = msgText(key); st.hidden = !st.textContent; st.setAttribute('data-msg', key);
    }
    function copyText(v) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(v).then(function () { return true; }, function () { return fallbackCopy(v); });
      }
      return Promise.resolve(fallbackCopy(v));
    }
    function fallbackCopy(v) {
      var ta = document.createElement('textarea');
      ta.value = v; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      var done = false; try { done = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta); return done;
    }
    var pop = q('.qr-pop');
    function drawQR(value) {
      if (typeof qrcode !== 'function') return null;
      try {
        var qr = qrcode(0, 'M'); qr.addData(value); qr.make();
        var n = qr.getModuleCount(), cell = 6, margin = 4, size = (n + margin * 2) * cell, c = document.createElement('canvas');
        c.width = size; c.height = size;
        var ctx = c.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size); ctx.fillStyle = '#111111';
        for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (qr.isDark(r, k)) ctx.fillRect((k + margin) * cell, (r + margin) * cell, cell, cell);
        return c;
      } catch (e) { return null; }
    }
    var qrLoading = null;
    function loadQR() {
      if (typeof qrcode === 'function') return Promise.resolve(true);
      if (qrLoading) return qrLoading;
      qrLoading = new Promise(function (resolve) {
        var s = document.createElement('script');
        s.src = new URL('../../assets/qrcode.js', location.href).href;
        s.onload = function () { resolve(typeof qrcode === 'function'); };
        s.onerror = function () { resolve(false); };
        document.head.appendChild(s);
      });
      return qrLoading;
    }
    function openQR() {
      loadQR().then(function (okq) {
        var canvas = okq ? drawQR(shareUrl()) : null;
        if (!canvas || !pop) { setStatus('qrFail'); return; }
        var box = pop.querySelector('.qr-canvas'); box.textContent = ''; box.appendChild(canvas);
        pop._focus = document.activeElement; pop.hidden = false;
        var c = pop.querySelector('[data-qr-close]'); if (c) c.focus();
      });
    }
    function closeQR() { if (!pop) return; pop.hidden = true; if (pop._focus && pop._focus.focus) pop._focus.focus(); }
    if (pop) {
      pop.addEventListener('click', function (e) { if (e.target === pop) closeQR(); });
      var cl = pop.querySelector('[data-qr-close]'); if (cl) cl.addEventListener('click', closeQR);
      // The dialog has one focusable control (Close), so Tab and Shift+Tab both stay on it; Esc closes and focus returns to the WeChat button.
      document.addEventListener('keydown', function (e) {
        if (pop.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); closeQR(); return; }
        if (e.key === 'Tab') {
          var items = pop.querySelectorAll('button:not([disabled]),a[href],input,textarea,select,[tabindex]:not([tabindex="-1"])');
          if (!items.length) { e.preventDefault(); return; }
          var first = items[0], last = items[items.length - 1], cur = document.activeElement;
          if (!pop.contains(cur)) { e.preventDefault(); first.focus(); }
          else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
        }
      });
      document.addEventListener('focusin', function (e) {
        if (pop.hidden || pop.contains(e.target)) return;
        var c = pop.querySelector('[data-qr-close]'); if (c) c.focus();
      });
    }
    var native = q('[data-share="native"]');
    var mobile = window.matchMedia ? window.matchMedia('(max-width: 700px), (pointer: coarse)').matches : window.innerWidth <= 700;
    if (native && mobile && navigator.share) native.hidden = false;

    var sharePanel = q('.bs-share');
    if (sharePanel) sharePanel.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-share]');
      if (!b || b.tagName === 'A') return;
      var kind = b.getAttribute('data-share'), page = shareUrl();
      if (kind === 'native') { navigator.share({ title: title(), text: title(), url: page }).catch(function () {}); return; }
      if (kind === 'wechat') { openQR(); return; }
      if (kind === 'copy' || kind === 'xhs') {
        copyText(page).then(function (done) { setStatus(done ? (kind === 'xhs' ? 'copiedXhs' : 'copied') : 'copyFail'); });
      }
    });

    /* ---------- comments ---------- */
    function renderComments(list) {
      var ul = q('.bs-list'), empty = q('.bs-empty');
      if (!ul) return;
      ul.textContent = '';
      list.forEach(function (c) {
        var li = document.createElement('li'); li.className = 'bs-c';
        var av = document.createElement('div'); av.className = 'bs-av'; av.setAttribute('aria-hidden', 'true');
        av.textContent = Array.from(String(c.nick || '?'))[0] || '?';
        var cb = document.createElement('div'); cb.className = 'bs-cb';
        var ch = document.createElement('p'); ch.className = 'bs-chd';
        var nick = document.createElement('strong'); nick.className = 'bs-nick'; nick.textContent = c.nick;
        var tm = document.createElement('time'); tm.className = 'bs-time';
        var d = new Date(Number(c.at) || 0); var iso = isNaN(d) ? '' : d.toISOString().slice(0, 10);
        tm.dateTime = iso; tm.textContent = iso;
        ch.appendChild(nick); ch.appendChild(tm);
        var ct = document.createElement('p'); ct.className = 'bs-ct'; ct.textContent = c.body;
        cb.appendChild(ch); cb.appendChild(ct); li.appendChild(av); li.appendChild(cb); ul.appendChild(li);
      });
      if (empty) empty.hidden = list.length > 0;
    }
    function loadComments() {
      return call('GET', '/comments?ns=board&slug=' + encodeURIComponent(slug)).then(function (r) {
        var j = ok(r); return j && Array.isArray(j.comments) ? j.comments : [];
      });
    }
    var form = q('.bs-form');
    function fmsg(key, kind) {
      var m = q('.bs-fmsg'); if (!m) return;
      m.textContent = key ? msgText(key) : ''; m.hidden = !key; m.setAttribute('data-msg', key || ''); m.setAttribute('data-kind', kind || '');
    }
    function loadTurnstile() {
      if (!sitekey) return Promise.resolve(false);
      if (window.turnstile) { tsFailed = false; return Promise.resolve(true); }
      if (tsLoading) return tsLoading;
      tsLoading = new Promise(function (resolve) {
        var s = document.createElement('script');
        var done = false;
        function fail() { if (done) return; done = true; tsFailed = true; tsLoading = null; try { s.parentNode && s.parentNode.removeChild(s); } catch (e) {} resolve(false); }
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true; s.onload = function () { if (window.turnstile) { done = true; tsFailed = false; resolve(true); } else fail(); }; s.onerror = fail;
        // A blocked or black-holed request may never fire onerror: give up after 12 s so the visitor gets a clear message.
        setTimeout(function () { if (!done && !window.turnstile) fail(); }, 12000);
        document.head.appendChild(s);
      });
      return tsLoading;
    }
    function ensureWidget() {
      return loadTurnstile().then(function (okw) {
        var box = q('.bs-ts');
        if (!okw) { if (tsFailed && sitekey) fmsg('errCaptchaLoad', 'err'); return; }
        if (!box || widget !== null) return;
        var l = lang();
        var m = q('.bs-fmsg'); if (m && m.getAttribute('data-msg') === 'errCaptchaLoad') fmsg('', '');
        widget = window.turnstile.render(box, {
          sitekey: sitekey, language: l === 'en' ? 'en' : l === 'zh-Hans' ? 'zh-cn' : 'zh-tw', theme: 'light', appearance: 'always',
          'error-callback': function () { fmsg('errCaptchaLoad', 'err'); },
          'expired-callback': function () { fmsg('errCaptcha', 'err'); }
        });
      });
    }
    function token() {
      if (widget === null || !window.turnstile) return '';
      return window.turnstile.getResponse(widget) || '';
    }
    if (form) {
      var ta = form.querySelector('textarea'), cnt = q('.bs-count');
      function count() { if (cnt && ta) cnt.textContent = Array.from(ta.value).length + '/' + bodyMax; }
      ta.addEventListener('input', count);
      form.addEventListener('focusin', function () { ensureWidget(); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var nick = form.nick.value.replace(/\s+/g, ' ').trim(), text = form.body.value.trim();
        if (!nick || Array.from(text).length < 2) { fmsg('errNeed', 'err'); return; }
        var tk = token();
        if (sitekey && !tk) {
          // Say which problem it is: the widget could not load (blocked network), is still loading, or is waiting for the visitor.
          if (tsFailed && !window.turnstile) { fmsg('errCaptchaLoad', 'err'); ensureWidget(); }
          else if (widget === null) { fmsg('errCaptchaWait', 'err'); ensureWidget(); }
          else fmsg('errCaptcha', 'err');
          return;
        }
        var btn = form.querySelector('.bs-submit'); btn.disabled = true; fmsg('sending', '');
        call('POST', '/comment', { ns: 'board', slug: slug, vid: vid(state), nick: nick, body: text, lang: lang(), token: tk, website: form.website.value }).then(function (r) {
          btn.disabled = false;
          if (r && r.status === 200 && r.json && r.json.ok) {
            form.body.value = ''; count(); fmsg('okMsg', 'ok');
          } else {
            var e2 = r && r.json && r.json.error;
            if (r && r.status === 413) e2 = 'too-large';
            fmsg(e2 === 'too-large' ? 'errTooLarge' : e2 === 'captcha' ? 'errCaptcha' : e2 === 'rate' || (r && r.status === 429) ? 'errRate' : e2 === 'too-many-links' ? 'errLinks' : (e2 === 'bad-nick' || e2 === 'bad-body') ? 'errNeed' : 'errGeneric', 'err');
          }
          if (widget !== null && window.turnstile) { try { window.turnstile.reset(widget); } catch (x) {} }
        });
      });
    }

    paint(); fillLinks();
    if (window.MutationObserver) new MutationObserver(function () {
      fillLinks(); paint();
      var m = q('.bs-fmsg'); if (m && !m.hidden && m.getAttribute('data-msg')) fmsg(m.getAttribute('data-msg'), m.getAttribute('data-kind'));
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang'] });
    start();
  }

  function init() { var r = document.querySelector('.bs[data-slug]'); if (r) boot(r); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
