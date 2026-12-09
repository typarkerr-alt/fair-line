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

  // ---- block pinch and gesture zoom (double-tap zoom is handled by touch-action in skin.css) ----
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(g => document.addEventListener(g, e => e.preventDefault()));
})();
