// Native-app behaviours that must work even if the main script fails: links, splash, pull-to-refresh, load-failure card.
(() => {
  const $ = s => document.querySelector(s);

  // ---- links: external sites open reliably, Terms and Privacy open in an in-app sheet ----
  const sheet = $('#sheet'), frame = $('#sheetF');
  const closeSheet = () => { if (!sheet) return; sheet.hidden = true; frame.removeAttribute('src'); };
  const openSheet = (path, title) => { if (!sheet) { location.href = path; return; } $('#sheetT').textContent = title; frame.src = path; sheet.hidden = false; };
  if ($('#sheetX')) $('#sheetX').addEventListener('click', closeSheet);
  if (sheet) sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
  addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
    let u; try { u = new URL(a.getAttribute('href'), location.href); } catch { return; }
    if (u.protocol === 'mailto:' || u.protocol === 'tel:') return;
    if (u.origin !== location.origin) {
      e.preventDefault(); e.stopPropagation();
      const w = window.open(u.href, '_blank');
      if (!w) location.href = u.href;
      return;
    }
    const m = u.pathname.match(/\/(terms|privacy)\.html$/);
    if (m) { e.preventDefault(); openSheet(m[1] + '.html' + u.hash, m[1] === 'terms' ? 'Terms of Service' : 'Privacy Policy'); }
  }, true);

  // ---- splash: hide once something real is on screen ----
  const splash = $('#splash');
  const ready = () => ['#app', '#login', '#paywall', '#age'].some(s => { const el = $(s); return el && !el.hidden; });
  let tries = 0;
  const t = setInterval(() => {
    tries++;
    if (ready() || tries > 60) { clearInterval(t); setTimeout(() => splash && splash.classList.add('off'), 150); }
    if (tries === 60 && !ready()) oops();
  }, 100);
  function oops() {
    if (document.querySelector('.oops')) return;
    const d = document.createElement('div'); d.className = 'oops';
    d.innerHTML = '<h2>Fair Line is having trouble loading</h2><p>Check your connection and try again.</p><button class="btn a" type="button">Reload</button>';
    d.querySelector('button').onclick = () => location.reload();
    document.body.appendChild(d);
  }
  addEventListener('unhandledrejection', () => {});

  // ---- pull to refresh on Picks and Odds ----
  const ptr = $('#ptr');
  let y0 = 0, dy = 0, on = false, busy = false;
  const activeScroller = () => /^#(picks|board|)$/.test(location.hash) && !document.querySelector('#deck:not([hidden])') && (!sheet || sheet.hidden);
  addEventListener('touchstart', e => { on = activeScroller() && scrollY <= 0 && e.touches.length === 1; y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
  addEventListener('touchmove', e => {
    if (!on || busy) return;
    dy = e.touches[0].clientY - y0;
    if (dy > 0 && scrollY <= 0) { const p = Math.min(dy, 110); ptr.style.opacity = Math.min(1, p / 70); ptr.style.transform = `translateY(${p * 0.55 - 30}px) rotate(${p * 3}deg)`; }
    else { ptr.style.opacity = 0; }
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (!on || busy) return; on = false;
    if (dy > 80 && window.FL) {
      busy = true; ptr.classList.add('spin'); ptr.style.transform = 'translateY(14px)'; ptr.style.opacity = 1;
      if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
      try { await Promise.all([window.FL.refresh(), new Promise(r => setTimeout(r, 700))]); } catch {}
      busy = false; ptr.classList.remove('spin');
    }
    ptr.style.opacity = 0; ptr.style.transform = 'translateY(-30px)'; dy = 0;
  }, { passive: true });


  // ---- count-up on headline numbers (each distinct value animates once) ----
  const seen = new Set();
  const countUp = el => {
    if (el.dataset.cuBusy || el.dataset.cu) return;
    const t = el.textContent, m = t.match(/^([^0-9+\-]*)([+\-]?)(\d[\d,]*\.?\d*)(.*)$/);
    el.dataset.cu = '1';
    if (!m || seen.has(t) || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    seen.add(t);
    const end = parseFloat(m[3].replace(/,/g, '')), dec = (m[3].split('.')[1] || '').length, comma = m[3].includes(',');
    if (!isFinite(end) || end === 0) return;
    el.dataset.cuBusy = '1';
    const t0 = performance.now(), D = 700;
    const f = now => {
      const k = Math.min(1, (now - t0) / D), v = end * (1 - Math.pow(1 - k, 3)), n = dec ? v.toFixed(dec) : String(Math.round(v));
      el.textContent = k < 1 ? m[1] + m[2] + (comma ? Number(n).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : n) + m[4] : t;
      if (k < 1) requestAnimationFrame(f); else delete el.dataset.cuBusy;
    };
    requestAnimationFrame(f);
  };
  let pend = false;
  new MutationObserver(() => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; document.querySelectorAll('.tkn b:not(.cfd),.glance b,.cvr b').forEach(countUp); }); }).observe(document.body, { childList: true, subtree: true });

  // ---- offline banner ----
  const net = $('#net'), sync = () => { if (net) net.hidden = navigator.onLine; };
  addEventListener('online', sync); addEventListener('offline', sync); sync();

  // ---- tell people when a new version took over ----
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!had) return;
      const t = $('#toast'); if (!t) return; t.innerHTML = 'Updated. <u>Tap to reload</u>'; t.classList.add('on'); t.style.pointerEvents = 'auto';
      t.onclick = () => location.reload(); setTimeout(() => { t.classList.remove('on'); t.style.pointerEvents = ''; }, 8000);
    });
  }


  // ---- header gets depth once you scroll ----
  const top = document.querySelector('.top');
  if (top) addEventListener('scroll', () => top.classList.toggle('sc', scrollY > 8), { passive: true });

  // ---- each tab remembers where you were ----
  const pos = {}, key = () => (location.hash || '#picks').replace(/^#(game\/.*)$/, '#$1');
  let cur = key();
  addEventListener('hashchange', () => {
    pos[cur] = scrollY; cur = key();
    const y = pos[cur] || 0;
    requestAnimationFrame(() => requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' })));
  });

  // ---- swipe in from the left edge to go back from a game page ----
  let ex = 0, ey = 0, edge = false;
  addEventListener('touchstart', e => { const t = e.touches[0]; edge = t.clientX < 24 && location.hash.startsWith('#game/'); ex = t.clientX; ey = t.clientY; }, { passive: true });
  addEventListener('touchend', e => { if (!edge) return; edge = false; const t = e.changedTouches[0]; if (t.clientX - ex > 70 && Math.abs(t.clientY - ey) < 60) { if (navigator.vibrate) try { navigator.vibrate(8); } catch {} history.length > 1 ? history.back() : (location.hash = '#board'); } }, { passive: true });

  // ---- block pinch and gesture zoom (double-tap zoom is handled by touch-action in skin.css) ----
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(g => document.addEventListener(g, e => e.preventDefault()));
})();


/* ---- calmer pages: accordions, tappable game cards ---- */
(function () {
  function acc(wrap, groups) {
    groups.forEach(function (g) {
      var els = g.els.filter(Boolean); if (!els.length) return;
      var d = document.createElement('details'); d.className = 'acc' + (g.cls ? ' ' + g.cls : '');
      var s = document.createElement('summary'); s.innerHTML = '<span>' + g.title + '</span>' + (g.hint ? '<small>' + g.hint + '</small>' : ''); d.appendChild(s);
      var b = document.createElement('div'); b.className = 'accb'; d.appendChild(b);
      els[0].parentNode.insertBefore(d, els[0]);
      els.forEach(function (e) { b.appendChild(e); });
      if (g.open) d.open = true;
    });
  }
  function build() {
    var q = function (s) { return document.querySelector(s); };
    var set = q('#v-setup .wrap'); if (set && !set.dataset.acc) {
      set.dataset.acc = 1;
      var kids = Array.prototype.slice.call(set.children), groups = [], cur = null;
      kids.forEach(function (k) {
        if (k.tagName === 'H2' && k.classList.contains('sec')) { cur = { title: k.textContent, els: [], hint: '' }; groups.push(cur); k.remove(); }
        else if (cur && k.id !== 'adminOnly' && k.id !== 'soBtn' && !(k.tagName === 'P' && k.classList.contains('note') && k.textContent.indexOf('Bet only') === 0)) cur.els.push(k);
      });
      var hints = { 'Display': 'State, theme, odds format', 'Play it safe': 'Limits and breaks', 'Your sportsbooks': 'Which books you use', 'Bet sizing': 'Bankroll and Kelly', 'What counts as a pick': 'Edge and confidence', 'About': 'Feedback, tour, legal' };
      groups.forEach(function (g) { g.hint = hints[g.title] || ''; });
      var sc = q('#statusCard'); groups.unshift({ title: 'Account and data', hint: 'Sign out, live odds', els: [sc] });
      acc(set, groups);
    }
    var ln = q('#v-learn .wrap'); if (ln && !ln.dataset.acc) {
      ln.dataset.acc = 1;
      var h = ln.querySelectorAll('h2.sec');
      var sim = ln.querySelector('.card.tool');
      var lc = q('#lcards'); if (lc) lc.style.display = 'none';
      var tour = ln.querySelector('[data-tour]'); var tourWrap = tour && tour.parentNode;
      var gl = q('#glossary'), ls = q('#lessons');
      h.forEach(function (x) { x.remove(); });
      acc(ln, [
        { title: 'Lessons', hint: 'Short and plain', els: [ls], open: true },
        { title: 'Glossary', hint: 'Betting terms', els: [gl] },
        { title: 'See luck vs. edge', hint: 'Interactive simulator', els: [sim] }
      ]);
    }
    var bt = q('#v-bets .wrap'); if (bt && !bt.dataset.acc) {
      bt.dataset.acc = 1;
      var fig = q('#chart'); var card = fig && fig.closest('.card');
      if (card) { var t = card.querySelector('h3'); if (t) t.remove(); acc(bt, [{ title: 'Profit vs expected', hint: 'Chart', els: [card] }]); }
      var hh = bt.querySelector('h2.sec'); if (hh) hh.textContent = 'Your bets';
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  /* tap a game's header to open its page */
  document.addEventListener('click', function (ev) {
    var gh = ev.target.closest && ev.target.closest('.game .gh'); if (!gh || ev.target.closest('button,a')) return;
    var a = gh.closest('.game').querySelector('a[href^="#game"]'); if (a) location.hash = a.getAttribute('href');
  });
})();
