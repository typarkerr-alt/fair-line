import * as E from './engine.js';
import CONFIG from './config.js';
import * as I from './insights.js';
import * as L from './learn.js';
import * as X from './extras.js';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fP = (x, n = 1) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(n) + '%';
const pc = (x, n = 0) => (x * 100).toFixed(n) + '%';
const usd = (x, c = 0) => (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: c, maximumFractionDigits: c });
const when = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const isLive = t => { const x = Date.parse(t); return x <= Date.now() && x > Date.now() - 4.5 * 36e5; };
const ago = t => { const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
const shortGame = g => String(g || '').split(' at ').map(E.short).join(' @ ');
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } } };
const ext = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>';
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.remove('pop'); void t.offsetWidth; t.classList.add('on', 'pop'); try { if (navigator.vibrate) navigator.vibrate(12); } catch {} clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800); };
const href = u => (u && /^https:\/\//.test(u) ? ` href="${esc(u)}" target="_blank" rel="noopener"` : '');

const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;
const USER_KEYS = ['bankroll', 'kelly', 'cap', 'min_ev', 'min_conf', 'devig', 'weighting', 'my_books', 'alert_grade', 'alert_arbs', 'alert_stale', 'ntfy_topic'];
const DEFAULT_USER = { bankroll: 1000, kelly: 0.25, cap: 0.03, min_ev: 0.01, min_conf: 0.6, devig: 'power', weighting: 'sharp', my_books: E.DEFAULT_MY_BOOKS, alert_grade: 'A', alert_arbs: true, alert_stale: true, ntfy_topic: null };
const DEFAULT_APP = { books: E.DEFAULT_BOOKS, sharp_books: E.DEFAULT_SHARP_BOOKS, sports: ['basketball_nba', 'americanfootball_nfl', 'icehockey_nhl'], props_on: true, props_window_hours: 3, props_max_events: 6, props_minutes: 10, poll_minutes_near: 5, poll_minutes_far: 30, paused: false };
const SPORTS = [['americanfootball_nfl', 'NFL'], ['basketball_nba', 'NBA'], ['icehockey_nhl', 'NHL'], ['americanfootball_ncaaf', 'College football'], ['basketball_ncaab', 'College basketball'], ['baseball_mlb', 'MLB'], ['soccer_epl', 'Premier League'], ['soccer_usa_mls', 'MLS'], ['soccer_uefa_champs_league', 'Champions League'], ['soccer_spain_la_liga', 'La Liga']];
const SHARP_BOOKS = ['pinnacle', 'circasports', 'novig', 'prophetx', 'lowvig', 'betonlineag'];

const ST = { user: null, isAdmin: false, cfg: { ...DEFAULT_USER }, app: { ...DEFAULT_APP }, limits: {}, events: new Map(), quotes: [], groups: [], picks: [], arbs: [], server: new Map(), bets: [], linked: [], pull: null, hist: new Map(), ssEnabled: false, local: null, sampleBets: null };
const UI = { sort: 'best', sport: 'All', type: 'all', mkt: 'h2h', propGame: '', propMkt: 'all', fbBook: '', fbAmt: 50, tool: 'ck', open: new Set() };
let sb = null, session = null, demo = null;
const tbadge = n => { let hh = 0; for (const c of String(n)) hh = (hh * 31 + c.charCodeAt(0)) >>> 0; const w = String(n).replace(/[^A-Za-z ]/g, '').trim().split(/\s+/).filter(Boolean); const ini = ((w.length > 1 ? w[0][0] + w[w.length - 1][0] : String(n).slice(0, 2)) || '?').toUpperCase(); return `<i class="tmb" style="--h:${hh % 360}">${esc(ini)}</i>`; };
const teamOf = p => { const t = String(p.game || '').split(' @ ').find(x => x && String(p.label).startsWith(x)); return t ? tbadge(t) : ''; };
const track = name => { try { if (sb && !DEMO) sb.from('usage_events').insert({ name }).then(() => {}, () => {}); } catch {} };

/* ---------- data ---------- */
const ecfg = () => ({ devig: ST.cfg.devig, weighting: ST.cfg.weighting, myBooks: new Set(ST.cfg.my_books), limits: ST.limits, minEv: +ST.cfg.min_ev, minConf: +ST.cfg.min_conf, bankroll: +ST.cfg.bankroll, kelly: +ST.cfg.kelly, cap: +ST.cfg.cap, now: Date.now() });
function recompute() {
  ST.groups = E.groupQuotes(ST.quotes, ST.events);
  const { picks, arbs } = E.computePicks(ST.groups, ecfg());
  if (DEMO && !ST.local) { ST.hist = demo.history(picks); E.markStale(picks, ST.hist, Date.now()); }
  else {
    for (const p of picks) { const s = ST.server.get(p.id); if (s && s.stale && s.book === p.book) { p.stale = true; p.move = Number(s.move); p.score *= 1.25; } }
    picks.sort((a, b) => b.score - a.score);
  }
  ST.picks = picks; ST.arbs = arbs;
}
async function q(p) { const { data, error } = await p; if (error) throw new Error(error.message || JSON.stringify(error)); return data; }
async function pageAll(build) { const out = []; for (let f = 0; ; f += 1000) { const d = await q(build(f, f + 999)); out.push(...d); if (d.length < 1000) break; } return out; }
const numBet = b => ({ ...b, price: +b.price, fair_p: +b.fair_p, stake: +b.stake, point: b.point == null ? null : +b.point, pl: b.pl == null ? null : +b.pl, clv: b.clv == null ? null : +b.clv });
async function loadLive() {
  const uid = session.user.id, since = new Date(Date.now() - 4.5 * 36e5).toISOString();
  const [us, app, adm, lim, evs, pk, bets, linked, log] = await Promise.all([
    q(sb.from('user_settings').select('*').eq('user_id', uid)),
    q(sb.from('app_config').select('*').eq('id', 1)),
    q(sb.from('admins').select('user_id').eq('user_id', uid)),
    q(sb.from('book_limits').select('*')),
    pageAll((f, t) => sb.from('events').select('*').gt('commence_time', since).order('commence_time').range(f, t)),
    q(sb.from('picks').select('id,stale,move,book').eq('active', true).eq('stale', true)),
    pageAll((f, t) => sb.from('bets').select('*').order('created_at').range(f, t)),
    q(sb.from('linked_accounts').select('*')),
    q(sb.from('pull_log').select('*').order('at', { ascending: false }).limit(1)),
  ]);
  try { ST.results = await q(sb.from('pick_results').select('*').order('commence_time', { ascending: false }).limit(1000)); } catch (_) { ST.results = []; }
  try { const since = (ls.get('fl-snap', null) || {}).at; ST.firedAlerts = since ? await q(sb.from('price_alerts').select('*').not('fired_at', 'is', null).gt('fired_at', new Date(since).toISOString())) : []; } catch (_) { ST.firedAlerts = []; }
  try { ST.alerts = await q(sb.from('price_alerts').select('*').eq('active', true).order('created_at', { ascending: false })); } catch (_) { ST.alerts = []; }
  try { ST.waitlisted = (await q(sb.from('live_waitlist').select('user_id').eq('user_id', uid))).length > 0; } catch (_) { ST.waitlisted = false; }
  if (!us.length) { await q(sb.from('user_settings').upsert({ user_id: uid })); }
  ST.user = session.user;
  ST.cfg = { ...DEFAULT_USER, ...(us[0] || {}) };
  ST.app = { ...DEFAULT_APP, ...(app[0] || {}) };
  ST.isAdmin = adm.length > 0;
  ST.limits = Object.fromEntries(lim.map(l => [l.book, l]));
  ST.events = new Map(evs.map(e => [e.id, e]));
  ST.server = new Map(pk.map(p => [p.id, p]));
  ST.bets = bets.map(numBet);
  ST.linked = linked;
  ST.pull = log[0] || null;
  const ids = [...ST.events.keys()], quotes = [];
  for (let i = 0; i < ids.length; i += 40) quotes.push(...await pageAll((f, t) => sb.from('prices').select('*').in('event_id', ids.slice(i, i + 40)).range(f, t)));
  ST.quotes = quotes;
  recompute();
}
async function loadDemo() {
  const m = await import('./demo.js');
  demo = { history: m.demoHistory };
  ST.cfg = { ...DEFAULT_USER, ...ls.get('fl-demo-cfg', {}) };
  ST.limits = ls.get('fl-demo-limits', {});
  ST.local = ls.get('fl-local-feed', null);
  if (ST.local && ST.local.events && ST.local.events.length) {
    const keep = ST.local.events.filter(e => Date.parse(e.commence_time) > Date.now() - 4.5 * 36e5);
    ST.events = new Map(keep.map(e => [e.id, e])); ST.quotes = ST.local.quotes.filter(x => ST.events.has(x.event_id));
    ST.pull = { at: new Date(ST.local.at).toISOString() };
  } else {
    ST.local = null;
    const d = m.demoData(); ST.events = d.events; ST.quotes = d.quotes;
    ST.pull = { at: new Date(Date.now() - 90e3).toISOString() };
  }
  ST.bets = [...ls.get('fl-demo-bets', [])];
  ST.sampleBets = m.demoBets();
  recompute();
}
window.FL = { refresh: () => refresh() };
async function refresh() { try { if (DEMO) await loadDemo(); else await loadLive(); renderAll(); loadInjuries(); } catch (e) { console.error(e); toast('Could not load: ' + e.message); } }
async function callFn(fn, action, body = {}) {
  if (DEMO) { toast('Connect the backend to use this'); return null; }
  const r = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/${fn}?action=${action}`, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

/* ---------- writes ---------- */
async function saveCfg(patch) {
  const up = {}, ap = {};
  for (const [k, v] of Object.entries(patch)) (USER_KEYS.includes(k) ? up : ap)[k] = v;
  Object.assign(ST.cfg, up); Object.assign(ST.app, ap);
  if (DEMO) ls.set('fl-demo-cfg', ST.cfg);
  else {
    try {
      if (Object.keys(up).length) await q(sb.from('user_settings').update({ ...up, updated_at: new Date().toISOString() }).eq('user_id', ST.user.id));
      if (Object.keys(ap).length) await q(sb.from('app_config').update({ ...ap, updated_at: new Date().toISOString() }).eq('id', 1));
    } catch (e) { toast('Not saved: ' + e.message); }
  }
  recompute(); renderAll();
}
async function saveLimit(book, patch) {
  ST.limits[book] = { ...(ST.limits[book] || { book, status: 'open', max_stake: null }), ...patch };
  if (DEMO) ls.set('fl-demo-limits', ST.limits);
  else { try { await q(sb.from('book_limits').upsert({ user_id: ST.user.id, book, status: ST.limits[book].status, max_stake: ST.limits[book].max_stake, updated_at: new Date().toISOString() })); } catch (e) { toast('Not saved: ' + e.message); } }
  recompute(); renderAll();
}
async function addBet(b) {
  const row = { event_id: null, sport_key: null, event_start: null, market: null, outcome: null, point: null, game: '', book: '', kind: 'normal', source: 'manual', ...b };
  if (DEMO) { ST.bets.push({ ...row, id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), created_at: new Date().toISOString(), status: 'open', clv: null }); ls.set('fl-demo-bets', ST.bets); renderBets(); return; }
  try { const d = await q(sb.from('bets').insert(row).select().single()); ST.bets.push(numBet(d)); renderBets(); } catch (e) { toast('Not saved: ' + e.message); }
}
async function updateBet(id, patch) {
  const b = ST.bets.find(x => x.id === id); if (!b) return;
  Object.assign(b, patch);
  if (DEMO) ls.set('fl-demo-bets', ST.bets); else { try { await q(sb.from('bets').update(patch).eq('id', id)); } catch (e) { toast('Not saved: ' + e.message); } }
  renderBets();
}
async function deleteBet(id) {
  ST.bets = ST.bets.filter(x => x.id !== id);
  if (DEMO) ls.set('fl-demo-bets', ST.bets); else { try { await q(sb.from('bets').delete().eq('id', id)); } catch (e) { toast('Not deleted: ' + e.message); } }
  renderBets();
}
const logPick = p => { addBet({ source: 'pick', event_id: p.event_id, sport_key: p.sport_key, event_start: p.commence_time, market: p.market, outcome: p.outcome, point: p.point, pick: p.label, game: p.game, book: p.book, price: p.price, fair_p: p.fair_p, stake: p.stake }); toast(`Logged ${p.label} ${E.fAm(p.price)} for ${usd(p.stake)}`); };

/* ---------- shared bits ---------- */
const SAVED = '★ Saved';
const sportsInData = () => ['All', SAVED, ...new Set([...ST.events.values()].map(e => e.sport_title))];
const saved = () => new Set(ls.get('fl-saved', []));
const SPI = { nfl: '🏈', 'ncaa football': '🏈', ncaaf: '🏈', nba: '🏀', ncaab: '🏀', 'ncaa basketball': '🏀', nhl: '🏒', mlb: '⚾', epl: '⚽', mls: '⚽', soccer: '⚽', 'la liga': '⚽', 'champions league': '⚽', 'uefa champions league': '⚽' };
const sIco = t => { const k = String(t || '').toLowerCase(); const hit = SPI[k] || Object.entries(SPI).find(([n]) => k.includes(n))?.[1]; return hit ? hit + ' ' : ''; };
const sportOpts = () => sportsInData().map(s => `<option value="${esc(s)}"${UI.sport === s ? ' selected' : ''}>${s === 'All' ? 'All sports' : sIco(s) + esc(s)}</option>`).join('');
const inSport = x => UI.sport === 'All' || (UI.sport === SAVED ? saved().has(x.event_id || (x.event && x.event.id)) : false) || (x.sport_title || (x.event && x.event.sport_title)) === UI.sport;
const seg = (items, cur, attr) => items.map(([k, t]) => `<button type="button" data-${attr}="${esc(k)}" aria-pressed="${cur === k}">${esc(t)}</button>`).join('');
function renderSrc() {
  const c = $('#src');
  const dot = w => `<i class="dot${w ? ' warn' : ''}"></i>`;
  if (DEMO && !ST.local) { c.innerHTML = dot(true) + 'Demo'; return; }
  if (!ST.pull) { c.innerHTML = dot(true) + 'Waiting for odds'; return; }
  const m = (Date.now() - Date.parse(ST.pull.at)) / 6e4;
  const warn = ST.app.paused || m > (ST.local ? 15 : Math.max(15, ST.app.poll_minutes_far * 1.5));
  c.innerHTML = dot(warn) + (ST.app.paused && !DEMO ? 'Paused' : (ST.local ? 'Pasted ' : 'Updated ') + ago(ST.pull.at));
}

/* ---------- picks ---------- */
let PL = [];
function whyText(p) {
  const ref = ST.cfg.weighting === 'pin' ? 'Pinnacle' : `${p.books - 1} other books${ST.cfg.weighting === 'sharp' ? ', sharp books weighted up' : ''}`;
  return `Fair chance ${pc(p.fair_p, 1)} from ${ref}. ${E.bookName(p.book)} pays ${E.fAm(p.price)}, which implies only ${pc(1 / p.price, 1)}.${p.stale ? ` The fair line moved ${(p.move * 100).toFixed(1)} points since ${E.bookName(p.book)} last changed this price ${ago(p.changed)}, so grab it before it moves.` : ''}`;
}
function evBlock(p) {
  let e = null; try { e = I.evidence(p, ST.groups, ecfg()); } catch (_) {}
  return `<div class="why2">${I.whyHTML(p, e)}</div>${e ? I.evidenceHTML(e, p, ST.pull && ST.pull.at) : ''}<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn g sm" type="button" data-share="${esc(p.id)}">Copy text</button><button class="btn g sm" type="button" data-shimg="${esc(p.id)}">Share image</button><button class="btn g sm" type="button" data-star="${esc(p.event_id)}">${saved().has(p.event_id) ? '★ Saved' : '☆ Save game'}</button></div>`;
}
const SORTS = { best: 'Best overall', edge: 'Biggest edge', conf: 'Most confident', soon: 'Starting soonest' };
function sortPicks(a) {
  const f = { best: (x, y) => y.score - x.score, edge: (x, y) => y.ev - x.ev, conf: (x, y) => y.conf - x.conf, soon: (x, y) => Date.parse(x.commence_time) - Date.parse(y.commence_time) }[UI.sort] || (() => 0);
  return a.slice().sort(f);
}
function renderGlance() {
  if (!ST.pull && !ST.events.size) { $('#glance').innerHTML = ''; return; }
  const soon = [...ST.events.values()].filter(e => { const t = Date.parse(e.commence_time); return t > Date.now() && t < Date.now() + 36e5 * 24; }).length;
  const age = ST.pull ? Math.round((Date.now() - Date.parse(ST.pull.at)) / 6e4) : null;
  const fresh = age === null ? '' : age < 90 ? 'Prices are recent.' : 'Prices are a few hours old. Always confirm at the sportsbook.';
  $('#glance').innerHTML = `<div class="card pad glance"><div><b>${soon}</b><span>games in the next 24 hours</span></div><div><b>${ST.picks.length}</b><span>bets beat the fair line</span></div><div><b>${age === null ? '—' : age < 60 ? age + 'm' : Math.round(age / 60) + 'h'}</b><span>since last update</span></div></div><p class="note" style="margin:6px 4px 0">${esc(fresh)} <a href="#setup" style="color:var(--acci)">Want live prices?</a></p>`;
}




/* ---------- 21+ age gate ---------- */
// A self-declared check, shown once. Only "confirmed" is saved, never the birthday.
const ageOk = () => ls.get('fl-age-ok', 0) > 0;
function ageGate() {
  return new Promise(resolve => {
    const el = $('#age'); el.hidden = false; document.body.style.overflow = 'hidden';
    const blocked = () => { el.innerHTML = `<div class="agec"><h1>Sorry</h1><p>Fair Line is for people 21 and older.</p><p class="note">${esc(HELP)}</p></div>`; };
    if (ls.get('fl-age-no', 0)) return blocked();
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], y0 = new Date().getFullYear();
    el.innerHTML = `<div class="agec"><h1>Are you 21 or older?</h1><p class="note" style="margin:0">Fair Line shows sports betting odds, so we need to check your age. We don’t save your birthday.</p>
      <div class="pair3"><select id="aM" aria-label="Birth month"><option value="">Month</option>${MON.map((m, i) => `<option value="${i}">${m}</option>`).join('')}</select><select id="aD" aria-label="Birth day"><option value="">Day</option>${Array.from({ length: 31 }, (_, i) => `<option>${i + 1}</option>`).join('')}</select><select id="aY" aria-label="Birth year"><option value="">Year</option>${Array.from({ length: 100 }, (_, i) => `<option>${y0 - i}</option>`).join('')}</select></div>
      <label class="chk"><input type="checkbox" id="aT"> <span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
      <button class="btn a" type="button" id="aGo" disabled>Continue</button><p class="note" id="aErr" style="margin:0"></p></div>`;
    const ready = () => { $('#aGo').disabled = !($('#aM').value !== '' && $('#aD').value && $('#aY').value && $('#aT').checked); };
    el.addEventListener('change', ready);
    $('#aGo').addEventListener('click', () => {
      const m = +$('#aM').value, d = +$('#aD').value, y = +$('#aY').value, b = new Date(y, m, d);
      if (b.getMonth() !== m || b.getDate() !== d) { $('#aErr').textContent = 'That date does not exist. Please check it.'; return; }
      const now = new Date(); let age = now.getFullYear() - y; if (now.getMonth() < m || (now.getMonth() === m && now.getDate() < d)) age--;
      if (age < 21) { ls.set('fl-age-no', Date.now()); blocked(); return; }
      ls.set('fl-age-ok', Date.now()); el.hidden = true; document.body.style.overflow = ''; resolve();
    });
  });
}

/* ---------- push notifications and price alerts ---------- */
const b64u = s => { const r = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
const pushOK = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let PUSH = 'unknown';
function renderPushRow() {
  const el = $('#pushRow'); if (!el) return;
  const m = { unsupported: ['Push notifications<small>Not available here. On iPhone, add Fair Line to your Home Screen first, then open it from there.</small>', ''],
    denied: ['Push notifications<small>Blocked in your browser settings. Allow notifications for this site to turn them on.</small>', ''],
    off: ['Push notifications<small>Get a pop-up when a bet beats the fair line or a price you are watching arrives</small>', '<button class="btn sm a" type="button" data-push="on">Turn on</button>'],
    on: ['Push notifications<small>On for this device</small>', '<button class="btn sm g" type="button" data-push="off">Turn off</button>'],
    unknown: ['Push notifications<small>Checking…</small>', ''] }[ST.app.vapid_public || PUSH === 'on' ? PUSH : (PUSH === 'unsupported' || PUSH === 'denied' ? PUSH : 'wait')] || ['Push notifications<small>Ready after the next price update. Check back in a little while.</small>', ''];
  el.innerHTML = `<span>${m[0]}</span>${m[1]}`;
}
async function pushStatus() {
  if (DEMO || !pushOK()) { PUSH = 'unsupported'; if (DEMO) { const el = $('#pushRow'); if (el) el.innerHTML = '<span>Push notifications<small>Sign in to turn these on</small></span>'; return; } }
  else try { const reg = await navigator.serviceWorker.ready, s = await reg.pushManager.getSubscription(); PUSH = s ? 'on' : Notification.permission === 'denied' ? 'denied' : 'off'; } catch (_) { PUSH = 'unsupported'; }
  renderPushRow(); renderAlertAsk();
}
async function pushToggle(on) {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (on) {
      if (await Notification.requestPermission() !== 'granted') { PUSH = 'denied'; renderPushRow(); return; }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(ST.app.vapid_public) }), j = sub.toJSON();
      await q(sb.from('push_subs').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_id: session.user.id }, { onConflict: 'endpoint' }));
      PUSH = 'on'; toast('Push notifications are on');
    } else {
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await q(sb.from('push_subs').delete().eq('endpoint', sub.endpoint)); await sub.unsubscribe(); }
      PUSH = 'off'; toast('Push notifications are off');
    }
  } catch (e) { toast('Could not change notifications: ' + (e.message || e)); }
  renderPushRow();
}
async function alertSet(target) {
  track('alert_set');
  const { g, i } = CK[UI.ck] || {}; if (!g) return;
  if (DEMO) return toast('Sign in to set price alerts');
  if (!(target > 1)) return toast('Enter a price like +115');
  try {
    const row = await q(sb.from('price_alerts').insert({ user_id: session.user.id, event_id: g.event.id, market: g.market, outcome: g.outcomes[i].key, label: g.labels[i], game: shortGame(g.event.away + ' at ' + g.event.home), commence_time: g.event.commence_time, target }).select());
    ST.alerts = [...(row || []), ...(ST.alerts || [])]; toast('Alert set. We will tell you when it hits ' + E.fAm(target) + '.'); renderAlerts(); renderCheck();
  } catch (e) { toast('Could not set the alert'); }
}
function renderAlerts() {
  const el = $('#alertList'); if (!el) return;
  const a = (ST.alerts || []).filter(x => x.active);
  el.innerHTML = a.length ? a.map(x => `<div class="li"><span>${esc(x.label)}<small>${esc(x.game || '')} · tell me at ${E.fAm(+x.target)} or better</small></span><button class="btn sm g" type="button" data-alertdel="${esc(x.id)}">Remove</button></div>`).join('') : '<div class="li"><span>No price alerts yet<small>Open Tools, then Check a bet, to set one</small></span></div>';
}


/* ---------- your state ---------- */
const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington, D.C.', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
// Best information as of late 2026. "closed": no legal sports betting. "limited": in-person or tribal venues only, or approved but not live. Nebraska also has no online betting.
const STATE_STATUS = { closed: ['AL', 'AK', 'CA', 'GA', 'HI', 'ID', 'MN', 'OK', 'SC', 'TX', 'UT', 'NE'], limited: ['MS', 'NM', 'ND', 'SD', 'WA', 'WI'] };
const stateStatus = c => STATE_STATUS.closed.includes(c) ? 'closed' : STATE_STATUS.limited.includes(c) ? 'limited' : 'online';
function renderState() {
  const c = ls.get('fl-state', ''), st = c ? stateStatus(c) : '';
  const note = st === 'closed' ? `<div class="gcard stop" style="margin-top:10px"><b>Sports betting isn’t legal in ${esc(STATES[c])}.</b> As far as we know, you can’t place these bets there. Fair Line is for information, and you can still learn how the numbers work.</div>`
    : st === 'limited' ? `<div class="gcard" style="margin-top:10px"><b>Online betting may not be live in ${esc(STATES[c])}.</b> It is limited to in-person or tribal venues, or not started yet. Check what your state allows before you bet.</div>` : '';
  $('#stateNote').innerHTML = note;
  $('#stateAsk').innerHTML = c ? '' : `<div class="card pad" style="margin-top:12px"><b>Where do you bet?</b><p class="note" style="margin:4px 0 8px">Sports betting laws differ by state. We’ll flag anything that matters for yours. We keep this on your device only.</p><select class="sel" id="stateSel0" aria-label="Your state"><option value="">Choose your state</option>${Object.entries(STATES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>`;
}


/* ---------- game page ---------- */
const MKT_NAME = { h2h: 'Moneyline', spreads: 'Spread', totals: 'Total' };
let GAMEID = null;
function gameLink(id) { return `<button class="btn sm g" type="button" data-game="${esc(id)}">Game page</button>`; }
async function renderGame(id) {
  GAMEID = id;
  const gs = ST.groups.filter(g => g.event.id === id && !E.isProp(g.market)).sort((a, b) => ['h2h', 'spreads', 'totals'].indexOf(a.market) - ['h2h', 'spreads', 'totals'].indexOf(b.market));
  const el = $('#gameBody');
  if (!gs.length) { el.innerHTML = '<div class="ph"><h1>Game not found</h1><p>It may have started or been removed.</p></div><a class="btn g" href="#board">Back to Odds</a>'; return; }
  const ev = gs[0].event, cfg = ecfg();
  el.innerHTML = `<a class="back" href="#board">‹ Odds</a><div class="ph"><h1>${esc(shortGame(ev.away + ' at ' + ev.home))}</h1><p>${oldPill(ev.id)}${esc(ev.sport_title)} · ${isLive(ev.commence_time) ? 'Live now' : when(ev.commence_time)} ${starBtn(ev.id)}</p></div>
    <div id="gInj"></div><div id="gChart"></div>
    ${gs.map(g => {
      const a = E.analyze(g, cfg);
      return `<h2 class="sec">${MKT_NAME[g.market] || g.market}</h2><div class="card list gm2">${a.outs.map(o => `<div class="out"><div class="o1"><b>${esc(o.label)}</b><span>${pc(o.fair, 1)} real chance · fair ${E.fAm(1 / o.fair)}</span><i class="pbar"><i style="width:${pc(o.fair, 1)}"></i></i><span class="mv" data-mv="${esc(E.fairKey(g.event.id, g.market, o.key))}"></span></div>${priceBtn(o)}${evCell(o)}</div>`).join('')}<details class="all"><summary>Compare all ${a.books.length} books</summary>${bookTable(a)}</details></div>`;
    }).join('')}
    <p class="note" style="margin:12px 4px">“Real chance” is the market’s fair estimate with each book’s margin removed. “Fair” is the price that chance is worth.</p>`;
  renderInjuries(ev);
  if (DEMO) return;
  try {
    const rows = await q(sb.from('fair_history').select('fkey,fair,at').eq('event_id', id).gt('at', new Date(Date.now() - 36 * 36e5).toISOString()).order('at'));
    if (GAMEID !== id) return;
    const by = new Map(); for (const r of rows) { if (!by.has(r.fkey)) by.set(r.fkey, []); by.get(r.fkey).push({ t: Date.parse(r.at), v: +r.fair }); }
    for (const s of el.querySelectorAll('[data-mv]')) {
      const h = by.get(s.dataset.mv); if (!h || h.length < 2) continue;
      const d = (h[h.length - 1].v - h[0].v) * 100; if (Math.abs(d) < 0.2) continue;
      s.innerHTML = `<b class="${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pts</b> since ${esc(new Date(h[0].t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}`;
    }
    const g0 = gs.find(g => g.market === 'h2h');
    if (g0) {
      const lines = g0.outcomes.map(o => by.get(E.fairKey(id, 'h2h', o.key)) || []).map((h, i) => ({ h, label: g0.labels[i] }));
      if (lines.every(l => l.h.length >= 2)) {
        const all = lines.flatMap(l => l.h), t0 = Math.min(...all.map(r => r.t)), t1 = Math.max(Date.now(), ...all.map(r => r.t)), lo = Math.min(...all.map(r => r.v)) - 0.01, hi = Math.max(...all.map(r => r.v)) + 0.01;
        const X_ = t => 8 + 304 * (t - t0) / Math.max(1, t1 - t0), Y_ = v => 10 + 100 * (hi - v) / (hi - lo);
        $('#gChart').innerHTML = `<div class="card pad" style="margin-top:12px"><b>How the market sees it</b><svg viewBox="0 0 320 124" width="100%" role="img" aria-label="Fair win chance over time">${lines.map((l, i) => `<path d="${l.h.map((r, k) => (k ? 'L' : 'M') + X_(r.t).toFixed(1) + ',' + Y_(r.v).toFixed(1)).join('')}" fill="none" stroke="${i ? 'var(--mute)' : 'var(--acc)'}" stroke-width="2.4"${i ? ' stroke-dasharray="5 4"' : ''}/>`).join('')}</svg><p class="note" style="margin:0">${lines.map((l, i) => `<span style="color:${i ? 'var(--mute)' : 'var(--acci)'}">${i ? '- - ' : '— '}${esc(l.label)} ${pc(l.h[l.h.length - 1].v, 1)}</span>`).join(' &nbsp; ')}</p></div>`;
      }
    }
  } catch (_) { /* history is a bonus */ }
}
/* ---------- injury report (ESPN's public feed, fetched in the browser) ---------- */
const ESPN = { americanfootball_nfl: 'football/nfl', basketball_nba: 'basketball/nba', icehockey_nhl: 'hockey/nhl', baseball_mlb: 'baseball/mlb' };
const INJ = {};
const INJ_RANK = { Out: 0, Doubtful: 1, Questionable: 2 };
const KEY_POS = new Set(['QB', 'G']);   // a quarterback or hockey goalie missing changes a line the most
async function loadInjuries() {
  let got = false;
  for (const sk of new Set([...ST.events.values()].map(e => e.sport_key))) {
    const path = ESPN[sk]; if (!path) continue;
    const c = ls.get('fl-inj-' + sk, null);
    if (c && Date.now() - c.at < 30 * 60e3) { INJ[sk] = c.d; got = true; continue; }
    try {
      const j = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/injuries`).then(r => { if (!r.ok) throw 0; return r.json(); }), d = {};
      for (const t of j.injuries || []) d[t.displayName] = (t.injuries || []).filter(i => i.status in INJ_RANK).map(i => ({ n: i.athlete && i.athlete.displayName, pos: (i.athlete && i.athlete.position && i.athlete.position.abbreviation) || '', s: i.status, t: (i.details && i.details.type) || '' })).sort((x, y) => INJ_RANK[x.s] - INJ_RANK[y.s]);
      INJ[sk] = d; ls.set('fl-inj-' + sk, { at: Date.now(), d }); got = true;
    } catch (_) { /* optional extra: stay quiet if it is unavailable */ }
  }
  if (got) { renderPicks(); if (GAMEID && !$('#v-game').hidden) renderInjuries(ST.groups.find(g => g.event.id === GAMEID)?.event); }
}
function teamInj(sk, name) {
  const d = INJ[sk]; if (!d || !name) return [];
  return d[name] || d[Object.keys(d).find(k => k.split(' ').pop() === name.split(' ').pop())] || [];
}
function injWatch(sk, away, home) {
  const l = [...teamInj(sk, away), ...teamInj(sk, home)];
  const hard = l.filter(x => x.s !== 'Questionable'), key = l.filter(x => KEY_POS.has(x.pos));
  return { l, flag: key.length > 0 || hard.length >= 2, key, hard };
}
// with many sports in rotation, a game's prices can be hours old: say so
function oldPill(eventId) {
  const ev = ST.events.get(eventId), t = ev && Date.parse(ev.updated_at);
  if (!t || Date.now() - t < 3 * 36e5) return '';
  const h = Math.round((Date.now() - t) / 36e5);
  return `<span class="pill stale" title="Prices for this game were last refreshed ${h} hours ago">Prices ${h}h old</span> `;
}
function injPill(p) {
  const [aw, hm] = String(p.game || '').split(' at '), w = injWatch(p.sport_key, aw, hm);
  return w.flag ? `<span class="pill stale" title="${esc(w.l.slice(0, 6).map(x => x.n + ' (' + x.s + ')').join(', '))}">Injury news</span> ` : '';
}
function renderInjuries(ev) {
  const el = $('#gInj'); if (!el || !ev) return;
  const sk = ev.sport_key, sides = [ev.away, ev.home].map(t => ({ t, l: teamInj(sk, t) }));
  if (!INJ[sk]) { el.innerHTML = ''; return; }
  const w = injWatch(sk, ev.away, ev.home);
  el.innerHTML = `<div class="card pad" style="margin-top:12px"><b>Injury report</b>${w.flag ? `<div class="gcard" style="margin:8px 0"><b>Heads up.</b> ${w.key.length ? 'A key player is listed. ' : ''}A late change can move this line, so check the price again close to game time.</div>` : ''}
    ${sides.map(s => `<p class="note" style="margin:8px 0 2px"><b>${esc(s.t)}</b></p>${s.l.length ? s.l.slice(0, 8).map(x => `<div class="gr"><span>${esc(x.n)} <span class="mute">${esc(x.pos)}${x.t ? ' · ' + esc(x.t) : ''}</span></span><span></span><span class="${x.s === 'Questionable' ? 'mute' : 'neg'}">${esc(x.s)}</span></div>`).join('') : '<p class="note" style="margin:0">No one listed.</p>'}`).join('')}
    <p class="note" style="margin:8px 0 0">From ESPN’s public injury list. It can lag behind team news.</p></div>`;
}



/* ---------- since you last looked ---------- */
let RECAP;   // undefined = not computed yet this visit; null = nothing to show
function buildRecap() {
  const snap = ls.get('fl-snap', null), now = Date.now();
  if (snap && now - snap.at < 20 * 60e3) return null;                 // a quick reload: keep the earlier baseline
  const items = [];
  if (snap) {
    const before = new Set(snap.picks || []), fresh = ST.picks.filter(p => !before.has(p.id));
    if (fresh.length) items.push(`<b>${fresh.length} new bet${fresh.length === 1 ? '' : 's'}</b> beat the fair line${fresh[0] ? `, led by ${esc(fresh[0].label)} ${E.fAm(fresh[0].price)}` : ''}.`);
    const cfg = ecfg();
    for (const b of ST.bets.filter(x => x.status === 'open').slice(0, 3)) {
      const g = ST.groups.find(x => x.event.id === b.event_id && x.market === b.market), i = g ? g.outcomes.findIndex(o => o.key === b.outcome && (o.point ?? null) === (b.point ?? null)) : -1;
      if (!g || i < 0) continue;
      const best = Math.max(0, ...[...cfg.myBooks].map(k => (g.L[k] || [])[i] || 0));
      if (best > 1 && Math.abs(best - b.price) > 0.005) items.push(`<b>${esc(b.pick)}</b>: you took ${E.fAm(+b.price)}, now ${E.fAm(best)}. ${best < b.price ? 'The price moved against you, so you got a good number.' : 'It got better since you bet, so the market likes it less.'}`);
    }
    const done = ST.bets.filter(b => b.status !== 'open' && b.settled_at && Date.parse(b.settled_at) > snap.at);
    if (done.length) { const pl = done.reduce((s, b) => s + (+b.pl || 0), 0); items.push(`<b>${done.length} bet${done.length === 1 ? '' : 's'} settled</b>${pl ? `: ${pl >= 0 ? '+' : '−'}${usd(Math.abs(pl), 2)}` : ''}.`); }
    for (const a of (ST.firedAlerts || [])) items.push(`<b>Price alert hit:</b> ${esc(a.label)} reached ${E.fAm(+a.target)}.`);
  }
  ls.set('fl-snap', { at: now, picks: ST.picks.map(p => p.id).slice(0, 300) });
  return items.length ? { items, since: snap.at } : null;
}
function renderRecap() {
  if (RECAP === undefined && (ST.picks.length || ST.groups.length)) RECAP = buildRecap();
  const el = $('#recap'); if (!el) return;
  el.innerHTML = RECAP && !RECAP.closed ? `<div class="card pad" style="margin-top:12px"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>Since you last looked</b><span class="note" style="margin:0">${esc(ago(new Date(RECAP.since).toISOString()))}</span></div><ul class="recap">${RECAP.items.map(i => `<li>${i}</li>`).join('')}</ul><button class="btn g sm" type="button" data-recap="x">Got it</button></div>` : '';
}


/* ---------- bankroll, goal and limit ---------- */
function renderBankroll() {
  const el = $('#bankroll'); if (!el) return;
  const sample = !ST.bets.some(b => b.status !== 'open') && ST.sampleBets, start = ST.cfg.bankroll || 1000, pts = CUR.pts;
  if (CUR.n < 1) { el.innerHTML = `<div class="card pad" style="margin-top:12px"><b>Bankroll</b><p class="note" style="margin:6px 0 0">Your starting bankroll is ${usd(start)}. Log and settle a few bets and your balance line shows up here. You can change the starting amount in Settings.</p></div>`; return; }
  const now = start + CUR.act, goal = +ls.get('fl-goal', 0), lim = +ls.get('fl-limit', 0), lost = X.netLoss(ST.bets, 30);
  const vals = pts.map(p => start + p.a), lo = Math.min(...vals, start), hi = Math.max(...vals, goal || 0, start), W = 300, H = 90, X_ = i => 6 + (W - 12) * i / Math.max(1, vals.length - 1), Y_ = v => 8 + (H - 16) * (hi - v) / Math.max(1, hi - lo);
  const line = vals.map((v, i) => (i ? 'L' : 'M') + X_(i).toFixed(1) + ',' + Y_(v).toFixed(1)).join('');
  const big = Math.max(0, ...ST.bets.filter(b => b.kind !== 'free_bet').map(b => +b.stake || 0)), lo1 = Math.round(now * 0.01), hi1 = Math.round(now * 0.03);
  el.innerHTML = `<div class="card pad" style="margin-top:12px"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>Bankroll${sample ? ' (sample)' : ''}</b><b class="num ${CUR.act >= 0 ? 'pos' : 'neg'}">${usd(now)}</b></div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Bankroll over time"><line x1="6" x2="${W - 6}" y1="${Y_(start).toFixed(1)}" y2="${Y_(start).toFixed(1)}" stroke="var(--mute)" stroke-dasharray="3 4" opacity=".6"/>${goal > start ? `<line x1="6" x2="${W - 6}" y1="${Y_(goal).toFixed(1)}" y2="${Y_(goal).toFixed(1)}" stroke="var(--acc)" stroke-dasharray="2 3"/>` : ''}<path d="${line}" fill="none" stroke="var(--acc)" stroke-width="2.4"/></svg>
    <p class="note" style="margin:2px 0 8px">Started at ${usd(start)}. ${CUR.act >= 0 ? 'Up' : 'Down'} ${usd(Math.abs(CUR.act))} over ${CUR.n} settled bet${CUR.n === 1 ? '' : 's'}.</p>
    ${goal > start ? `<div class="mbar"><i style="width:${Math.max(0, Math.min(100, (now - start) / (goal - start) * 100)).toFixed(0)}%"></i></div><p class="note" style="margin:4px 0 8px">${now >= goal ? 'Goal reached.' : `${usd(goal - now)} to go to ${usd(goal)}.`}</p>` : ''}
    <p style="margin:0 0 8px;font-size:14px"><b>Stake reminder:</b> most bets should be about ${usd(lo1)} to ${usd(hi1)} (1–3% of your bankroll). ${big > now * 0.05 ? `<span class="neg">Your biggest bet, ${usd(big)}, is over 5% of it. One bad night can hurt.</span>` : 'Small bets let the edge play out.'}</p>
    ${lim > 0 ? `<div class="mbar ${lost >= lim ? 'bad' : lost >= lim * 0.8 ? 'warn' : ''}"><i style="width:${Math.max(0, Math.min(100, lost / lim * 100)).toFixed(0)}%"></i></div><p class="note" style="margin:4px 0 8px">Last 30 days: ${lost > 0 ? 'down ' + usd(lost) : 'no net loss'} of your ${usd(lim)} loss limit.</p>` : '<p class="note" style="margin:0 0 8px">No loss limit set. A limit is the best protection you can give yourself.</p>'}
    <button class="btn g sm" type="button" data-recimg="1" style="margin-bottom:8px">Share my week as an image</button>
    <div class="pair"><label class="f">Bankroll goal ($)<input id="goalIn" inputmode="decimal" value="${goal || ''}" placeholder="e.g. ${Math.round(start * 1.25)}"></label><label class="f">Monthly loss limit ($)<input id="limIn2" inputmode="decimal" value="${lim || ''}" placeholder="e.g. ${Math.round(start * 0.2)}"></label></div></div>`;
}

/* ---------- swipe components ---------- */
const carousel = (title, hint, cards) => `<div class="spkt"><b>${title}</b><span class="spkh2">${hint}</span><span class="spka"><button type="button" data-spk="-1" aria-label="Previous">‹</button><button type="button" data-spk="1" aria-label="Next">›</button></span></div><div class="spkr" tabindex="0">${cards.join('')}</div><div class="cdots">${cards.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>`;
document.addEventListener('scroll', e => { const r = e.target; if (!r.classList || !r.classList.contains('spkr') || !r.firstElementChild) return; const k = Math.round(r.scrollLeft / (r.firstElementChild.offsetWidth + 10)); [...r.nextElementSibling.children].forEach((d, i) => d.classList.toggle('on', i === k)); }, true);

function renderSoon() {
  const el = $('#soon'); if (UI.mkt !== 'h2h' || ($('#bSearch').value || '').trim()) { el.innerHTML = ''; return; }
  const cfg = ecfg(), gs = ST.groups.filter(g => g.market === 'h2h' && inSport(g) && Date.parse(g.event.commence_time) > Date.now()).sort((a, b) => Date.parse(a.event.commence_time) - Date.parse(b.event.commence_time)).slice(0, 8);
  if (gs.length < 2) { el.innerHTML = ''; return; }
  el.innerHTML = carousel('Starting soon', 'Tap a game to jump to it', gs.map(g => {
    const a = E.analyze(g, cfg), ev = g.event;
    return `<button type="button" class="pkc gm" data-find="${esc(ev.home)}"><div class="spkh"><span class="mute">${esc(ev.sport_title)} · ${when(ev.commence_time)}</span>${a.outs.some(o => o.win) ? '<span class="pill">Value</span>' : ''}</div>
      ${a.outs.map(o => `<div class="gr"><b>${esc(o.label.replace(' ML', ''))}</b><span class="mute">${pc(o.fair, 0)}</span><span class="num${o.win ? ' pos' : ''}">${o.best ? E.fAm(o.best.d) : '–'}</span></div>`).join('')}</button>`;
  }));
}
function renderOpenBets() {
  const el = $('#obets'), op = ST.bets.filter(b => b.status === 'open' && Date.parse(b.event_start || 0) > Date.now() - 864e5);
  if (!op.length) { el.innerHTML = ''; return; }
  el.innerHTML = carousel('Open bets', op.length + ' waiting on a result', op.map(b => `<div class="pkc"><div class="spkh"><span class="mute">${esc(shortGame(b.game || ''))}</span><span class="pill stale">${b.event_start ? when(b.event_start) : 'Open'}</span></div>
    <h3>${esc(b.pick)} <span class="num">${E.fAm(b.price)}</span></h3><div class="kv"><div><b>${usd(b.stake)}</b><span>Stake</span></div><div><b>${usd(b.stake * (b.price - 1))}</b><span>To win</span></div></div><p class="meta">${esc(E.bookName(b.book))}</p></div>`));
}
function renderLessonCards() {
  const ls_ = L.LESSONS; $('#lcards').innerHTML = carousel('Learn in 60 seconds', 'Swipe through the basics', ls_.map(([t, b], i) => `<div class="pkc"><span class="pill">${i + 1} of ${ls_.length}</span><h3>${esc(t)}</h3><p style="margin:0;font-size:15px;line-height:1.5">${esc(b.split(/(?<=[.!?])\s/).slice(0, 2).join(' '))}</p><button class="btn g sm" type="button" data-lesson="${i}">Read the full lesson</button></div>`));
}

/* ---------- swipe deck: one pick at a time ---------- */
let DECK = null;
const deckGo = () => { DECK = { items: swipeItems(12), i: 0, saved: 0, skipped: 0, logged: 0 }; $('#deck').hidden = false; document.body.style.overflow = 'hidden'; renderDeck(); $('#deck').querySelector('.dk')?.focus(); };
const deckClose = () => { $('#deck').hidden = true; document.body.style.overflow = ''; DECK = null; renderAll(); };
function deckAct(a) {
  const it = DECK && DECK.items[DECK.i]; if (!it) return;
  const id = it.bet ? it.p.event_id : it.g.event.id;
  if (a === 'save') { const s = saved(); s.add(id); ls.set('fl-saved', [...s]); DECK.saved++; }
  else if (a === 'log' && it.bet) { logPick(it.p); DECK.logged++; }
  else DECK.skipped++;
  const c = $('#deck .dkc.top'); if (c) { c.style.transition = 'transform .22s,opacity .22s'; c.style.transform = `translateX(${a === 'skip' ? -140 : 140}%) rotate(${a === 'skip' ? -12 : 12}deg)`; c.style.opacity = 0; }
  setTimeout(() => { DECK.i++; renderDeck(); }, 190);
}
function deckCard(it, top) {
  const p = it.bet ? it.p : null, o = it.o, g = it.g;
  const label = p ? p.label : o.label, price = p ? p.price : o.best.d, book = p ? p.book : o.best.b, link = p ? p.link : o.best.link;
  const game = p ? shortGame(p.game) : shortGame(g.event.away + ' at ' + g.event.home), t = p ? p.commence_time : g.event.commence_time;
  const ev = p ? p.ev : o.ev, chance = p ? p.fair_p : o.p, conf = p ? p.conf : o.conf, stake = p ? p.stake : 0;
  return `<div class="dkc${top ? ' top' : ''}"${top ? '' : ' aria-hidden="true"'}><i class="dks s">SAVE</i><i class="dks k">SKIP</i>
    <div class="spkh"><span class="pill${p ? '' : ' stale'}">${p ? 'Beats the fair line' : 'Fair price, not a bet yet'}</span>${p ? `<span class="gp ${p.grade}">${p.grade}</span>` : ''}</div>
    <h2>${esc(label)}</h2><div class="dkp num">${E.fAm(price)}<small>at ${esc(E.bookName(book))}</small></div><p class="meta">${oldPill(p ? p.event_id : g.event.id)}${esc(game)} · ${isLive(t) ? 'Live now' : when(t)}</p>
    <div class="kv"><div><b class="${ev >= 0 ? 'pos' : ''}">${fP(ev)}</b><span>Edge</span></div><div><b>${pc(chance, 1)}</b><span>Win chance</span></div><div><b>${pc(conf)}</b><span>Confidence</span></div>${p ? `<div><b>${usd(stake)}</b><span>Suggested bet</span></div>` : ''}</div>
    ${p && injPill(p) ? `<p class="note" style="margin:0"><b>Injury news:</b> ${esc(injWatch(p.sport_key, ...String(p.game).split(' at ')).l.slice(0, 3).map(x => x.n + ' (' + x.s + ')').join(', '))}. Check the price before you bet.</p>` : ''}
    <p class="why">${p ? esc(whyText(p)) : 'The book is paying about what the bet is worth. Nothing to gain yet, but worth a look if the price moves.'}</p>
    ${top ? `<a class="btn ${p ? 'a' : 'g'}"${href(link)}>Open ${esc(E.bookName(book))} ${ext}</a>` : ''}</div>`;
}
function renderDeck() {
  const el = $('#deck'), n = DECK.items.length;
  if (DECK.i >= n) {
    el.innerHTML = `<div class="dk"><div class="dkt"><span></span><button class="x" type="button" data-deck="close" aria-label="Close">✕</button></div><div class="dkend"><h2>${n ? 'That’s all for now' : 'Nothing to swipe yet'}</h2><p class="note">${n ? `You saved ${DECK.saved}, logged ${DECK.logged} and skipped ${DECK.skipped}. New picks show up here when prices move.` : 'Come back after the next price update.'}</p>${DECK.saved ? '<button class="btn a" type="button" data-deck="saved">See saved games</button>' : ''}<button class="btn g" type="button" data-deck="close">Done</button></div></div>`; return;
  }
  const it = DECK.items[DECK.i], nx = DECK.items[DECK.i + 1];
  el.innerHTML = `<div class="dk" tabindex="-1"><div class="dkt"><span>${DECK.i + 1} of ${n}</span><button class="x" type="button" data-deck="close" aria-label="Close">✕</button></div><i class="dkb"><i style="width:${DECK.i / n * 100}%"></i></i>
    <div class="dkst">${nx ? deckCard(nx, false) : ''}${deckCard(it, true)}</div>
    <div class="dkbt"><button type="button" class="dkr" data-deck="skip" aria-label="Skip">✕<small>Skip</small></button>${it.bet ? '<button type="button" class="dkr" data-deck="log" aria-label="Log this bet">✎<small>Log</small></button>' : ''}<button type="button" class="dkr sv" data-deck="save" aria-label="Save game">★<small>Save</small></button></div>
    <p class="note" style="text-align:center;margin:6px 0 0">Swipe right to save, left to skip</p></div>`;
  const c = el.querySelector('.dkc.top'); let x0 = null, dx = 0;
  c.addEventListener('pointerdown', e => { if (e.target.closest('a,button')) return; x0 = e.clientX; c.setPointerCapture(e.pointerId); c.style.transition = 'none'; });
  c.addEventListener('pointermove', e => { if (x0 === null) return; dx = e.clientX - x0; c.style.transform = `translateX(${dx}px) rotate(${dx / 25}deg)`; c.classList.toggle('sv', dx > 40); c.classList.toggle('sk', dx < -40); });
  const end = () => { if (x0 === null) return; x0 = null; if (dx > 90) deckAct('save'); else if (dx < -90) deckAct('skip'); else { c.style.transition = 'transform .2s'; c.style.transform = ''; c.classList.remove('sv', 'sk'); } dx = 0; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
}
document.addEventListener('keydown', e => { if (!DECK || $('#deck').hidden) return; if (e.key === 'Escape') deckClose(); else if (e.key === 'ArrowRight') deckAct('save'); else if (e.key === 'ArrowLeft') deckAct('skip'); });

/* ---------- swipeable top picks ---------- */
function swipeItems(max = 6) {
  const cfg = ecfg(), out = PL.slice(0, max).map(p => ({ bet: true, p }));
  if (out.length < Math.min(5, max) && UI.type !== 'props') {
    const near = [];
    for (const g of ST.groups) {
      if (E.isProp(g.market) || !inSport(g) || Date.parse(g.event.commence_time) < Date.now()) continue;
      for (const o of E.analyze(g, cfg).outs) if (o.best && !o.win && o.ev > -0.02) near.push({ bet: false, o, g });
    }
    near.sort((a, b) => b.o.ev - a.o.ev);
    const seen = new Set(PL.map(p => p.event_id));
    for (const n of near) { if (out.length >= Math.min(5, max)) break; if (seen.has(n.g.event.id)) continue; seen.add(n.g.event.id); out.push(n); }
  }
  return out;
}
function renderSwipe() {
  const items = swipeItems(), el = $('#swipe');
  if (!items.length) { el.innerHTML = ''; return; }
  const card = it => {
    const p = it.bet ? it.p : null, o = it.o, g = it.g;
    const label = p ? p.label : o.label, price = p ? p.price : o.best.d, book = p ? p.book : o.best.b, link = p ? p.link : o.best.link;
    const game = p ? shortGame(p.game) : shortGame(g.event.away + ' at ' + g.event.home), t = p ? p.commence_time : g.event.commence_time;
    const ev = p ? p.ev : o.ev, chance = p ? p.fair_p : o.p;
    return `<div class="pkc${p ? '' : ' near'}"><div class="spkh"><span class="pill${p ? '' : ' stale'}">${p ? 'Beats the fair line' : 'Fair price'}</span>${p ? `<span class="gp ${p.grade}">${p.grade}</span>` : ''}</div>
      <h3>${esc(label)} <span class="num">${E.fAm(price)}</span></h3><p class="meta">${esc(game)} · ${when(t)}</p>
      <div class="kv"><div><b class="${ev >= 0 ? 'pos' : ''}">${fP(ev)}</b><span>Edge</span></div><div><b>${pc(chance, 1)}</b><span>Win chance</span></div></div>
      <a class="btn ${p ? 'a' : 'g'}"${href(link)}>${esc(E.bookName(book))} ${ext}</a></div>`;
  };
  el.innerHTML = carousel('Top picks', items.some(i => !i.bet) ? 'Swipe · fair-priced games fill in' : 'Swipe for more', items.map(card));
}
function renderPicks() {
  renderGlance();
  renderGuard();
  const brk = onBreak(), scan = UI.type === 'mid' || UI.type === 'low';
  for (const id of ['#swipe', '#top', '#arbs', '#pHead', '#plist']) $(id).hidden = scan || brk;
  if (scan || brk) $('#pMore').hidden = true;
  $('#scan').hidden = !scan || brk;
  if (!sportsInData().includes(UI.sport)) UI.sport = 'All';
  $('#pSport').innerHTML = sportOpts();
  const hasProps = ST.picks.some(p => E.isProp(p.market)) || ST.groups.some(g => E.isProp(g.market)), hasStale = ST.picks.some(p => p.stale);
  const types = [['all', 'All'], ['lines', 'Games'], hasProps && ['props', 'Props'], hasStale && ['stale', 'Stale'], ['mid', 'Middles'], ['low', 'Low hold']].filter(Boolean);
  if (!types.some(t => t[0] === UI.type)) UI.type = 'all';
  $('#pType').innerHTML = seg(types, UI.type, 'type');
  PL = ST.picks.filter(p => inSport(p) && (UI.type === 'all' || (UI.type === 'props' ? E.isProp(p.market) : UI.type === 'lines' ? !E.isProp(p.market) : p.stale)));
  PL = sortPicks(PL);
  if (brk) { $('#top').hidden = false; $('#top').innerHTML = `<div class="gcard stop"><b>You’re on a break.</b> Picks are hidden until ${new Date(brkUntil()).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Taking space is a good call.<br><button class="btn g sm" type="button" data-brk="end" style="margin-top:8px">End break early</button></div>`; $('#pSub').textContent = 'On a break'; return; }
  if (scan) { renderScan(); return; }
  $('#pSort').innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${k === UI.sort ? ' selected' : ''}>${v}</option>`).join('');
  const nA = PL.filter(p => p.grade === 'A').length;
  $('#pSub').textContent = PL.length ? `${PL.length} bet${PL.length === 1 ? '' : 's'} beat the fair line${nA ? `, ${nA} rated A` : ''}` : 'Nothing beats the fair line right now';
  renderSwipe();
  const T = PL[0];
  const CN = Math.min(PL.length, 10);
  const slide = (p, i) => `<div class="cs"><div class="tk"><div class="tkh"><span>${i === 0 ? 'Top pick' : 'Pick ' + (i + 1)}<em class="cn">${i + 1} of ${CN}</em></span><span>${starBtn(p.event_id)} <span class="gp ${p.grade}" aria-label="Grade ${p.grade}">${p.grade}</span></span></div>
    <h2>${teamOf(p)}${esc(p.label)} <span class="num">${E.fAm(p.price)}</span></h2>
    <p class="meta">${newPill(p)}${oldPill(p.event_id)}${injPill(p)}${p.stale ? '<span class="pill stale">Stale line</span> ' : ''}${esc(p.game)} · ${isLive(p.commence_time) ? 'Live now' : when(p.commence_time)}</p>
    <div class="tkn"><div><b class="a">${fP(p.ev)}</b><span>Edge (EV)</span></div><div><b>${pc(p.fair_p, 1)}</b><span>Real win chance</span></div><div><b class="cfd"><i class="ring" style="--p:${Math.round(p.conf * 100)}"></i>${pc(p.conf)}</b><span>Confidence</span></div><div><b>${usd(p.stake)}</b><span>Suggested bet</span></div></div>
    <div class="tka"><a class="btn a"${href(p.link)}>Bet ${usd(p.stake)} at ${esc(E.bookName(p.book))} ${ext}</a><button class="btn g" type="button" data-log="${i}">Log</button><button class="btn g" type="button" data-pgcarry="${esc(E.fairKey(p.event_id, p.market, p.outcome))}" aria-label="Add to parlay">+ Parlay</button></div>
    </div><details class="card evcard"><summary>Why this is a good bet</summary><p class="why2">${esc(whyText(p))}</p>${evBlock(p)}</details></div>`;
  $('#top').innerHTML = T ? `<div class="car${CN === 1 ? ' one' : ''}" id="car">${PL.slice(0, CN).map(slide).join('')}</div>${CN > 1 ? `<div class="dots" id="dots">${PL.slice(0, CN).map((_, k) => `<i${k === 0 ? ' class="on"' : ''}></i>`).join('')}</div>` : ''}`
    : `<div class="card pad empt" style="margin-top:14px;text-align:center"><i class="eic">✓</i><h3 style="font-size:18px">No bet clears the bar</h3><p class="note" style="margin:6px auto 0;max-width:46ch">Most lines are fair most of the time. ${DEMO && !ST.local ? '' : "You'll get an alert the moment one shows up."}</p></div>`;
  const car = $('#car');
  if (car && CN > 1) car.addEventListener('scroll', () => { cancelAnimationFrame(car._r); car._r = requestAnimationFrame(() => { const s = car.firstElementChild, k = Math.max(0, Math.min(CN - 1, Math.round(car.scrollLeft / (s.offsetWidth + 12)))); document.querySelectorAll('#dots i').forEach((d, x) => d.classList.toggle('on', x === k)); }); }, { passive: true });
  const arbs = ST.arbs.filter(inSport);
  $('#arbs').innerHTML = arbs.map(a => {
    const tot = Math.max(50, Math.round(ST.cfg.bankroll * 0.1));
    const ss = a.legs.map(l => Math.round(tot * 100 * l.share) / 100);
    const paid = ss.reduce((x, y) => x + y, 0), low = Math.min(...a.legs.map((l, i) => ss[i] * l.price));
    return `<div class="card arb"><h3>Sure profit <span class="pos">+${usd(low - paid, 2)}</span></h3><p class="note" style="margin:4px 0 0">${esc(a.label)}. Bet both sides below (${usd(paid, 2)} total) and get back at least ${usd(low, 2)} whoever wins. Place both quickly.</p>
    <ul>${a.legs.map((l, i) => `<li><span><b>${usd(ss[i], 2)}</b> on ${esc(l.label)} <span class="num mute">${E.fAm(l.price)}</span></span><a class="btn sm a"${href(l.link)}>${esc(E.bookName(l.book))} ${ext}</a></li>`).join('')}</ul></div>`;
  }).join('');
  $('#pHead').textContent = PL.length > 1 ? 'More winners' : '';
  $('#plist').hidden = PL.length < 2;
  const rest = PL.slice(1), cap = UI.all ? 80 : 4;
  $('#pMore').hidden = rest.length <= 4 || !!(scan || brk);
  $('#pMore').textContent = UI.all ? 'Show fewer' : `Show ${rest.length - 4} more`;
  $('#plist').innerHTML = rest.slice(0, cap).map((p, j) => {
    const i = j + 1, open = UI.open.has(p.id);
    return `<div class="row"><div class="rm"><span class="gp ${p.grade}" aria-label="Grade ${p.grade}">${p.grade}</span>
      <button class="rx" type="button" data-open="${esc(p.id)}" aria-expanded="${open}"><b>${teamOf(p)}${esc(p.label)}</b><small>${newPill(p)}${oldPill(p.event_id)}${injPill(p)}${p.stale ? '<span class="pill stale">Stale</span> ' : ''}${isLive(p.commence_time) ? '<span class="pill live">Live</span> ' : ''}<span class="ev">${fP(p.ev)}</span> · ${esc(shortGame(p.game))} · ${isLive(p.commence_time) ? 'now' : when(p.commence_time)}</small></button>
      <a class="pb"${href(p.link)} aria-label="Bet at ${esc(E.bookName(p.book))}"><b>${E.fAm(p.price)}</b><small>${esc(E.bookAbbr(p.book))}</small></a></div>
      ${open ? `<div class="rd"><div class="kv"><div><b class="pos">${fP(p.ev)}</b><span>Edge</span></div><div><b>${pc(p.fair_p, 1)}</b><span>Win chance</span></div><div><b>${pc(p.conf)}</b><span>Confidence</span></div><div><b>${usd(p.stake)}</b><span>Suggested bet</span></div></div>
      ${evBlock(p)}<div class="spark" data-i="${i}"><svg></svg></div>
      <div class="tka" style="display:flex;gap:8px"><a class="btn a" style="flex:1"${href(p.link)}>Bet at ${esc(E.bookName(p.book))} ${ext}</a><button class="btn g" type="button" data-log="${i}">Log</button>${gameLink(p.event_id)}</div></div>` : ''}</div>`;
  }).join('');
  for (const s of document.querySelectorAll('#plist .spark')) drawMovement(s);
  renderAllBets();
  const k = ST.cfg.kelly;
  $('#pNote').textContent = `Grades: A = 3%+ edge with 80%+ confidence, B = 1.5%+ with 65%+, C = clears your minimums. Suggested bets use ${k === 1 ? 'full' : k === 0.5 ? 'half' : k === 0.25 ? 'quarter' : 'eighth'} Kelly on a ${usd(ST.cfg.bankroll)} bankroll.`;
}
async function drawMovement(box) {
  const p = PL[+box.dataset.i]; if (!p) return;
  const svg = box.querySelector('svg');
  let fair = [], book = [];
  if (DEMO) {
    const h = ST.hist.get(p.id);
    fair = h ? h.map(r => ({ t: Date.parse(r.at), v: r.fair })) : [{ t: Date.now() - 60 * 60e3, v: p.fair_all }];
    book = p.changed ? [{ t: Date.parse(p.changed), v: 1 / p.price }] : [];
  } else {
    svg.innerHTML = '<text x="12" y="22">Loading…</text>';
    try {
      const since = new Date(Date.now() - 12 * 36e5).toISOString();
      const [fh, ph] = await Promise.all([
        q(sb.from('fair_history').select('fair,at').eq('fkey', p.id).gt('at', since).order('at')),
        q(sb.from('price_history').select('price,at').eq('event_id', p.event_id).eq('market', p.market).eq('outcome', p.outcome).eq('book', p.book).gt('at', since).order('at')),
      ]);
      fair = fh.map(r => ({ t: Date.parse(r.at), v: +r.fair }));
      book = ph.map(r => ({ t: Date.parse(r.at), v: 1 / r.price }));
    } catch (e) { svg.innerHTML = '<text x="12" y="22">Could not load history</text>'; return; }
  }
  const now = Date.now();
  if (!fair.length) fair.push({ t: now - 60 * 60e3, v: p.fair_all });
  fair.push({ t: now, v: p.fair_all });
  if (!book.length) book.push({ t: fair[0].t, v: 1 / p.price });
  book.push({ t: now, v: 1 / p.price });
  const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const all = [...fair, ...book], t0 = Math.min(...all.map(r => r.t));
  let lo = Math.min(...all.map(r => r.v)), hi = Math.max(...all.map(r => r.v)); const pad = Math.max(0.008, (hi - lo) * 0.3); lo -= pad; hi += pad;
  const ml = 12, mr = 92, mt = 12, mb = 22;
  const x = t => ml + (W - ml - mr) * (t - t0) / Math.max(1, now - t0), y = v => mt + (H - mt - mb) * (hi - v) / (hi - lo);
  const step = rs => rs.map((r, i) => (i ? `H${x(r.t).toFixed(1)}V${y(r.v).toFixed(1)}` : `M${x(r.t).toFixed(1)},${y(r.v).toFixed(1)}`)).join('');
  const fl = fair[fair.length - 1], bl = book[book.length - 1];
  let yf = y(fl.v), yb = y(bl.v); if (Math.abs(yf - yb) < 16) { const m = (yf + yb) / 2, d = yf < yb ? -1 : 1; yf = m + d * 8; yb = m - d * 8; }
  svg.innerHTML = `<text x="${ml}" y="${H - 6}">${esc(new Date(t0).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))}</text><text x="${W - mr}" y="${H - 6}" text-anchor="end">now</text>
  <path d="${step(book)}" fill="none" stroke="var(--mute)" stroke-width="1.6" stroke-dasharray="5 4"/><path d="${step(fair)}" fill="none" stroke="var(--acc)" stroke-width="2.6"/>
  <text x="${W - mr + 8}" y="${yf + 4}" style="fill:var(--acci);font-weight:700">Fair ${pc(fl.v, 1)}</text><text x="${W - mr + 8}" y="${yb + 4}">${esc(E.bookAbbr(p.book))} ${pc(bl.v, 1)}</text>`;
}

/* ---------- odds ---------- */
const MK = [['h2h', 'Moneyline'], ['spreads', 'Spread'], ['totals', 'Total'], ['props', 'Props'], ['books', 'Books']];
const sortBooks = books => books.slice().sort((x, y) => (ST.cfg.my_books.includes(y) - ST.cfg.my_books.includes(x)) || (SHARP_BOOKS.indexOf(x) - SHARP_BOOKS.indexOf(y)) || E.bookName(x).localeCompare(E.bookName(y)));
function bookTable(a) {
  const books = sortBooks(a.books), mine = ST.cfg.my_books;
  return `<div class="scroll"><table class="tb"><thead><tr><th>Pick</th>${books.map(b => `<th title="${esc(E.bookName(b))}" class="${mine.includes(b) ? '' : 'off'}">${esc(E.bookAbbr(b))}</th>`).join('')}</tr></thead><tbody>${a.outs.map(o => `<tr><th scope="row">${esc(o.label)}</th>${books.map(b => `<td class="num${o.best && b === o.best.b ? ' hi' : ''}${mine.includes(b) ? '' : ' off'}">${E.fAm(a.g.L[b][o.i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const priceBtn = o => (o.best ? `<a class="pb${o.win ? '' : ' n'}"${href(o.best.link)}><b>${E.fAm(o.best.d)}</b><small>${esc(E.bookAbbr(o.best.b))}</small></a>` : '<span class="pb n"><b>—</b></span>');
const evCell = o => `<span class="evc ${o.best ? (o.win ? 'pos' : o.ev < 0 ? 'neg' : '') : ''}">${o.best ? fP(o.ev) : ''}</span>`;
function renderBoard() {
  $('#bSport').innerHTML = sportOpts();
  const hasP = ST.groups.some(g => E.isProp(g.market));
  if (!hasP && UI.mkt === 'props') UI.mkt = 'h2h';
  $('#bMkt').innerHTML = seg(MK.filter(m => m[0] !== 'props' || hasP), UI.mkt, 'mkt');
  const props = UI.mkt === 'props', bk = UI.mkt === 'books';
  $('#boardWrap').hidden = props || bk; $('#propsWrap').hidden = !props; $('#booksWrap').hidden = !bk;
  if (bk) return renderBooks();
  if (props) return renderProps();
  const cfg = ecfg();
  const qs = ($('#bSearch').value || '').trim().toLowerCase();
  const gs = ST.groups.filter(g => g.market === UI.mkt && inSport(g) && (!qs || (g.event.home + ' ' + g.event.away).toLowerCase().includes(qs))).sort((a, b) => Date.parse(a.event.commence_time) - Date.parse(b.event.commence_time));
  $('#soon').innerHTML = ''; renderSoon();
  let n = 0;
  const gAll = UI.allG || qs, gShown = gAll ? gs : gs.slice(0, 8);
  $('#games').innerHTML = gShown.map(g => {
    const a = E.analyze(g, cfg), ev = g.event;
    const outs = a.outs.map(o => { if (o.win) n++; return `<div class="out"><div class="o1"><b>${esc(o.label)}</b><span>${pc(o.fair, 1)} real chance · fair ${E.fAm(1 / o.fair)}</span><i class="pbar"><i style="width:${pc(o.fair, 1)}"></i></i></div>${priceBtn(o)}${evCell(o)}</div>`; }).join('');
    const hold = a.sum === null ? '' : ` · best-price margin ${a.sum < 1 ? '<b class="pos">' + fP(a.sum - 1, 2) + '</b>' : pc(a.sum - 1, 1)}`;
    return `<article class="card game"><header class="gh"><div><h3 class="mu">${starBtn(ev.id)}<span class="tm">${tbadge(ev.away)}${esc(ev.away)}</span><span class="at">@</span><span class="tm">${tbadge(ev.home)}${esc(ev.home)}</span></h3><p>${oldPill(ev.id)}${sIco(ev.sport_title)}${esc(ev.sport_title)} · ${when(ev.commence_time)}</p></div>${isLive(ev.commence_time) ? '<span class="pill live">Live</span>' : ''}</header>${a.outs.length === 2 && UI.mkt === 'h2h' ? `<div class="split" role="img" aria-label="Win chance"><i style="width:${(a.outs[0].fair * 100).toFixed(1)}%"></i></div><div class="splitl"><span>${esc(a.outs[0].label)} <b>${pc(a.outs[0].fair, 0)}</b></span><span><b>${pc(a.outs[1].fair, 0)}</b> ${esc(a.outs[1].label)}</span></div>` : ''}${outs}<details class="all"><summary>Compare all ${a.books.length} books${hold}</summary>${bookTable(a)}</details><div style="padding:0 16px 14px">${gameLink(ev.id)}</div></article>`;
  }).join('') + (gs.length > 8 && !qs ? `<button class="btn g more" type="button" data-gmore="1">${UI.allG ? 'Show fewer games' : 'Show ' + (gs.length - 8) + ' more games'}</button>` : '') || '<p class="empty">No games match. Try clearing the search or switching sport.</p>';
  n = gs.reduce((s, g) => s + E.analyze(g, cfg).outs.filter(o => o.win).length, 0);
  $('#bSub').textContent = `${gs.length} game${gs.length === 1 ? '' : 's'} · ${n} price${n === 1 ? '' : 's'} worth betting, highlighted green`;
  $('#bNote').textContent = 'Tap a price to open that sportsbook.';
}
function renderProps() {
  const pg = ST.groups.filter(g => E.isProp(g.market) && inSport(g));
  const games = [...new Map(pg.map(g => [g.event.id, g.event])).values()].sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time));
  if (!games.find(g => g.id === UI.propGame)) UI.propGame = games[0] ? games[0].id : '';
  $('#prGame').innerHTML = games.map(g => `<option value="${esc(g.id)}"${g.id === UI.propGame ? ' selected' : ''}>${esc(E.short(g.away))} @ ${esc(E.short(g.home))} · ${when(g.commence_time)}</option>`).join('') || '<option value="">No games with props yet</option>';
  const mine = pg.filter(g => g.event.id === UI.propGame);
  const mks = [...new Set(mine.map(g => g.market))];
  if (UI.propMkt !== 'all' && !mks.includes(UI.propMkt)) UI.propMkt = 'all';
  $('#prMkt').innerHTML = seg([['all', 'All'], ...mks.map(m => [m, E.MARKET_LABEL[m] || m])], UI.propMkt, 'pmkt');
  const cfg = ecfg();
  const rows = mine.filter(g => UI.propMkt === 'all' || g.market === UI.propMkt).map(g => ({ g, a: E.analyze(g, cfg) })).map(r => ({ ...r, top: Math.max(...r.a.outs.map(o => (o.best ? o.ev : -1))) })).sort((x, y) => y.top - x.top);
  let n = 0;
  $('#prList').innerHTML = rows.map(({ g, a }) => {
    const [ov, un] = a.outs; if (ov.win) n++; if (un.win) n++;
    const cell = (o, t) => `<div class="pc"><span class="mute" style="font-size:11px;font-weight:600">${t}</span>${priceBtn(o)}${evCell(o)}</div>`;
    return `<div class="prow"><div class="o1"><b>${esc(g.desc)}</b><span>${esc(E.MARKET_LABEL[g.market] || g.market)} ${g.pt} · over ${pc(ov.fair)} real · ${a.books.length} books</span></div>${cell(ov, 'OVER')}${cell(un, 'UNDER')}</div>`;
  }).join('') || '<p class="empty">No props yet. They appear for games starting within a few hours.</p>';
  $('#bSub').textContent = rows.length ? `${rows.length} player lines · ${n} side${n === 1 ? '' : 's'} worth betting` : '';
  $('#bNote').textContent = rows.length ? 'Props are priced less carefully, so they need a bigger edge for the same confidence.' : '';
}

/* ---------- bets ---------- */
function stats(list) {
  let n = 0, st = 0, act = 0, exp = 0, v = 0; const pts = [{ n: 0, a: 0, e: 0, s: 0 }];
  for (const b of list) {
    if (b.status === 'open') continue;
    n++; st += b.kind === 'free_bet' ? 0 : b.stake; act += E.betPL(b);
    if (b.status !== 'push') { exp += E.betEV(b); v += E.betVar(b); }
    pts.push({ n, a: act, e: exp, s: Math.sqrt(v) });
  }
  return { n, st, act, exp, sd: Math.sqrt(v), pts };
}
let CUR = stats([]);
function renderBets() {
  const mine = ST.bets.slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const settled = mine.filter(b => b.status !== 'open');
  const useSample = !settled.length && ST.sampleBets;
  const src = useSample ? ST.sampleBets : mine;
  CUR = stats(src); const c = CUR;
  const z = c.sd ? (c.act - c.exp) / c.sd : 0;
  const clvs = src.filter(b => b.clv != null && Number.isFinite(b.clv)).map(b => b.clv);
  const cm = clvs.length ? clvs.reduce((a, b) => a + b, 0) / clvs.length : null;
  const beat = clvs.length ? clvs.filter(x => x > 0).length / clvs.length : null;
  $('#tHead').textContent = useSample ? 'Your bets' : 'Your bets';
  $('#tSub').textContent = useSample ? 'Showing a sample until your first bet settles' : `${c.n} settled · ${mine.length - settled.length} open`;
  $('#kpis').innerHTML = [[usd(c.act), 'Profit', c.act >= 0 ? 'pos' : 'neg'], [usd(c.exp), 'Expected', ''], [c.st ? fP(c.act / c.st) : '—', 'ROI', ''], [cm === null ? '—' : fP(cm, 2), 'Avg CLV', cm > 0 ? 'pos' : ''], [beat === null ? '—' : pc(beat), 'Beat the close', ''], [(z >= 0 ? '+' : '−') + Math.abs(z).toFixed(1) + 'σ', 'Luck', '']].map(([b, s, cl]) => `<div><b class="${cl}">${b}</b><span>${s}</span></div>`).join('');
  if (c.n && c.exp > 0) {
    const mu = c.exp / c.n, s1 = c.sd / Math.sqrt(c.n), need = Math.ceil((2 * s1 / mu) ** 2);
    const luck = Math.abs(z) < 1 ? 'normal luck' : Math.abs(z) < 2 ? (z > 0 ? 'a hot streak' : 'a cold streak') : (z > 0 ? 'an unusually hot streak' : 'an unusually cold streak');
    $('#insight').textContent = `Your edge is about ${usd(mu, 2)} a bet, but a single bet swings about ${usd(s1)}. It takes roughly ${need.toLocaleString()} bets for the edge to outweigh luck; ${useSample ? 'this sample is' : "you're"} ${c.n} in, running ${luck}.`;
  } else $('#insight').textContent = c.n ? 'These bets carry no measured edge. Log bets from Picks so each one keeps its real win chance.' : 'Log a pick and it shows up here once the game ends.';
  if (clvs.length >= 5) {
    const sd = Math.sqrt(clvs.reduce((a, x) => a + (x - cm) ** 2, 0) / (clvs.length - 1)), t = cm / (sd / Math.sqrt(clvs.length)), pr = E.PHI(t);
    $('#clvInsight').textContent = `Closing line value is the faster test: across ${clvs.length} bets you average ${fP(cm, 2)}, so the chance your edge is real is ${pr > 0.99 ? 'over 99%' : 'about ' + pc(pr)}.`;
  } else $('#clvInsight').textContent = 'Closing line value fills in when each game starts. It compares your price with the final fair line.';
  $('#trNote').textContent = DEMO ? '' : ST.linked.length ? `Bets from ${ST.linked.length} linked sportsbook account${ST.linked.length === 1 ? '' : 's'} sync automatically.` : 'Link your sportsbooks in Settings and your bets will sync in automatically.';
  const order = [...mine.filter(b => b.status === 'open'), ...mine.filter(b => b.status !== 'open').reverse()];
  $('#blist').innerHTML = order.length ? order.map(b => {
    const pl = E.betPL(b), ev = b.kind === 'free_bet' ? E.betEV(b) / b.stake : b.fair_p * b.price - 1;
    const clv = b.clv != null && Number.isFinite(b.clv) ? ` · CLV <span class="${b.clv > 0 ? 'pos' : 'neg'}">${fP(b.clv, 1)}</span>` : '';
    const tag = b.source === 'sportsbook' ? '<span class="pill prop">Synced</span> ' : b.kind === 'free_bet' ? '<span class="pill prop">Free bet</span> ' : b.kind === 'boost' ? '<span class="pill prop">Boost</span> ' : '';
    return `<div class="bet"><div><b>${esc(b.pick)}</b> <span class="num mute">${E.fAm(b.price)}</span><small>${tag}${esc(E.bookName(b.book))}${b.game ? ' · ' + esc(shortGame(b.game)) : ''} · ${usd(b.stake, b.stake % 1 ? 2 : 0)}${Math.abs(ev) > 0.0005 ? ' · EV ' + fP(ev) : ''}${clv}</small></div>
    <div class="acts">${b.status === 'open' ? (b.source === 'sportsbook' ? '<span class="st mute">Open</span>' : `<button class="w" type="button" data-st="won" data-id="${esc(b.id)}">Won</button><button class="l" type="button" data-st="lost" data-id="${esc(b.id)}">Lost</button><button type="button" data-st="push" data-id="${esc(b.id)}">Push</button>`) : `<span class="st ${pl > 0 ? 'pos' : pl < 0 ? 'neg' : 'mute'}">${b.status === 'push' && !pl ? 'Push' : (pl > 0 ? '+' : '') + usd(pl, 2)}</span>`}${b.source === 'sportsbook' ? '' : `<button type="button" data-del="${esc(b.id)}" aria-label="Delete bet">✕</button>`}</div></div>`;
  }).join('') : '<p class="empty">No bets yet. Tap Log on any pick.</p>';
  drawChart();
  renderBreakdown(mine);
}
const nice = r => { const e = 10 ** Math.floor(Math.log10(r || 1)); const f = r / e; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e; };
function drawChart() {
  const s = $('#chart'); const W = s.clientWidth, H = s.clientHeight; if (!W || !H) return; const P = CUR.pts;
  if (P.length < 2) { s.innerHTML = ''; return; }
  const wide = W >= 520, ml = 50, mr = wide ? 90 : 8, mt = 10, mb = 24, N = P[P.length - 1].n;
  let lo = 0, hi = 0; for (const p of P) { lo = Math.min(lo, p.a, p.e - 2 * p.s); hi = Math.max(hi, p.a, p.e + 2 * p.s); } const pad = (hi - lo) * 0.05 || 10; lo -= pad; hi += pad;
  const x = n => ml + (W - ml - mr) * n / N, y = v => mt + (H - mt - mb) * (hi - v) / (hi - lo);
  const band = k => P.map(p => x(p.n).toFixed(1) + ',' + y(p.e + k * p.s).toFixed(1)).concat(P.slice().reverse().map(p => x(p.n).toFixed(1) + ',' + y(p.e - k * p.s).toFixed(1))).join(' ');
  const line = f => P.map((p, i) => (i ? 'L' : 'M') + x(p.n).toFixed(1) + ',' + y(f(p)).toFixed(1)).join('');
  let g = ''; const st = nice((hi - lo) / 4);
  for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) g += `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${ml - 8}" y="${y(v) + 4}" text-anchor="end">${usd(v)}</text>`;
  const sx = nice(N / (wide ? 6 : 3)); for (let n = sx; n <= N; n += sx) g += `<text x="${x(n)}" y="${H - 4}" text-anchor="middle">${n}</text>`;
  const L = P[P.length - 1]; let ya = y(L.a), ye = y(L.e); if (Math.abs(ya - ye) < 18) { const m = (ya + ye) / 2, d = ya < ye ? -1 : 1; ya = m + d * 9; ye = m - d * 9; }
  s.innerHTML = `<polygon points="${band(2)}" fill="var(--bg2)"/><polygon points="${band(1)}" fill="color-mix(in srgb,var(--acc) 16%,transparent)"/>${g}<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" stroke="var(--mute)" stroke-opacity=".5"/><path d="${line(p => p.e)}" fill="none" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="6 4"/><path d="${line(p => p.a)}" fill="none" stroke="var(--acc)" stroke-width="2.6" stroke-linejoin="round"/>` + (wide ? `<text x="${W - mr + 8}" y="${ya + 4}" style="fill:var(--acci);font-weight:700">${usd(L.a)}</text><text x="${W - mr + 8}" y="${ye + 4}" style="fill:var(--ink)">${usd(L.e)} exp.</text>` : '');
}

/* ---------- tools ---------- */
function renderTools() {
  for (const t of ['ck', 'fb', 'sz', 'bo', 'cv']) { $('#tool-' + t).hidden = UI.tool !== t; }
  for (const b of document.querySelectorAll('#toolSeg button')) b.setAttribute('aria-pressed', b.dataset.tool === UI.tool);
  const books = ST.cfg.my_books;
  if (!books.includes(UI.fbBook)) UI.fbBook = books[0] || '';
  $('#fbBook').innerHTML = books.map(b => `<option value="${esc(b)}"${b === UI.fbBook ? ' selected' : ''}>${esc(E.bookName(b))}</option>`).join('');
  const F = UI.fbAmt;
  const list = F > 0 && UI.fbBook ? E.freeBetConversions(ST.groups.filter(g => Date.parse(g.event.commence_time) > Date.now()), ecfg(), UI.fbBook).filter(r => r.hedge.b !== UI.fbBook).slice(0, 5) : [];
  UI.fbList = list;
  $('#fbList').innerHTML = list.map((r, i) => {
    const h = F * (r.dA - 1) / r.hedge.d, prof = F * r.conv;
    return `<div class="fb"><div class="line"><span><b class="pos" style="font-size:18px">${usd(prof, 2)}</b> <span class="mute">locked in (${pc(r.conv)})</span></span><span class="mute" style="font-size:13px">${esc(E.short(r.g.event.away))} @ ${esc(E.short(r.g.event.home))} · ${when(r.g.event.commence_time)}</span></div>
    <div class="line"><span>Free bet ${usd(F)} on <b>${esc(r.label)}</b> ${E.fAm(r.dA)}</span><a class="btn sm a"${href(r.link)}>${esc(E.bookName(UI.fbBook))} ${ext}</a></div>
    <div class="line"><span>Cash ${usd(h, 2)} on <b>${esc(r.hedgeLabel)}</b> ${E.fAm(r.hedge.d)}</span><a class="btn sm g"${href(r.hedge.link)}>${esc(E.bookName(r.hedge.b))} ${ext}</a></div>
    <div><button class="btn sm g" type="button" data-fb="${i}">Log both bets</button></div></div>`;
  }).join('') || '<p class="empty">No two-sided markets at this book right now.</p>';
  renderSizer(); renderBoost(); renderConvert();
}
function renderSizer() {
  const P = E.parseAm($('#zP').value), A = E.parseAm($('#zA').value), B = E.parseAm($('#zB').value);
  if (P === null || A === null || B === null) { $('#zRes').innerHTML = '<p class="note">Enter American odds like +110 or −120 in all three boxes.</p>'; return; }
  const dv = E.devig([E.toDec(A), E.toDec(B)], ST.cfg.devig), p = dv.p[0], d = E.toDec(P), ev = p * d - 1, fk = E.kelly(p, d);
  const f = Math.min(fk * ST.cfg.kelly, ST.cfg.cap), stake = f * ST.cfg.bankroll;
  $('#zRes').innerHTML = `<div><span class="mute" style="font-size:13px">Edge</span><div class="big ${ev > 0 ? 'pos' : 'neg'}">${fP(ev)}</div><p style="margin:6px 0 0">${ev > 0 ? `Bet <b>${usd(stake)}</b> (${(f * 100).toFixed(2)}% of your bankroll).` : 'Skip it. This price pays less than the bet is worth.'}</p></div>
  <div class="rows"><div><b>${E.fAm(1 / p)}</b><span>Fair odds</span></div><div><b>${usd(ev * 100, 2)}</b><span>Profit per $100</span></div><div><b>${(fk * 100).toFixed(2)}%</b><span>Full Kelly</span></div><div><b>${(dv.hold * 100).toFixed(2)}%</b><span>Sharp book margin</span></div></div>
  <div class="meter"><div><span>Your price implies</span><span class="num">${pc(1 / d, 1)}</span></div><i><b style="width:${pc(Math.min(1, 1 / d), 1)}"></b></i></div>
  <div class="meter f"><div><span>Real win chance</span><span class="num">${pc(p, 1)}</span></div><i><b style="width:${pc(p, 1)}"></b></i></div>`;
}
function renderBoost() {
  const O = E.parseAm($('#bO').value), b = parseFloat($('#bPct').value) / 100, A = E.parseAm($('#bA').value), B = E.parseAm($('#bB').value), mx = parseFloat($('#bMax').value) || 0;
  if (O === null || !(b >= 0) || A === null || B === null) { $('#bRes').innerHTML = '<p class="note">Fill in the odds, the boost and the sharp line.</p>'; return; }
  const p = E.devig([E.toDec(A), E.toDec(B)], ST.cfg.devig).p[0], d = E.boosted(E.toDec(O), b), ev = p * d - 1;
  const k = Math.min(E.kelly(p, d) * ST.cfg.kelly, ST.cfg.cap) * ST.cfg.bankroll, stake = mx > 0 ? Math.min(mx, k) : k;
  $('#bRes').innerHTML = `<div><span class="mute" style="font-size:13px">Boosted to ${E.fAm(d)}</span><div class="big ${ev > 0 ? 'pos' : 'neg'}">${fP(ev)}</div><p style="margin:6px 0 0">${ev > 0 ? `Take it: bet <b>${usd(stake)}</b>${mx > 0 && k > mx ? ' (the boost max)' : ''}, expected profit ${usd(stake * ev, 2)}.` : `Skip it. Even boosted, it pays less than its ${pc(p, 1)} real chance is worth.`}</p></div>`;
}

/* ---------- settings ---------- */
const apiUrl = (k, sport) => `https://api.the-odds-api.com/v4/sports/${sport}/odds/?apiKey=${encodeURIComponent(k)}&bookmakers=${[...E.DEFAULT_BOOKS.slice(0, 8), 'pinnacle', 'novig'].join(',')}&markets=h2h,spreads,totals&oddsFormat=decimal&includeLinks=true`;
function estCredits(c) {
  const books = new Set([...c.books, ...c.sharp_books]).size, reg = Math.max(1, Math.ceil(books / 10));
  const lines = (6 * 60 / c.poll_minutes_near + 18 * 60 / c.poll_minutes_far) * c.sports.length * 3 * reg * 30;
  const propMk = c.sports.reduce((a, s) => a + ((E.PROP_MARKETS[s] || []).length), 0) / Math.max(1, c.sports.length);
  const props = c.props_on ? 10 * (c.props_window_hours * 60 / c.props_minutes) * propMk * 30 : 0;
  return { lines: Math.round(lines), props: Math.round(props), total: Math.round(lines + props + 400) };
}
function renderSetup() {
  const c = ST.cfg, A = ST.app;
  let html = '';
  if (DEMO) {
    html += `<h2 class="sec" style="margin-top:8px">${ST.local ? 'Pasted odds' : 'Demo mode'}</h2><div class="card pad flds">
      <p style="margin:0">${ST.local ? `Using odds you pasted ${esc(ago(ST.pull.at))}. Paste again to refresh.` : "You're seeing sample odds. Paste live odds below, or connect the backend so they refresh on their own."}</p>
      <div class="pair"><label class="f">Odds API key<input id="lkKey" autocomplete="off" value="${esc(ls.get('fl-local-key', ''))}" placeholder="Paste your key"></label><label class="f">Sport<select id="lkSport">${[['upcoming', 'All sports'], ...SPORTS].map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select></label></div>
      <div class="url" id="lkUrl"></div>
      <a class="btn a" id="lkOpen" target="_blank" rel="noopener" href="https://the-odds-api.com/">Get a free key</a>
      <label class="f">Paste the page here<textarea id="lkPaste" placeholder="It loads as soon as you paste"></textarea></label>
      ${ST.local ? '<button class="btn g" type="button" id="lkClear">Back to sample odds</button>' : ''}</div>`;
  } else {
    const p = ST.pull;
    html += `<h2 class="sec" style="margin-top:8px">Fair Line Live</h2>${liveCard()}
    <h2 class="sec">Account</h2><div class="card grp"><div class="li"><span>${esc(ST.user.email)}<small>${ST.isAdmin ? 'Admin' : 'Free account'}</small></span><button class="btn sm g" type="button" id="signOut">Sign out</button></div>
      <div class="li"><span>Download my data<small>Everything we store about you, as a file</small></span><button class="btn sm g" type="button" id="exportMe">Download</button></div>
      ${ST.isAdmin ? '' : `<details class="li" style="display:block"><summary style="cursor:pointer;color:var(--red);font-weight:600">Delete my account</summary><p class="note" style="margin:8px 0">This permanently deletes your account, bets and settings. It cannot be undone. Type DELETE to confirm.</p><div style="display:flex;gap:8px"><input id="delConfirm" autocomplete="off" placeholder="DELETE" style="flex:1"><button class="btn sm g" type="button" id="delMe" style="color:var(--red)">Delete</button></div></details>`}</div>
    <h2 class="sec">Linked sportsbooks</h2><div class="card grp">${ST.linked.map(a => `<div class="li"><span>${esc(a.book_name || E.bookName(a.book))}<small>${a.verified === false ? 'Needs you to sign in again' : 'Syncing'}${a.synced_at ? ' · ' + esc(ago(a.synced_at)) : ''}${a.balance != null ? ' · balance ' + usd(+a.balance, 2) : ''}</small></span><span class="pill ${a.verified === false ? 'stale' : 'prop'}">${a.verified === false ? 'Fix' : 'Linked'}</span></div>`).join('')}
      <div class="li"><span>${ST.ssEnabled ? 'Link a sportsbook<small>Sign in on the secure SharpSports page. Fair Line never sees your password.</small>' : `Linking is coming soon<small>${ST.isAdmin ? 'Add your SharpSports keys to switch this on.' : 'The app owner is switching this on.'}</small>`}</span><span style="display:flex;gap:6px">${ST.ssEnabled ? `${ST.linked.length ? '<button class="btn sm g" type="button" id="ssSync">Sync</button>' : ''}<button class="btn sm a" type="button" id="ssLink">Link</button>` : ''}</span></div></div>
    <h2 class="sec">Alerts</h2><div class="card grp"><div class="li" id="pushRow"></div><div id="alertList"></div>
      <label class="li"><span>ntfy topic<small>Install the free ntfy app and subscribe to a name only you know</small></span><input id="sTopic" data-k="ntfy_topic" data-s="1" autocomplete="off" placeholder="fairline-you-7k2p" value="${esc(c.ntfy_topic || '')}"></label>
      <label class="li"><span>Alert me for</span><select data-k="alert_grade">${[['A', 'Grade A'], ['B', 'Grade A and B'], ['C', 'Every pick'], ['off', 'Nothing']].map(([k, t]) => `<option value="${k}"${c.alert_grade === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="li"><span>Sure-profit bets</span><input type="checkbox" class="sw2" data-k="alert_arbs" data-b="1"${c.alert_arbs ? ' checked' : ''}></label>
      <label class="li"><span>Stale lines<small>Grade B or better</small></span><input type="checkbox" class="sw2" data-k="alert_stale" data-b="1"${c.alert_stale ? ' checked' : ''}></label>
      <div class="li"><span>Test it</span><button class="btn sm g" type="button" id="testAlert">Send test alert</button></div></div>`;
    if (ST.isAdmin) html += `<h2 class="sec">Data (admin)</h2><div class="card"><div class="stats"><div><b>${p ? esc(ago(p.at)) : '—'}</b><span>Last pull</span></div><div><b>${p && p.credits_remaining != null ? Number(p.credits_remaining).toLocaleString() : '—'}</b><span>Credits left</span></div><div><b>${p ? p.events : '—'}</b><span>Games</span></div><div><b>${p ? p.picks : '—'}</b><span>Market picks</span></div></div>${adminHealth(A)}${p && p.note ? `<p class="note" style="margin:0 16px 12px">Note: ${esc(p.note)}</p>` : ''}<div class="btns"><button class="btn sm a" type="button" id="pullNow">Pull now</button><button class="btn sm g" type="button" id="pauseBtn">${A.paused ? 'Resume refresh' : 'Pause refresh'}</button></div></div>`;
  }
  $('#statusCard').innerHTML = html;
  { const so = $('#soBtn'); if (so) so.hidden = !(ST.user && !DEMO); }
  renderPushRow(); renderAlerts(); pushStatus();
  if (DEMO) renderLocalUrl();
  const lim = b => ST.limits[b] || { status: 'open', max_stake: null };
  const bookList = DEMO ? E.DEFAULT_BOOKS : A.books;
  $('#sBooks').innerHTML = bookList.map(b => `<div class="bk"><input type="checkbox" class="sw2" data-mybook="${b}" aria-label="I bet at ${esc(E.bookName(b))}"${c.my_books.includes(b) ? ' checked' : ''}><span>${esc(E.bookName(b))}</span>
    <select data-limst="${b}" aria-label="${esc(E.bookName(b))} account status">${['open', 'limited', 'closed'].map(s => `<option value="${s}"${lim(b).status === s ? ' selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select>
    <input data-limmax="${b}" inputmode="decimal" placeholder="Max $" aria-label="${esc(E.bookName(b))} max bet" value="${lim(b).max_stake ?? ''}"></div>`).join('');
  for (const el of document.querySelectorAll('#v-setup [data-k]')) {
    if (el.closest('#statusCard')) continue;
    const k = el.dataset.k, v = k in c ? c[k] : A[k];
    if (el.dataset.b) el.checked = !!v; else if (el.dataset.pct) el.value = +(v * 100).toFixed(2); else el.value = String(v ?? '');
  }
  $('#adminOnly').hidden = DEMO || !ST.isAdmin;
  if (!DEMO && ST.isAdmin) {
    $('#sSports').innerHTML = SPORTS.map(([k, t]) => `<label class="li"><span>${t}</span><input type="checkbox" class="sw2" data-sportk="${k}"${A.sports.includes(k) ? ' checked' : ''}></label>`).join('');
    $('#sSharp').innerHTML = SHARP_BOOKS.map(b => `<label class="li"><span>${esc(E.bookName(b))}</span><input type="checkbox" class="sw2" data-sharp="${b}"${A.sharp_books.includes(b) ? ' checked' : ''}></label>`).join('');
    const e = estCredits(A);
    const plan = e.total <= 500 ? 'the free plan' : e.total <= 20000 ? 'the $30 plan (20K)' : e.total <= 100000 ? 'the $59 plan (100K)' : 'the $119 plan (5M)';
    $('#credits').textContent = `About ${e.total.toLocaleString()} Odds API credits a month (${e.lines.toLocaleString()} game lines, ${e.props.toLocaleString()} props), which fits ${plan}.`;
  }
}
function renderLocalUrl() {
  const k = ($('#lkKey') || {}).value || '', sport = ($('#lkSport') || {}).value || 'upcoming';
  if (!$('#lkUrl')) return;
  $('#lkUrl').textContent = apiUrl(k ? k.slice(0, 4) + '…' : 'YOUR_KEY', sport);
  const a = $('#lkOpen'); a.href = k ? apiUrl(k, sport) : 'https://the-odds-api.com/'; a.textContent = k ? 'Open live odds' : 'Get a free key';
}
function loadPasted(txt) {
  try {
    let data = JSON.parse(txt); if (!Array.isArray(data)) data = [data];
    const at = new Date().toISOString(), { events, quotes } = E.normalize(data, at);
    if (!events.length) throw new Error('no games found in that text');
    const prev = ST.local || { events: [], quotes: [] }, ids = new Set(events.map(e => e.id));
    ST.local = { at: Date.now(), events: [...prev.events.filter(e => !ids.has(e.id)), ...events], quotes: [...prev.quotes.filter(x => !ids.has(x.event_id)), ...quotes] };
    ls.set('fl-local-feed', ST.local); toast(`Loaded ${events.length} games`); refresh().then(() => { location.hash = 'picks'; });
  } catch (e) { toast('Could not read that: ' + e.message); }
}

/* ---------- routing and events ---------- */
const VIEWS = ['picks', 'board', 'bets', 'tools', 'learn', 'setup', 'record', 'parlay'];
let LASTV = 'picks';
function route() {
  const h0 = location.hash.slice(1);
  if (h0.startsWith('parlay=')) { try { UI.pl = decodeURIComponent(h0.slice(7)).split('~').filter(Boolean).slice(0, 12); pgSave(); } catch (_) {} history.replaceState(null, '', location.pathname + '#parlay'); }
  const h = location.hash.slice(1), isGame = h.startsWith('game/'), v = isGame ? 'board' : VIEWS.includes(h) ? h : 'picks';
  track(isGame ? 'view_game' : 'view_' + v);
  $('#v-game').hidden = !isGame;
  if (isGame) renderGame(decodeURIComponent(h.slice(5)));
  for (const x of VIEWS) { $('#v-' + x).hidden = isGame || x !== v; const t = $('#t-' + x); if (t) t.setAttribute('aria-current', x === v || (x === 'picks' && v === 'record') ? 'page' : 'false'); }
  $('#gear').setAttribute('aria-current', v === 'setup' ? 'page' : 'false');
  if (v === 'bets') requestAnimationFrame(drawChart);
  if (v === 'learn') requestAnimationFrame(renderLearn);
  if (v === 'record') renderRecord();
  if (v === 'parlay') renderParlayPage();
  if (v !== 'setup') LASTV = v;
  if (v === 'picks' && ST.picks.length) ls.set('fl-seen', ST.picks.map(p => p.id).slice(0, 300));
  renderBadge();
  window.scrollTo(0, 0);
}

/* ---------- Fair Line Live (paid upgrade, coming) ---------- */
function liveCard() {
  return `<div class="card pad flds"><p style="margin:0"><b>Fair Line is free.</b> Prices refresh a few times a day.</p>
    <p class="note" style="margin:0">Live adds minute-by-minute prices, player props, stale-line alerts and sharper books like Pinnacle and Circa. It is a paid upgrade, coming soon. Join the list and we will tell you when it opens.</p>
    ${ST.waitlisted ? '<div class="gcard" style="margin:0;background:var(--accb)">You’re on the list. We’ll email you.</div>' : '<button class="btn a" type="button" id="joinLive">Notify me about Live</button>'}</div>`;
}


/* ---------- display settings: theme and odds format ---------- */
function applyDisplay() {
  const th = ls.get('fl-theme', 'auto');
  document.documentElement.style.colorScheme = th === 'light' ? 'light' : th === 'dark' ? 'dark' : 'light dark';
  E.setOddsFormat(ls.get('fl-fmt', 'am'));
}
function renderDisplay() {
  const th = ls.get('fl-theme', 'auto'), fm = ls.get('fl-fmt', 'am');
  const sc = ls.get('fl-state', '');
  $('#dispCard').innerHTML = `<div class="li"><span>Your state<small>Used to flag local betting laws. Stays on your device.</small></span><select id="stateSel" aria-label="Your state"><option value="">Not set</option>${Object.entries(STATES).map(([k, v]) => `<option value="${k}"${sc === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div><div class="li"><span>Theme</span><select id="themeSel" aria-label="Theme">${[['auto', 'Match my phone'], ['light', 'Light'], ['dark', 'Dark']].map(([k, t]) => `<option value="${k}"${th === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="li"><span>Odds format<small>How prices are shown</small></span><select id="fmtSel" aria-label="Odds format">${[['am', 'American (+150)'], ['dec', 'Decimal (2.50)'], ['frac', 'Fractional (3/2)']].map(([k, t]) => `<option value="${k}"${fm === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>`;
}

/* ---------- "Should I bet this?" ---------- */
let CK = [];
function ckBuild() {
  CK = [];
  const cfg = ecfg(), gs = ST.groups.filter(g => (!E.isProp(g.market) || (UI.ckProp && g.event.id === UI.ckProp.e && g.market === UI.ckProp.m)) && Date.parse(g.event.commence_time) > Date.now()).sort((a, b) => Date.parse(a.event.commence_time) - Date.parse(b.event.commence_time) || a.market.localeCompare(b.market));
  for (const g of gs) g.outcomes.forEach((_, i) => CK.push({ g, i }));
  return cfg;
}
const ckLabel = c => c ? c.g.labels[c.i] + ' · ' + shortGame(c.g.event.away + ' at ' + c.g.event.home) : '';
function ckList() {
  const q = (UI.ckQ || '').trim().toLowerCase(), box = $('#ckList');
  ckBuild();
  const hit = [];
  const wp = (s, t) => s.toLowerCase().split(/[^a-z0-9]+/).some(w => w.startsWith(t));
  const toks = q.split(/\s+/).filter(Boolean);
  CK.forEach((c, k) => {
    if (!toks.length) { hit.push([k, 0]); return; }
    const lab = c.g.labels[c.i], shown = shortGame(c.g.event.away + ' at ' + c.g.event.home), full = c.g.event.away + ' ' + c.g.event.home;
    let rank = 0;
    for (const t of toks) { const r = wp(lab, t) ? 0 : wp(shown, t) ? 1 : wp(full, t) ? 2 : 9; if (r === 9) { rank = 9; break; } rank = Math.max(rank, r); }
    if (rank < 9) hit.push([k, rank]);
  });
  hit.sort((x, y) => x[1] - y[1] || x[0] - y[0]);
  box.hidden = false;
  box.innerHTML = hit.length ? hit.slice(0, 40).map(([k]) => { const c = CK[k]; return `<button type="button" data-ckpick="${k}"><b>${esc(c.g.labels[c.i])}</b><span>${esc(shortGame(c.g.event.away + ' at ' + c.g.event.home))} · ${esc(when(c.g.event.commence_time))}</span></button>`; }).join('') + (hit.length > 40 ? `<p class="note" style="padding:8px 14px;margin:0">${hit.length - 40} more. Keep typing to narrow it down.</p>` : '') : '<p class="note" style="padding:12px 14px;margin:0">No upcoming bets match that.</p>';
}
function renderCheck() {
  const cfg = ckBuild();
  if (!CK.length) { $('#ckBox').innerHTML = '<p class="note">No upcoming games to check yet.</p>'; return; }
  if (UI.ck === undefined || !CK[UI.ck]) { UI.ck = 0; UI.ckBook = null; UI.ckPrice = null; }
  const { g, i } = CK[UI.ck];
  const books = Object.keys(g.L).sort((a, b) => (cfg.myBooks.has(b) ? 0 : 1) - (cfg.myBooks.has(a) ? 0 : 1) || E.bookName(a).localeCompare(E.bookName(b)));
  if (!UI.ckBook || !g.L[UI.ckBook]) { UI.ckBook = books.find(b => cfg.myBooks.has(b)) || books[0]; UI.ckPrice = null; }
  const cur = g.L[UI.ckBook][i];
  if (!UI.ckPrice) UI.ckPrice = E.fAm(cur);
  let lastGame = '', opts = '';
  CK.forEach((c, k) => { const gm = shortGame(c.g.event.away + ' at ' + c.g.event.home); if (gm !== lastGame) { opts += (lastGame ? '</optgroup>' : '') + `<optgroup label="${esc(gm)}">`; lastGame = gm; } opts += `<option value="${k}"${k === UI.ck ? ' selected' : ''}>${esc(c.g.labels[c.i])}</option>`; });
  $('#ckSel').innerHTML = opts + '</optgroup>';
  if (document.activeElement !== $('#ckQ') && !UI.ckQ) $('#ckQ').value = ckLabel(CK[UI.ck]);
  $('#ckBook').innerHTML = books.map(b => `<option value="${esc(b)}"${b === UI.ckBook ? ' selected' : ''}>${esc(E.bookName(b))}${cfg.myBooks.has(b) ? '' : ' (not in my books)'}</option>`).join('');
  if (document.activeElement !== $('#ckPrice')) $('#ckPrice').value = UI.ckPrice;
  const c = X.convert($('#ckPrice').value), r = c ? X.checkBet(g, i, UI.ckBook, c.dec, cfg) : null;
  if (!r) { $('#ckRes').innerHTML = '<p class="note">Enter the price your sportsbook shows, like +110 or −125.</p>'; return; }
  $('#ckRes').innerHTML = `<div class="verdict ${r.tone}"><b>${esc(r.verdict)}</b><span>${esc(r.line)}</span></div>
    <div class="cvr"><div><b class="${r.ev >= 0 ? 'pos' : 'neg'}">${fP(r.ev)}</b><span>Edge</span></div><div><b>${pc(r.p, 1)}</b><span>Real win chance</span></div><div><b>${pc(r.breakEven, 1)}</b><span>Chance you need</span></div></div>
    <p style="margin:10px 0 0">A fair price for this bet is <b>${E.fAm(r.fairDec)}</b>. ${r.stake ? `A sensible bet size is <b>${usd(r.stake)}</b>.` : 'Not worth a bet at this price.'}</p>
    ${r.alt ? `<div class="gcard" style="margin-top:8px;background:var(--accb)"><b>Better price:</b> ${esc(E.bookName(r.alt.book))} pays ${E.fAm(r.alt.dec)}.</div>` : ''}
    ${r.ev < 0.03 ? `<div class="gcard" style="margin-top:8px"><b>Want a better price?</b> We can tell you when any of your books pays this much or more.<div style="display:flex;gap:8px;margin-top:8px"><input id="alP" class="sel" inputmode="text" aria-label="Alert price" value="${E.fAm(1.03 / r.p)}" style="flex:1"><button class="btn a sm" type="button" data-alertset="1">Set alert</button></div></div>` : ''}
    ${r.thin ? '<p class="note" style="margin:8px 0 0">Only a few books are pricing this, so treat the result as a rough guide.</p>' : ''}`;
}

/* ---------- Fair Line's scorecard ---------- */
function renderScore() {
  const R = ST.results || [];
  if (DEMO) { $('#score').innerHTML = '<div class="card pad" style="margin-top:12px"><h3 style="font-size:16px">Our scorecard</h3><p class="note" style="margin:6px 0 0">Once connected, Fair Line grades every bet it recommends against the final price before the game, and shows the record here.</p></div>'; return; }
  const n = R.length, beat = R.filter(r => r.beat).length, avg = n ? R.reduce((a, r) => a + Number(r.clv), 0) / n : 0;
  const by = ['A', 'B', 'C'].map(gr => { const x = R.filter(r => r.grade === gr); return { gr, n: x.length, beat: x.filter(r => r.beat).length, avg: x.length ? x.reduce((a, r) => a + Number(r.clv), 0) / x.length : 0 }; }).filter(x => x.n);
  const body = n < 10 ? `<p class="note" style="margin:6px 0 0">Too early to judge. We have graded ${n} bet${n === 1 ? '' : 's'} so far. The record fills in as games finish.</p>`
    : `<div class="cvr"><div><b>${n}</b><span>Bets graded</span></div><div><b>${pc(beat / n)}</b><span>Beat the closing price</span></div><div><b class="${avg >= 0 ? 'pos' : 'neg'}">${fP(avg, 2)}</b><span>Average edge kept</span></div></div>
      <table class="bd" style="margin-top:10px"><thead><tr><th>Grade</th><th>Bets</th><th>Beat close</th><th>Avg edge</th></tr></thead><tbody>${by.map(x => `<tr><td>${x.gr}</td><td class="num">${x.n}</td><td class="num">${pc(x.beat / x.n)}</td><td class="num">${fP(x.avg, 2)}</td></tr>`).join('')}</tbody></table>`;
  $('#score').innerHTML = `<div class="card pad" style="margin-top:12px"><h3 style="font-size:16px">Our scorecard</h3>${body}<p class="note" style="margin:10px 0 0">We grade every recommended bet against the fair price just before the game starts. Beating it is the best early sign a bet had real value. It is not a win-loss record, and prices come from the last update we saw, so on the free plan this is approximate.</p></div>`;
}

/* ---------- new picks badge ---------- */
let SEEN0, NEW = new Set();

/* ---------- track record ---------- */
function sampleResults() {
  const out = [], games = [['NFL', 'Cardinals ML'], ['NBA', 'Nuggets -1.5'], ['NHL', 'Avalanche ML'], ['NBA', 'Over 226.5'], ['NFL', 'Steelers +3'], ['NCAAB', 'Hens ML']];
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 120; i++) {
    const g = games[i % games.length], clv = (rnd() - 0.38) * 0.05, fp = 0.35 + rnd() * 0.3;
    const won = rnd() < Math.min(0.95, fp * 1.06); out.push({ id: 's' + i, fair_p: fp, result: won ? 'won' : 'lost', sport_title: g[0], label: g[1], game: 'Sample game', grade: ['A', 'B', 'B', 'C'][i % 4], book: ['draftkings', 'fanduel', 'betmgm'][i % 3], price: 1 / fp * (1 + clv), closing_fair: fp, clv, beat: clv > 0, commence_time: new Date(Date.now() - (120 - i) * 6 * 36e5).toISOString() });
  }
  return out.reverse();
}
function recStats() {
  const sample = DEMO, R = (sample ? sampleResults() : (ST.results || [])).filter(r => r.clv !== null && r.clv !== undefined);
  const n = R.length, beat = R.filter(r => r.beat).length, avg = n ? R.reduce((s, r) => s + Number(r.clv), 0) / n : 0;
  return { R, n, beat, avg, sample };
}
function renderRecLink() {
  const { n, beat, avg, sample } = recStats(), el = $('#recLink');
  if (n < 10) { el.innerHTML = ''; return; }
  el.innerHTML = `<a class="rec" href="#record"><span class="rk"><b>Track record</b><small>${sample ? 'Sample data' : n + ' bets graded'}</small></span><span class="rv"><b>${pc(beat / n)}</b><small>beat the close</small></span><span class="rv"><b class="${avg >= 0 ? 'pos' : 'neg'}">${fP(avg, 1)}</b><small>avg edge kept</small></span><i class="chev"></i></a>`;
}
function winStats(R) {
  const D = R.filter(r => (r.result === 'won' || r.result === 'lost') && Number(r.fair_p) > 0), n = D.length;
  if (!n) return null;
  const w = D.filter(r => r.result === 'won').length, push = R.filter(r => r.result === 'push').length;
  const exp = D.reduce((a, r) => a + Number(r.fair_p), 0) / n, act = w / n;
  const roi = D.reduce((a, r) => a + (r.result === 'won' ? Number(r.price) - 1 : -1), 0) / n;
  const band = 1.96 * Math.sqrt(Math.max(0.0001, exp * (1 - exp)) / n);
  const bk = [[0, 0.4, 'Under 40%'], [0.4, 0.5, '40-50%'], [0.5, 0.6, '50-60%'], [0.6, 1.01, '60%+']].map(([lo, hi, k]) => {
    const x = D.filter(r => Number(r.fair_p) >= lo && Number(r.fair_p) < hi);
    return x.length ? { k, n: x.length, exp: x.reduce((a, r) => a + Number(r.fair_p), 0) / x.length, act: x.filter(r => r.result === 'won').length / x.length } : null;
  }).filter(Boolean);
  return { n, w, l: n - w, push, exp, act, roi, band, bk };
}
function winCard(R, sample) {
  const W = winStats(R);
  if (!W || W.n < 10) return `<div class="card pad" style="margin-top:12px"><h3 style="font-size:17px">Win record</h3><p class="note" style="margin:6px 0 0">${W ? W.n : 0} finished so far. Fair Line also records whether each recommended bet actually won, and shows the record here once there are 10.</p></div>`;
  const pct = x => (x * 100).toFixed(1) + '%', gap = (W.act - W.exp) * 100;
  const verdict = Math.abs(W.act - W.exp) <= W.band ? 'Right in line with what the math expects. Over this many bets, luck alone can move the win rate about ' + (W.band * 100).toFixed(0) + ' points either way.' : (W.act > W.exp ? 'Running ahead of what the math expects. Some of that is probably luck, so give it more bets before trusting it.' : 'Running behind what the math expects. That happens, and the sample is still small, so give it more bets.');
  return `<div class="card pad" style="margin-top:12px"><h3 style="font-size:17px">Win record</h3>
    <div class="cvr" style="margin-top:8px"><div><b>${W.w}-${W.l}${W.push ? '-' + W.push : ''}</b><span>Won-lost${W.push ? '-pushed' : ''}</span></div><div><b>${pct(W.act)}</b><span>Won (${pct(W.exp)} expected)</span></div><div><b class="${W.roi >= 0 ? 'pos' : 'neg'}">${fP(W.roi, 1)}</b><span>Return per $1 bet</span></div></div>
    <p class="note" style="margin:10px 0 0">${verdict}</p>
    <table class="bd" style="margin-top:10px"><thead><tr><th>Our win chance</th><th>Bets</th><th>Expected</th><th>Actually won</th></tr></thead><tbody>${W.bk.map(x => `<tr><td>${x.k}</td><td class="num">${x.n}</td><td class="num">${pct(x.exp)}</td><td class="num">${pct(x.act)}</td></tr>`).join('')}</tbody></table>
    <p class="note" style="margin:8px 0 0">Flat $1 on every recommended bet at the price we saw. If the two right columns track each other, the win chances are honest. Real profit takes hundreds of bets to show.${sample ? ' (Sample data.)' : ''}</p></div>`;
}
function renderRecord() {
  const { R, n, beat, avg, sample } = recStats();
  if (n < 10) { $('#recBody').innerHTML = `<div class="card pad"><h3 style="font-size:17px">Building the record</h3><p class="note" style="margin:6px 0 0">Fair Line grades every bet it recommends against the closing price just before the game starts. ${n} graded so far. The full record shows up here after 10.</p></div>`; return; }
  const asc = R.slice().sort((x, y) => Date.parse(x.commence_time) - Date.parse(y.commence_time));
  let c = 0; const pts = asc.map(r => (c += Number(r.clv) * 100));
  const W = 340, H = 130, mx = Math.max(...pts, 1), mn = Math.min(...pts, 0), X = i => 6 + i / Math.max(1, pts.length - 1) * (W - 12), Y = v => 8 + (1 - (v - mn) / (mx - mn || 1)) * (H - 16);
  const line = pts.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
  const grp = (key, order) => { const keys = order || [...new Set(R.map(r => r[key]))].sort(); return keys.map(k => { const x = R.filter(r => r[key] === k); return x.length ? { k, n: x.length, b: x.filter(r => r.beat).length, a: x.reduce((s, r) => s + Number(r.clv), 0) / x.length } : null; }).filter(Boolean); };
  const tbl = (rows, h1) => `<table class="bd"><thead><tr><th>${h1}</th><th>Bets</th><th>Beat close</th><th>Avg edge</th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.k)}</td><td class="num">${x.n}</td><td class="num">${pc(x.b / x.n)}</td><td class="num ${x.a >= 0 ? 'pos' : 'neg'}">${fP(x.a, 2)}</td></tr>`).join('')}</tbody></table>`;
  const recent = R.slice().sort((x, y) => Date.parse(y.commence_time) - Date.parse(x.commence_time)).slice(0, 15);
  $('#recBody').innerHTML = `${sample ? '<div class="gcard" style="margin:0 0 12px">Sample data. Your real record fills in as games finish.</div>' : ''}
    <div class="card pad"><div class="cvr"><div><b>${pc(beat / n)}</b><span>Beat the closing price</span></div><div><b class="${avg >= 0 ? 'pos' : 'neg'}">${fP(avg, 2)}</b><span>Average edge kept</span></div><div><b>${n}</b><span>Bets graded</span></div></div>
      <p class="note" style="margin:14px 0 4px">Total edge kept over time (percentage points)</p>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Cumulative closing line value"><line x1="6" x2="${W - 6}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 4"/><path d="${line}" fill="none" stroke="var(--acc)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/></svg></div>
    ${winCard(R, sample)}
    <details class="acc" open><summary><span>By grade</span></summary><div class="accb">${tbl(grp('grade', ['A', 'B', 'C']), 'Grade')}</div></details>
    <details class="acc"><summary><span>By sport</span></summary><div class="accb">${tbl(grp('sport_title'), 'Sport')}</div></details>
    <details class="acc"><summary><span>Recent bets</span><small>Last ${recent.length}</small></summary><div class="accb">${recent.map(r => `<div class="li"><span>${esc(r.label)}<small>${esc(r.game || '')} · ${esc(E.bookName(r.book))} ${E.fAm(Number(r.price))}</small></span><b class="${r.beat ? 'pos' : 'neg'}">${fP(Number(r.clv), 1)}</b></div>`).join('')}</div></details>
    <details class="acc"><summary><span>How we grade</span></summary><div class="accb"><p class="note" style="margin:12px 16px">When Fair Line recommends a bet, it records the price. Just before the game starts it records the fair closing price (the sharpest estimate of the true chance). If you got a better price than that close, the bet "beat the close", and the gap is the edge kept. Beating the close over many bets is the strongest early sign of real value. It is not a win-loss record: any single bet can still lose.</p></div></details>`;
}

/* ---------- freshness stamp and alert prompt ---------- */
function freshInfo() {
  if (DEMO) return { sample: true };
  let t = 0; for (const e of ST.events.values()) { const x = Date.parse(e.updated_at); if (x > t) t = x; }
  const books = new Set(ST.quotes.map(q => q.book)).size;
  return t ? { t, books } : null;
}
function agoMs(t) { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
function adminHealth(A) {
  const pl = (A.sport_pulled || {})._plan, got = new Set(ST.quotes.map(q => q.book)), miss = (A.books || []).filter(b => !got.has(b));
  const R = ST.results || [], wl = R.filter(r => r.result).length, nx = typeof nextRefresh === 'function' ? nextRefresh().replace(/^Next refresh ~?/, '') : '';
  const cell = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
  return `<div class="stats" style="padding-top:0">${cell(pl ? pl.pulls_left : '—', 'Refreshes left')}${cell(pl ? pl.per_day : '—', 'Per day')}${cell(esc(nx || '—'), 'Next refresh')}${cell(got.size, 'Books live')}${cell(wl + '/' + R.length, 'Win/loss graded')}</div>
    ${pl && pl.exhausted ? '<p class="note" style="margin:8px 16px 0;color:var(--red)">Credits used up. Refresh resumes on the 1st.</p>' : ''}
    ${miss.length ? `<p class="note" style="margin:8px 16px 0">Not returning prices: ${miss.map(b => esc(E.bookName(b)) + (b === 'williamhill_us' ? ' (needs the paid Odds API plan)' : '')).join(', ')}.</p>` : ''}`;
}
function nextRefresh() {
  const pl = ST.app && ST.app.sport_pulled && ST.app.sport_pulled._plan;
  if (DEMO || !pl || !pl.next_at) return '';
  const t = Date.parse(pl.next_at); if (!Number.isFinite(t)) return '';
  const d = new Date(t), now = new Date();
  const day = d.toDateString() === now.toDateString() ? '' : d.toDateString() === new Date(now.getTime() + 864e5).toDateString() ? 'tomorrow ' : d.toLocaleDateString([], { weekday: 'short' }) + ' ';
  const clock = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (pl.exhausted) return 'Free data resets ' + d.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  if (t <= Date.now() + 2 * 6e4) return 'Refreshing now';
  return 'Next refresh ' + (day ? '' : '~') + day + clock;
}
function renderFresh() {
  const f = freshInfo(), els = ['#fresh1', '#fresh2'].map(s => $(s)).filter(Boolean);
  for (const el of els) {
    if (!f) { el.innerHTML = ''; continue; }
    if (f.sample) { el.innerHTML = '<span class="fd old"></span>Sample data'; continue; }
    const old = Date.now() - f.t > 3 * 36e5, nx = nextRefresh();
    el.innerHTML = `<span class="fd${old ? ' old' : ''}"></span><span>Updated ${agoMs(f.t)}${f.books ? ' · ' + f.books + ' books' : ''}${nx ? ' · ' + nx : ''}</span>`;
    el.dataset.fresh = '1';
  }
}
setInterval(renderFresh, 30000);
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-fresh]')) toast('Prices refresh a few times a day, mostly evenings and before games, so the free odds data lasts all month.'); });
function renderAlertAsk() {
  const el = $('#alertAsk'); if (!el) return;
  if (DEMO || PUSH !== 'off' || !ST.app.vapid_public || ls.get('fl-pushask', 0)) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="alask"><span><b>Get alerted to new bets</b><small>A pop-up the moment a top-graded bet shows up</small></span><button class="btn sm a" type="button" data-push="on">Turn on</button><button class="x" type="button" data-pushno="1" aria-label="Dismiss">×</button></div>';
}

/* ---------- browse every bet ---------- */
let AB = [];
function abBuild() {
  const cfg = ecfg(), q = ($('#abQ').value || '').trim().toLowerCase().split(/\s+/).filter(Boolean), T = UI.abT || 'all';
  const wp = (s, t) => s.toLowerCase().split(/[^a-z0-9]+/).some(w => w.startsWith(t));
  const out = [];
  for (const g of ST.groups) {
    const prop = E.isProp(g.market);
    if (Date.parse(g.event.commence_time) < Date.now() - 36e5 || !inSport(g) || (T === 'games' && prop) || (T === 'props' && !prop)) continue;
    const full = g.event.away + ' ' + g.event.home + ' ' + (g.desc || '');
    if (q.length && !g.labels.some(l => q.every(t => wp(l, t) || wp(full, t)))) continue;
    const a = E.analyze(g, cfg);
    for (const o of a.outs) {
      if (!o.best) continue;
      const lab = o.label + ' ' + full;
      if (q.length && !q.every(t => wp(lab, t))) continue;
      out.push({ g, o, ev: o.ev, rank: q.length && q.every(t => wp(o.label, t)) ? 0 : 1 });
    }
  }
  out.sort((x, y) => x.rank - y.rank || y.ev - x.ev);
  return out;
}
function renderAllBets() {
  const d = $('#allB'); if (!d || !d.open) { if (d) $('#allBn').textContent = ''; return; }
  const cfg = ecfg(), hasP = ST.groups.some(g => E.isProp(g.market));
  $('#abT').innerHTML = seg([['all', 'All'], ['games', 'Games'], hasP && ['props', 'Props']].filter(Boolean), UI.abT || 'all', 'abt');
  AB = abBuild();
  const cap = UI.abN || 25, shown = AB.slice(0, cap), good = AB.filter(r => r.o.win).length;
  $('#allBn').textContent = AB.length + ' bets';
  $('#abNote').textContent = AB.length ? `Best price for each bet, sorted by edge. ${good} beat the fair line. Red means the price is worse than fair, so it loses money on average. Tap a bet to check it.` : '';
  $('#abList').innerHTML = shown.map((r, i) => `<div class="abr" data-abck="${i}" role="button" tabindex="0"><div class="o1"><b>${esc(r.o.label)}</b><span>${esc(shortGame(r.g.event.away + ' at ' + r.g.event.home))} · ${isLive(r.g.event.commence_time) ? 'Live' : esc(when(r.g.event.commence_time))}</span></div>${priceBtn(r.o)}${evCell(r.o)}</div>`).join('') || '<p class="empty">No bets match. Try fewer words or another sport.</p>';
  $('#abMore').hidden = AB.length <= cap; $('#abMore').textContent = `Show ${Math.min(25, AB.length - cap)} more`;
}
function abOpen(i) {
  const r = AB[i]; if (!r) return;
  UI.tool = 'ck'; UI.ckProp = E.isProp(r.g.market) ? { e: r.g.event.id, m: r.g.market } : null; ckBuild();
  const x = CK.findIndex(c => c.g === r.g && c.i === r.o.i);
  if (x >= 0) { UI.ck = x; UI.ckQ = ''; UI.ckBook = r.o.best.b; UI.ckPrice = E.fAm(r.o.best.d); }
  location.hash = '#tools'; renderCheck();
}

/* ---------- parlay page ---------- */
let PGL = null, PGS = [];
const pgLegs = () => PGL || (PGL = allLegs(true));
const pgSel = () => { const by = new Map(pgLegs().map(l => [l.key, l])); UI.pl = (UI.pl || []).filter(k => by.has(k)); return UI.pl.map(k => by.get(k)); };
const pgSave = () => { ls.set('fl-slip', UI.pl || []); const n = (UI.pl || []).length, b = $('#plBadge'); if (b) { b.hidden = !n; b.textContent = n; } };
const pgMode = () => UI.plBook || 'one';
const pgStake = () => Math.max(0, +$('#pgStake').value || 0);
/* price a parlay the way it can really be placed: every leg at ONE book (mode 'one' picks the best book that has all legs) */
function pgEval(legs, mode, st) {
  const mine = [...ecfg().myBooks];
  if (mode === 'best') { const r = X.parlayCheck(legs, { book: 'best', stake: st }); return r.ok ? { ...r, book: null } : r; }
  const tryBooks = mode === 'one' ? mine : [mode];
  let top = null, last = null;
  for (const b of tryBooks) { const r = X.parlayCheck(legs, { book: b, stake: st }); last = r; if (r.ok && (!top || r.ev > top.ev)) top = { ...r, book: b }; }
  return top || (last ? { ...last, book: mode === 'one' ? null : mode } : { ok: false, use: [], missing: [], conflicts: [] });
}
function pgAdd(key) {
  UI.pl = UI.pl || [];
  if (!UI.pl.includes(key)) UI.pl.push(key); else UI.pl = UI.pl.filter(k => k !== key);
  pgSave(); renderParlayPage();
}
function pgTake(arr, n) { const used = new Set(), r = []; for (const l of arr) { if (used.has(l.event_id)) continue; used.add(l.event_id); r.push(l); if (r.length >= n) break; } return r; }
/* best placeable parlay of n legs from different games: tried at every book, keep the book where it pays best */
function pgBuild(pool, n, st) {
  let top = null;
  for (const b of ecfg().myBooks) {
    const at = pool.filter(l => l.prices[b] > 1).map(l => ({ l, ev: l.p * l.prices[b] - 1 })).sort((x, y) => y.ev - x.ev).map(x => x.l);
    const lg = pgTake(at, n); if (lg.length < Math.min(n, 2)) continue;
    const r = X.parlayCheck(lg, { book: b, stake: st });
    if (r.ok && (!top || r.ev > top.r.ev)) top = { legs: lg, r: { ...r, book: b } };
  }
  return top;
}
function renderParlayPage() {
  if ($('#v-parlay').hidden) return;
  const legs = pgLegs(), sel = pgSel(), mine = ecfg().myBooks, st = pgStake(), mode = pgMode();
  const bks = [...new Set(legs.flatMap(l => Object.keys(l.prices)))].filter(b => mine.has(b)).sort((x, y) => E.bookName(x).localeCompare(E.bookName(y)));
  if (mode !== 'one' && mode !== 'best' && !bks.includes(mode)) UI.plBook = 'one';
  $('#pgBook').innerHTML = '<option value="one">Best single sportsbook</option>' + bks.map(b => `<option value="${esc(b)}"${pgMode() === b ? ' selected' : ''}>${esc(E.bookName(b))}</option>`).join('') + `<option value="best"${pgMode() === 'best' ? ' selected' : ''}>Mix of books (shopping only)</option>`;
  $('#pgBook').value = pgMode();
  $('#pgCount').textContent = sel.length + ' leg' + (sel.length === 1 ? '' : 's');
  $('#pgClear').hidden = !sel.length;
  const r = sel.length >= 2 ? pgEval(sel, pgMode(), st) : null, bk = r && r.ok ? r.book : (pgMode() === 'one' || pgMode() === 'best' ? null : pgMode());
  const priceOf = l => (bk ? l.prices[bk] : l.price) || l.price, linkOf = l => (bk && l.links[bk]) || l.link;
  $('#pgLegs').innerHTML = sel.map(l => `<div class="pll"><span><b>${esc(l.label)}</b> <span class="num mute">${E.fAm(priceOf(l))} ${esc(E.bookAbbr(bk || l.book))}</span><br><span class="mute" style="font-size:12px">${esc(l.game)} · ${pc(l.p, 0)} to hit</span></span><a class="go"${href(linkOf(l))} aria-label="Open this leg at the book">Open ${ext}</a><button class="x" type="button" data-pgadd="${esc(l.key)}" aria-label="Remove">×</button></div>`).join('');
  const nA = UI.pgAuto || 3;
  $('#pgEmpty').hidden = !!sel.length;
  $('#pgEmpty').innerHTML = sel.length ? '' : `<b>Build your parlay</b><p class="note" style="margin:4px 0 12px">We build parlays you can actually place: every leg at one sportsbook, at that book’s real price.</p>
    <div class="stp"><span>Legs</span><button type="button" data-pgn="-1" aria-label="Fewer legs">−</button><b>${nA}</b><button type="button" data-pgn="1" aria-label="More legs">+</button></div>
    <button class="btn a" type="button" data-pgauto="1" style="width:100%;margin-top:10px">Auto-build ${nA} legs</button>
    <button class="btn g" type="button" data-pgtolist="1" style="width:100%;margin-top:8px">I’ll pick my own</button>`;
  $('#pgCtl').hidden = !sel.length; $('#pgHero').innerHTML = '';
  const bar = $('#pgBar'); bar.hidden = true;
  if (sel.length < 2) { $('#pgRes').innerHTML = sel.length ? '<p class="note">Add one more leg to see the parlay odds.</p>' : ''; }
  else if (!r.ok) $('#pgRes').innerHTML = r.conflicts && r.conflicts.length ? `<div class="gcard stop"><b>These legs cancel each other out.</b> ${esc(r.conflicts[0][0].label)} and ${esc(r.conflicts[0][1].label)} are in the same market of one game. Remove one.</div>`
    : `<div class="gcard stop"><b>No single sportsbook offers all of these legs.</b> ${r.missing && r.missing.length ? esc(E.bookName(pgMode())) + ' is missing ' + r.missing.map(l => esc(l.label)).join(', ') + '. ' : ''}Remove a leg, pick another sportsbook, or switch to “Mix of books” to just compare prices (that can’t be placed as one ticket).</div>`;
  else {
    let cd = 1, cp = 1;
    const rows = r.use.map((l, i) => { cd *= l.d; cp *= l.p; return `<tr><td>${i + 1}. ${esc(l.label)}</td><td class="num">${E.fAm(cd)}</td><td class="num">${pc(cp, 1)}</td></tr>`; }).join('');
    const bn = r.book ? E.bookName(r.book) : null;
    $('#pgHero').innerHTML = `<div class="bigodds"><b>${E.fAm(r.dec)}</b><span>${usd(st)} wins <u>${usd(r.win, 2)}</u></span></div>
      ${bn ? `<div class="placeat"><span>Place all ${sel.length} legs at <b>${esc(bn)}</b></span><a class="btn sm a"${href(E.bookHome(r.book) || linkOf(sel[0]))}>Open ${esc(bn)} ${ext}</a></div>` : '<div class="gcard" style="margin:0 0 8px"><b>Shopping view.</b> This mixes prices from different books, so it can’t be placed as one ticket.</div>'}`;
    UI.pgSum = `${sel.length} legs · ${E.fAm(r.dec)}${bn ? ' at ' + bn : ''} · ${pc(r.pFair, 0)} to hit`; bar.hidden = !UI.pgOff; $('#pgBarT').textContent = UI.pgSum;
    $('#pgRes').innerHTML = `<div class="verdict ${r.tone}"><b>${esc(r.verdict)}</b><span>${r.ev >= 0.005 ? 'This parlay pays more than its real chance is worth.' : r.ev > -0.01 ? 'About what the bet is worth.' : `The book keeps about ${pc(-r.ev, 0)} of every dollar on this parlay.`}</span></div>
      <div class="cvr"><div><b>${E.fAm(r.dec)}</b><span>Parlay odds</span></div><div><b>${pc(r.pFair, 1)}</b><span>Chance to hit</span></div><div><b class="${r.ev >= 0 ? 'pos' : 'neg'}">${fP(r.ev)}</b><span>Edge</span></div></div>
      <p style="margin:10px 0 0">${usd(st)} wins <b>${usd(r.win, 2)}</b> and is worth ${usd(r.expProfit, 2)} on average. Weakest leg: <b>${esc(r.weakest.label)}</b> (${pc(r.weakest.p, 0)}).</p>
      ${bn ? `<p class="note" style="margin:8px 0 0">Prices are ${esc(bn)}’s own price for each leg. Most books pay a parlay as the legs multiplied together, so your slip should show about ${E.fAm(r.dec)}. Check it before you bet. Boosts, same-game legs and some props are priced differently.</p>` : ''}
      <details class="li" style="display:block;margin-top:8px" open><summary style="cursor:pointer;font-weight:600">How each leg changes the odds</summary><table class="bd"><thead><tr><th>Adding</th><th>Odds</th><th>Hit chance</th></tr></thead><tbody>${rows}</tbody></table></details>
      ${sel.length > 2 ? `<details class="li" style="display:block;margin-top:6px"><summary style="cursor:pointer;font-weight:600">What if I drop a leg?</summary>${r.drop.map(d => `<div class="gr"><span>Without ${esc(d.label)}</span><span class="mute">${pc(d.p, 1)}</span><span class="num ${d.ev >= 0 ? 'pos' : ''}">${fP(d.ev)}</span></div>`).join('')}</details>` : ''}
      ${r.sameGame ? '<div class="gcard" style="margin-top:8px"><b>Some legs are from the same game.</b> They are linked (a team that wins is likelier to cover), but we treat them as separate, so the numbers are rough. Books price same-game parlays their own way, so use the price on your slip.</div>' : ''}
      <button class="btn g" type="button" data-pgshare="1" style="width:100%;margin-top:10px">Share this parlay</button>
      ${sel.length > 6 ? '<div class="gcard" style="margin-top:8px"><b>That is a lot of legs.</b> Every leg multiplies the book’s cut, and one miss loses it all.</div>' : ''}`;
  }
  // best next legs (priced at the same book the slip uses)
  const cands = legs.filter(l => !sel.includes(l) && !l.prop && !sel.some(s => s.event_id === l.event_id));
  const next = sel.length ? cands.map(l => { const x = pgEval([...sel, l], pgMode() === 'one' && bk ? bk : pgMode(), st); return x.ok ? { l, r: x } : null; }).filter(Boolean).sort((x, y) => y.r.ev - x.r.ev).slice(0, 3) : [];
  $('#pgNextBox').hidden = !next.length;
  $('#pgNext').innerHTML = next.map(({ l, r: x }, i) => `<div class="abr"><div class="o1"><b>${esc(l.label)} <span class="num mute">${E.fAm(x.book ? l.prices[x.book] : l.price)}</span></b><span>${esc(l.game)} · ${pc(l.p, 0)} to hit</span><span>Parlay becomes ${E.fAm(x.dec)}${x.book ? ' at ' + esc(E.bookName(x.book)) : ''} · ${pc(x.pFair, 1)} · edge ${fP(x.ev)}</span></div><button class="btn sm ${i === 0 ? 'a' : 'g'}" type="button" data-pgadd="${esc(l.key)}">Add</button></div>`).join('');
  // ready-made parlays, each at one real book
  PGS = pgSuggest(legs, st);
  $('#pgSugg').innerHTML = PGS.length ? PGS.map((s, i) => `<div class="cs sg1"><div class="card pad"><b>${esc(s.name)}</b><p class="note" style="margin:2px 0 8px">${esc(s.tag)} · all at <b>${esc(E.bookName(s.r.book))}</b></p>${s.legs.map(l => `<div class="sl"><span>${esc(l.label)}</span><span class="num mute">${E.fAm(l.prices[s.r.book])}</span></div>`).join('')}<div class="cvr" style="margin-top:10px"><div><b>${E.fAm(s.r.dec)}</b><span>Odds</span></div><div><b>${pc(s.r.pFair, 0)}</b><span>Hit</span></div><div><b class="${s.r.ev >= 0 ? 'pos' : 'neg'}">${fP(s.r.ev)}</b><span>Edge</span></div></div><button class="btn a" style="width:100%;margin-top:10px" type="button" data-pguse="${i}">Use this parlay</button></div></div>`).join('') : '<div class="cs"><p class="note">Suggestions show up when there are enough games on the board.</p></div>';
  // add list
  const q = ($('#pgQ').value || '').trim().toLowerCase().split(/\s+/).filter(Boolean), T = UI.pgT || 'all';
  const wp = (s, t) => s.toLowerCase().split(/[^a-z0-9]+/).some(w => w.startsWith(t));
  let list = legs.filter(l => (T === 'all' || (T === 'props') === l.prop) && (!q.length || q.every(t => wp(l.label + ' ' + l.full, t))));
  list = list.map(l => ({ l, rank: q.length && q.every(t => wp(l.label, t)) ? 0 : 1 })).sort((x, y) => x.rank - y.rank || y.l.ev - x.l.ev).map(x => x.l);
  const cap = UI.pgN || 20;
  $('#pgT').innerHTML = seg([['all', 'All'], ['games', 'Games'], legs.some(l => l.prop) && ['props', 'Props']].filter(Boolean), T, 'pgt');
  $('#pgList').innerHTML = list.slice(0, cap).map(l => { const on = (UI.pl || []).includes(l.key); return `<div class="abr"><div class="o1"><b>${esc(l.label)}</b><span>${esc(l.game)} · ${esc(when(l.t))} · ${pc(l.p, 0)} to hit</span></div><span class="pb${l.win ? '' : ' n'}"><b>${E.fAm(l.price)}</b><small>${esc(E.bookAbbr(l.book))}</small></span><button class="btn sm ${on ? 'g' : 'a'}" type="button" data-pgadd="${esc(l.key)}">${on ? 'Added' : 'Add'}</button></div>`; }).join('') || '<p class="empty">No bets match.</p>';
  $('#pgMore').hidden = list.length <= cap; $('#pgMore').textContent = `Show ${Math.min(20, list.length - cap)} more`;
}
function pgSuggest(legs, st) {
  const pool = legs.filter(l => !l.prop), out = [];
  const defs = [
    { name: 'Best value', tag: 'Highest edges, different games', f: l => true, n: 3 },
    { name: 'Safest', tag: 'Favorites most likely to hit', f: l => l.p >= 0.6, n: 3 },
    { name: 'Longshot', tag: 'Bigger payout, near coin flips', f: l => l.p >= 0.35 && l.p <= 0.62, n: 4 }
  ];
  for (const d of defs) { const t = pgBuild(pool.filter(d.f), d.n, st); if (t && t.legs.length >= 2) out.push({ name: d.name, tag: d.tag, legs: t.legs, r: t.r }); }
  return out;
}
function renderBadge() {
  const ids = ST.picks.map(p => p.id);
  if (SEEN0 === undefined) { const s = ls.get('fl-seen', null); SEEN0 = s === null ? null : new Set(s); }
  NEW = SEEN0 === null ? new Set() : new Set(ids.filter(id => !SEEN0.has(id)));
  const onPicks = (location.hash.slice(1) || 'picks') === 'picks';
  if (onPicks && ids.length) ls.set('fl-seen', ids.slice(0, 300));
  const b = $('#newBadge'); b.hidden = onPicks || !NEW.size; b.textContent = NEW.size > 9 ? '9+' : NEW.size;
}
const newPill = p => NEW.has(p.id) ? '<span class="pill" style="background:var(--accb);color:var(--acci)">New</span> ' : '';

/* ---------- share a pick as an image ---------- */
async function shareImage(p) {
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), F = '"Inter Tight", Inter, system-ui, sans-serif';
  x.fillStyle = '#0b0b0c'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#00b86b'; x.fillRect(0, 0, W, 14);
  x.fillStyle = '#9aa0a6'; x.font = `600 38px ${F}`; x.fillText('FAIR LINE', 80, 120);
  x.fillStyle = '#ffffff'; x.font = `700 84px ${F}`;
  const words = (p.label + ' ' + E.fAm(p.price)).split(' '); let line = '', y = 280;
  for (const w of words) { const t = line + w + ' '; if (x.measureText(t).width > W - 160 && line) { x.fillText(line, 80, y); line = w + ' '; y += 100; } else line = t; }
  x.fillText(line, 80, y);
  x.fillStyle = '#9aa0a6'; x.font = `400 40px ${F}`; x.fillText(shortGame(p.game) + ' · ' + E.bookName(p.book), 80, y + 80);
  const stats = [[fP(p.ev), 'Edge'], [pc(p.fair_p, 1), 'Real win chance'], [pc(p.conf), 'Confidence'], [p.grade, 'Grade']];
  stats.forEach(([v, l], k) => { const cx = 80 + (k % 2) * 480, cy = 640 + Math.floor(k / 2) * 230; x.fillStyle = k === 0 ? '#00b86b' : '#ffffff'; x.font = `700 96px ${F}`; x.fillText(v, cx, cy); x.fillStyle = '#9aa0a6'; x.font = `400 36px ${F}`; x.fillText(l, cx, cy + 56); });
  x.fillStyle = '#9aa0a6'; x.font = `400 32px ${F}`;
  x.fillText('Odds change fast. This is not a guarantee. 21+.', 80, H - 150);
  x.fillStyle = '#00b86b'; x.font = `600 38px ${F}`; x.fillText('typarkerr-alt.github.io/fair-line', 80, H - 90);
  await shareCanvas(c, I.shareText(p), 'fair-line-pick.png');
}


async function shareCanvas(c, text, name) {
  const blob = await new Promise(r => c.toBlob(r, 'image/png')), file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
}
function weekStats() {
  const since = Date.now() - 7 * 864e5, rows = ST.bets.filter(b => b.status !== 'open' && b.kind !== 'free_bet' && Date.parse(b.settled_at || b.created_at) >= since);
  const won = rows.filter(b => b.status === 'won').length, lost = rows.filter(b => b.status === 'lost').length;
  const clvs = rows.filter(b => b.clv != null && Number.isFinite(+b.clv)).map(b => +b.clv);
  return { n: rows.length, won, lost, pl: rows.reduce((s, b) => s + E.betPL(b), 0), staked: rows.reduce((s, b) => s + b.stake, 0), clv: clvs.length ? clvs.reduce((s, x) => s + x, 0) / clvs.length : null, beat: clvs.length ? clvs.filter(x => x > 0).length / clvs.length : null, nClv: clvs.length };
}
async function recordImage() {
  const w = weekStats(); if (!w.n) return toast('Settle a few bets this week first');
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), F = '"Inter Tight", Inter, system-ui, sans-serif';
  x.fillStyle = '#0b0b0c'; x.fillRect(0, 0, W, H); x.fillStyle = '#00b86b'; x.fillRect(0, 0, W, 14);
  x.fillStyle = '#9aa0a6'; x.font = `600 38px ${F}`; x.fillText('FAIR LINE · MY WEEK', 80, 120);
  x.fillStyle = '#ffffff'; x.font = `700 110px ${F}`; x.fillText(`${w.won}-${w.lost}`, 80, 300);
  x.fillStyle = '#9aa0a6'; x.font = `400 40px ${F}`; x.fillText(`${w.n} settled bet${w.n === 1 ? '' : 's'} in the last 7 days`, 80, 365);
  const stats = [[(w.pl >= 0 ? '+' : '−') + usd(Math.abs(w.pl)), 'Profit'], [w.staked ? fP(w.pl / w.staked, 1) : '—', 'Return on stakes'], [w.clv == null ? '—' : fP(w.clv, 1), 'Avg price vs closing'], [w.beat == null ? '—' : pc(w.beat), 'Beat the closing price']];
  stats.forEach(([v, l], k) => { const cx = 80 + (k % 2) * 480, cy = 600 + Math.floor(k / 2) * 250; x.fillStyle = k === 0 ? (w.pl >= 0 ? '#00b86b' : '#ff5a5f') : '#ffffff'; x.font = `700 92px ${F}`; x.fillText(v, cx, cy); x.fillStyle = '#9aa0a6'; x.font = `400 36px ${F}`; x.fillText(l, cx, cy + 54); });
  x.fillStyle = '#9aa0a6'; x.font = `400 32px ${F}`; x.fillText('Beating the closing price is the best early sign of a good bet.', 80, H - 200); x.fillText('Past results are not a guarantee. 21+. Bet responsibly.', 80, H - 150);
  x.fillStyle = '#00b86b'; x.font = `600 38px ${F}`; x.fillText('typarkerr-alt.github.io/fair-line', 80, H - 90);
  await shareCanvas(c, `My week on Fair Line: ${w.won}-${w.lost}${w.clv != null ? `, average price ${fP(w.clv, 1)} vs the closing line` : ''}.`, 'fair-line-my-week.png');
}

/* ---------- install to home screen ---------- */
let deferredInstall = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; renderInstall(); });
function renderInstall() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const off = standalone || ls.get('fl-inst-x', 0) > Date.now() || ls.get('fl-visits', 0) < 2 || (!deferredInstall && !ios);
  $('#install').innerHTML = off ? '' : `<div class="card pad" style="margin-top:12px"><b>Add Fair Line to your home screen</b><p class="note" style="margin:4px 0 8px">${deferredInstall ? 'Open it like an app, with one tap.' : 'Tap the Share button, then “Add to Home Screen”.'}</p><div style="display:flex;gap:8px">${deferredInstall ? '<button class="btn a sm" type="button" data-inst="go">Install</button>' : ''}<button class="btn g sm" type="button" data-inst="x">Not now</button></div></div>`;
}

/* ---------- starred games ---------- */
const starBtn = id => `<button class="star${saved().has(id) ? ' on' : ''}" type="button" data-star="${esc(id)}" aria-label="${saved().has(id) ? 'Remove from saved games' : 'Save game'}" aria-pressed="${saved().has(id)}">${saved().has(id) ? '★' : '☆'}</button>`;
function toggleStar(id) { const set = saved(); set.has(id) ? set.delete(id) : set.add(id); ls.set('fl-saved', [...set]); renderAll(); }

/* ---------- play it safe: spending limit, breaks, help ---------- */
const brkUntil = () => +ls.get('fl-break', 0);
const onBreak = () => brkUntil() > Date.now();
const HELP = 'Need help? Call or text 1-800-GAMBLER (US), free and confidential.';
function renderGuard() {
  const lim = +ls.get('fl-limit', 0);
  const lost = X.netLoss(ST.bets, 30);
  let html = '';
  if (lim > 0 && lost >= lim) html = `<div class="gcard stop"><b>Monthly limit reached.</b> You’re down ${usd(lost)} over 30 days against your ${usd(lim)} limit. Consider stepping away. ${HELP}</div>`;
  else if (lim > 0 && lost >= lim * 0.8) html = `<div class="gcard"><b>Close to your limit.</b> You’re down ${usd(lost)} of your ${usd(lim)} monthly limit.</div>`;
  $('#guard').innerHTML = html;
}
function renderSafe() {
  const lim = +ls.get('fl-limit', 0), lost = X.netLoss(ST.bets, 30);
  $('#safeCard').innerHTML = `<p class="note" style="margin:0">Smart betting means staying in control. Set a limit and we’ll warn you as you near it, or take a break and we’ll hide picks.</p>
    <label class="f">Monthly loss limit ($, optional)<input id="limIn" inputmode="decimal" value="${lim || ''}" placeholder="e.g. 200"></label>
    ${lim ? `<p class="note" style="margin:0">Net result, last 30 days: ${usd(-lost)} (limit ${usd(lim)})</p>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn g sm" type="button" data-brk="24">Take a 24-hour break</button><button class="btn g sm" type="button" data-brk="168">Take a week off</button></div>
    <p class="note" style="margin:0">${esc(HELP)} Never bet money you can’t afford to lose. 21+ only, where legal.</p>`;
}

/* ---------- welcome tour ---------- */
const TOUR = [
  ['Every price has a tax built in', 'Sportsbooks quietly add a margin to every line, so the chances they show add up to more than 100%. That is how they make money, and it is why most bets lose over time.'],
  ['We find the fair price', 'Fair Line strips out that margin at every book, trusts the sharpest books most, and shows each bet’s real win chance. When a book pays more than that chance deserves, it is a +EV bet.'],
  ['Think in the long run', 'A good bet can still lose. Edge shows up over hundreds of bets, so bet small and track your results. Fair Line is a tool, not a guarantee, and it cannot place bets for you. 21+ only.'],
];
let tourStep = 0;
function renderTour() {
  const [t, p] = TOUR[tourStep], last = tourStep === TOUR.length - 1;
  $('#onbc').innerHTML = `<div class="dots2">${TOUR.map((_, i) => `<i class="${i === tourStep ? 'on' : ''}"></i>`).join('')}</div><h2>${esc(t)}</h2><p>${esc(p)}</p>
    <div class="row2"><button class="btn g sm" type="button" data-tour="skip">Skip</button><button class="btn a" type="button" data-tour="${last ? 'done' : 'next'}">${last ? 'Start exploring' : 'Next'}</button></div>`;
}
function openTour() { tourStep = 0; $('#onb').hidden = false; renderTour(); }
function closeTour() { $('#onb').hidden = true; ls.set('fl-onb', 1); }

/* ---------- scanners: middles and low hold ---------- */
const legLbl = (q, m) => m === 'spreads' ? `${esc(E.short(q.name))} ${E.fPt(q.point)}` : `${esc(q.name)} ${q.point}`;
function renderScan() {
  const mine = new Set(ST.cfg.my_books);
  const upcoming = e => Date.parse(e.commence_time) > Date.now();
  if (UI.type === 'mid') {
    const ms = X.findMiddles(ST.quotes, new Map([...ST.events].filter(([, e]) => upcoming(e))), mine).filter(inSport).slice(0, 15);
    $('#pSub').textContent = ms.length ? `${ms.length} possible middle${ms.length === 1 ? '' : 's'}` : 'No middles right now';
    $('#scan').innerHTML = (ms.map(m => `<div class="card opp"><h3>${m.market === 'spreads' ? 'Spread' : 'Total'} middle · <span class="mute">${esc(shortGame(m.game))}</span></h3>
      <div class="leg"><span><b>${legLbl(m.a, m.market)}</b> <span class="num mute">${E.fAm(m.a.price)}</span></span><a class="btn sm a"${href(m.a.link || E.bookHome(m.a.book))}>${esc(E.bookName(m.a.book))} ${ext}</a></div>
      <div class="leg"><span><b>${legLbl(m.b, m.market)}</b> <span class="num mute">${E.fAm(m.b.price)}</span></span><a class="btn sm a"${href(m.b.link || E.bookHome(m.b.book))}>${esc(E.bookName(m.b.book))} ${ext}</a></div>
      <p class="note" style="margin:0">Bet equal amounts on both. If the result lands inside the ${m.gap}-point gap (about <b>${pc(m.pBoth, 1)}</b> of the time) you win both. Otherwise you win one and lose the other, costing about ${pc(m.missLoss, 1)} of what you staked. Estimated value ${fP(m.ev, 1)}. This uses typical scoring spreads, so treat the chance as a rough guide.</p></div>`).join('')) || '<div class="card pad" style="margin-top:12px"><p class="note" style="margin:0">A middle needs two books quoting different numbers, like one at +5.5 and another at −3.5. None are open right now, which is normal. They appear and vanish quickly.</p></div>';
  } else {
    const gs = ST.groups.filter(g => upcoming(g.event) && inSport(g));
    const lh = X.lowHold(gs, mine, 10);
    $('#pSub').textContent = lh.length ? 'Cheapest two-sided markets across your books' : 'No two-sided markets yet';
    $('#scan').innerHTML = lh.map(r => `<div class="card opp"><h3>${esc(r.label)} <span class="mute" style="font-weight:500">· ${esc(shortGame(r.game))}</span></h3>
      <div class="leg"><span>Total margin <b class="${r.hold < 0 ? 'pos' : ''}">${(r.hold * 100).toFixed(2)}%</b></span><span class="mute">${r.market === 'h2h' ? 'Moneyline' : r.market === 'spreads' ? 'Spread' : 'Total'}</span></div>
      ${r.legs.map((l, i) => `<div class="leg"><span><b>${esc(r.g.labels[i])}</b> <span class="num mute">${E.fAm(l.d)}</span></span><a class="btn sm g"${href(r.g.K[l.k][i] || E.bookHome(l.k))}>${esc(E.bookName(l.k))} ${ext}</a></div>`).join('')}</div>`).join('') + '<p class="note">Margin is what you pay to cover both sides at the best prices across your books. Lower is cheaper. Below 0% is a sure profit (an arbitrage). Handy for hedging and for turning free bets into cash.</p>';
  }
}

/* ---------- book report ---------- */
function renderBooks() {
  const rep = X.bookReport(ST.groups.filter(g => Date.parse(g.event.commence_time) > Date.now()), new Set(ST.cfg.my_books));
  $('#bSub').textContent = 'Which books charge the most, and which post the best prices';
  const max = Math.max(0.08, ...rep.map(r => r.hold));
  $('#booksWrap').innerHTML = `<div class="card list" style="margin-top:12px"><div class="bk mute" style="font-weight:600"><span>Book</span><span>Average margin (lower is better)</span><span style="text-align:right">Best price</span></div>${rep.map(r => `<div class="bk${r.sharp ? ' sh' : ''}"><span><b>${esc(E.bookAbbr(r.book))}</b></span><span style="display:flex;align-items:center;gap:8px"><span class="bar" style="flex:1"><i style="width:${Math.max(3, r.hold / max * 100).toFixed(0)}%"></i></span><span class="num">${(r.hold * 100).toFixed(1)}%</span></span><span class="num" style="text-align:right">${pc(r.bestShare)}</span></div>`).join('') || '<p class="empty">Not enough games yet.</p>'}</div>
    <p class="note">Margin is the book’s built-in cut on game lines. Dark bars are sharp books: low margins and prices closest to the truth. “Best price” is how often a book offers the top price on a side. Use low-margin books for most bets and expect the soft books to win occasionally.</p>`;
}

/* ---------- parlay + converter ---------- */
function allLegs(props) {
  const cfg = ecfg(), out = [];
  for (const g of ST.groups) {
    if ((!props && E.isProp(g.market)) || Date.parse(g.event.commence_time) < Date.now()) continue;
    const a = E.analyze(g, cfg);
    a.outs.forEach(o => {
      if (!o.best) return;
      const prices = {}; for (const b of Object.keys(g.L)) if (g.L[b][o.i] > 1) prices[b] = g.L[b][o.i];
      out.push({ key: E.fairKey(g.event.id, g.market, o.key), event_id: g.event.id, market: g.market, label: o.label, game: shortGame(g.event.away + ' at ' + g.event.home), links: Object.fromEntries(Object.keys(prices).map(b => [b, g.K[b][o.i] || E.bookHome(b)])), full: g.event.away + ' ' + g.event.home + ' ' + (g.desc || ''), t: g.event.commence_time, prop: E.isProp(g.market), link: o.best.link, ev: o.ev, win: o.win, price: o.best.d, p: o.p, book: o.best.b, prices });
    });
  }
  return out;
}
function renderConvert() {
  const c = X.convert($('#cvIn').value);
  $('#cvRes').innerHTML = c ? `<div class="cvr"><div><b>${c.am > 0 ? '+' : ''}${c.am}</b><span>American</span></div><div><b>${c.dec.toFixed(3)}</b><span>Decimal</span></div><div><b>${pc(c.p, 1)}</b><span>Break-even chance</span></div></div><p class="note">You need to win more than ${pc(c.p, 1)} of the time at these odds to profit.</p>` : '<p class="note">Try +150, −120, 2.5 or 40%.</p>';
}

/* ---------- bet breakdown + export ---------- */
function renderBreakdown(mine) {
  const mk = (rows, title) => rows.length ? `<table class="bd"><thead><tr><th>${title}</th><th>Bets</th><th>Profit</th><th>ROI</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.key)}</td><td class="num">${r.n}</td><td class="num ${r.pl >= 0 ? 'pos' : 'neg'}">${usd(r.pl)}</td><td class="num">${fP(r.roi)}</td></tr>`).join('')}</tbody></table>` : '';
  const kindName = { normal: 'Cash bets', free_bet: 'Free bets', boost: 'Boosts' };
  const a = mk(X.breakdown(mine, b => E.bookName(b.book)), 'By sportsbook'), b = mk(X.breakdown(mine, b => kindName[b.kind] || 'Cash bets'), 'By type');
  $('#brk').innerHTML = a ? `<div class="card pad" style="margin-top:12px"><h3 style="font-size:16px;margin-bottom:8px">Where you win</h3>${a}<div style="height:10px"></div>${b}</div>` : '';
}
function downloadCSV() {
  const blob = new Blob([X.toCSV(ST.bets)], { type: 'text/csv' }), u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = 'fair-line-bets.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
}

let SIM = { edge: 3, odds: '+100', n: 200, stake: 25 };
function renderLearn() {
  $('#lessons').innerHTML = L.lessonsHTML();
  $('#glossary').innerHTML = L.glossaryHTML();
  const s = L.runSim(SIM);
  L.drawSim($('#simSvg'), s, SIM.n);
  $('#simOut').innerHTML = L.simSummary(s, SIM.n, SIM.stake);
}
function renderAll() { PGL = null; renderParlayPage(); pgSave(); renderRecLink(); renderAlertAsk(); renderFresh(); renderRecap(); renderState(); renderOpenBets(); renderLessonCards(); renderDisplay(); renderCheck(); renderScore(); renderInstall(); renderBadge(); renderSafe(); renderSrc(); renderPicks(); renderBoard(); renderBets(); renderBankroll(); renderTools(); renderLearn(); renderSetup(); }

document.addEventListener('click', async ev => {
  const t = ev.target.closest('button,input[type=checkbox]'); if (!t) return;
  const d = t.dataset;
  if (d.type) { UI.type = d.type; renderPicks(); }
  else if (d.share) { const p = ST.picks.find(x => x.id === d.share); if (p) { const tx = I.shareText(p); try { await navigator.clipboard.writeText(tx); t.textContent = 'Copied'; } catch (_) { t.textContent = 'Copy failed'; } } }
  else if (d.simrun) renderLearn();
  else if (d.star) toggleStar(d.star);
  else if (d.pushno) { ls.set('fl-pushask', 1); renderAlertAsk(); }
  else if (d.push) pushToggle(d.push === 'on').then(renderAlertAsk);
  else if (d.alertset) { const c = X.convert($('#alP').value); alertSet(c ? c.dec : 0); }
  else if (d.alertdel) { try { await q(sb.from('price_alerts').delete().eq('id', d.alertdel)); ST.alerts = (ST.alerts || []).filter(x => x.id !== d.alertdel); renderAlerts(); } catch (_) { toast('Could not remove that alert'); } }
  else if (d.game) location.hash = '#game/' + encodeURIComponent(d.game);
  else if (d.recimg) recordImage();
  else if (d.recap) { if (RECAP) RECAP.closed = true; renderRecap(); }
  else if (d.ckpick !== undefined) { UI.ck = +d.ckpick; UI.ckBook = null; UI.ckPrice = null; UI.ckQ = ''; $('#ckList').hidden = true; $('#ckQ').blur(); renderCheck(); }
  else if (d.abt !== undefined) { UI.abT = d.abt; UI.abN = 25; renderAllBets(); }
  else if (d.abmore !== undefined) { UI.abN = (UI.abN || 25) + 25; renderAllBets(); }
  else if (d.pgadd) pgAdd(d.pgadd);
  else if (d.pgn) { UI.pgAuto = Math.max(2, Math.min(8, (UI.pgAuto || 3) + +d.pgn)); renderParlayPage(); }
  else if (d.pgauto) { const t = pgBuild(pgLegs().filter(l => !l.prop), UI.pgAuto || 3, pgStake()); if (!t || t.legs.length < 2) toast('Not enough games on the board yet'); else { UI.pl = t.legs.map(l => l.key); UI.plBook = 'one'; pgSave(); renderParlayPage(); } }
  else if (d.pgtolist) $('#pgQ').scrollIntoView({ behavior: 'smooth', block: 'center' });
  else if (d.pgtop) window.scrollTo({ top: 0, behavior: 'smooth' });
  else if (d.pgshare) { const sel = pgSel(), r = pgEval(sel, pgMode(), pgStake()); const txt = 'My Fair Line parlay\n' + sel.map(l => `• ${l.label} (${l.game}) ${E.fAm(r.ok && r.book ? l.prices[r.book] : l.price)}`).join('\n') + (r.ok ? `\nOdds ${E.fAm(r.dec)}${r.book ? ' at ' + E.bookName(r.book) : ''} · ${pc(r.pFair, 0)} to hit` : '') + '\nOpen it in Fair Line: https://typarkerr-alt.github.io/fair-line/#parlay=' + encodeURIComponent(sel.map(l => l.key).join('~')); if (navigator.share) navigator.share({ text: txt }).catch(() => {}); else { navigator.clipboard && navigator.clipboard.writeText(txt); toast('Parlay copied'); } }
  else if (d.pguse !== undefined) { const s = PGS[+d.pguse]; if (s) { UI.pl = s.legs.map(l => l.key); pgSave(); renderParlayPage(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }
  else if (d.pgclear) { UI.pl = []; pgSave(); renderParlayPage(); }
  else if (d.pgt) { UI.pgT = d.pgt; UI.pgN = 20; renderParlayPage(); }
  else if (d.pgmore !== undefined) { UI.pgN = (UI.pgN || 20) + 20; renderParlayPage(); }
  else if (d.pgcarry) { pgAdd(d.pgcarry); toast((UI.pl || []).includes(d.pgcarry) ? 'Added to your parlay (' + UI.pl.length + ')' : 'Removed from your parlay'); }
  else if (d.gmore !== undefined) { UI.allG = !UI.allG; renderBoard(); }
  else if (d.pmore !== undefined) { UI.all = !UI.all; renderPicks(); }
  else if (d.deckgo !== undefined) deckGo();
  else if (d.deck) { d.deck === 'close' ? deckClose() : d.deck === 'saved' ? (deckClose(), UI.sport = SAVED, renderAll()) : deckAct(d.deck); }
  else if (d.spk) { const r = t.closest('.spkt').nextElementSibling; r.scrollBy({ left: +d.spk * (r.firstElementChild.offsetWidth + 10), behavior: 'smooth' }); }
  else if (d.find) { $('#bSearch').value = d.find; renderBoard(); $('#games').scrollIntoView({ behavior: 'smooth' }); }
  else if (d.lesson !== undefined) { const el = document.querySelectorAll('#lessons details')[+d.lesson]; if (el) { el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  else if (d.shimg) { const p = ST.picks.find(x => x.id === d.shimg); if (p) shareImage(p); }
  else if (d.ckgo) {
    UI.tool = 'ck';
    const car = $('#car'), s = car && car.firstElementChild, k = s ? Math.max(0, Math.round(car.scrollLeft / (s.offsetWidth + 12))) : 0, p = PL[k];
    if (p) { UI.ckProp = E.isProp(p.market) ? { e: p.event_id, m: p.market } : null; ckBuild(); const x = CK.findIndex(c => c.g.event.id === p.event_id && c.g.market === p.market && c.g.labels[c.i] === p.label); if (x >= 0) { UI.ck = x; UI.ckQ = ''; UI.ckBook = CK[x].g.L[p.book] ? p.book : null; UI.ckPrice = UI.ckBook ? E.fAm(p.price) : null; } }
    location.hash = '#tools'; renderCheck();
  }
  else if (d.inst) { if (d.inst === 'go' && deferredInstall) { deferredInstall.prompt(); deferredInstall = null; } ls.set('fl-inst-x', Date.now() + 14 * 864e5); renderInstall(); }
  else if (d.brk) { if (d.brk === 'end') ls.set('fl-break', 0); else ls.set('fl-break', Date.now() + (+d.brk) * 36e5); renderAll(); toast(d.brk === 'end' ? 'Break ended' : 'Break started. Picks are hidden.'); }
  else if (d.tour) { if (d.tour === 'next') { tourStep++; renderTour(); } else if (d.tour === '1') openTour(); else closeTour(); }
  else if (t.id === 'csvBtn') downloadCSV();
  else if (d.open) { UI.open.has(d.open) ? UI.open.delete(d.open) : UI.open.add(d.open); renderPicks(); }
  else if (d.mkt) { UI.mkt = d.mkt; renderBoard(); }
  else if (d.pmkt) { UI.propMkt = d.pmkt; renderProps(); }
  else if (d.tool) { UI.tool = d.tool; renderTools(); }
  else if (d.log) { const p = PL[+d.log]; if (p) logPick(p); }
  else if (d.st) updateBet(d.id, { status: d.st, settled_at: new Date().toISOString() });
  else if (d.del) deleteBet(d.del);
  else if (d.fb) {
    const r = UI.fbList[+d.fb]; if (!r) return; const F = UI.fbAmt, g = r.g, e2 = g.event, a = E.analyze(g, ecfg());
    const base = { source: 'pick', event_id: e2.id, sport_key: e2.sport_key, event_start: e2.commence_time, market: g.market, game: e2.away + ' at ' + e2.home };
    addBet({ ...base, outcome: g.outcomes[r.i].key, point: g.outcomes[r.i].point, pick: r.label, book: UI.fbBook, price: r.dA, fair_p: a.outs[r.i].fair, stake: F, kind: 'free_bet' });
    addBet({ ...base, outcome: g.outcomes[1 - r.i].key, point: g.outcomes[1 - r.i].point, pick: r.hedgeLabel, book: r.hedge.b, price: r.hedge.d, fair_p: a.outs[1 - r.i].fair, stake: Math.round(F * (r.dA - 1) / r.hedge.d * 100) / 100 });
    toast('Logged the free bet and the hedge');
  }
  else if (d.mybook) saveCfg({ my_books: t.checked ? [...new Set([...ST.cfg.my_books, d.mybook])] : ST.cfg.my_books.filter(b => b !== d.mybook) });
  else if (d.sharp) saveCfg({ sharp_books: t.checked ? [...new Set([...ST.app.sharp_books, d.sharp])] : ST.app.sharp_books.filter(b => b !== d.sharp) });
  else if (d.sportk) saveCfg({ sports: t.checked ? [...new Set([...ST.app.sports, d.sportk])] : ST.app.sports.filter(b => b !== d.sportk) });
  else if (t.id === 'pullNow') { t.disabled = true; t.textContent = 'Pulling…'; try { const r = await callFn('pull-odds', 'pull'); if (r) toast(`Pulled ${r.events} games, used ${r.credits_used} credits`); await refresh(); } catch (e) { toast('Pull failed: ' + e.message); t.disabled = false; t.textContent = 'Pull now'; } }
  else if (t.id === 'manageSub') { try { const r = await callFn('billing', 'portal', { returnUrl: location.href }); if (r) location.href = r.url; } catch (e) { toast(e.message); } }
  else if (t.id === 'testAlert') { try { const r = await callFn('pull-odds', 'test-alert'); if (r) toast(r.sent ? 'Sent. Check your phone.' : r.reason); } catch (e) { toast('Failed: ' + e.message); } }
  else if (t.id === 'pauseBtn') saveCfg({ paused: !ST.app.paused });
  else if (t.id === 'ssLink') { try { const r = await callFn('sportsbooks', 'link', { redirectUrl: location.href.split('#')[0] + '#setup' }); if (r && r.url) location.href = r.url; } catch (e) { toast(e.message); } }
  else if (t.id === 'ssSync') { t.disabled = true; try { const r = await callFn('sportsbooks', 'sync'); if (r) toast(`Synced: ${r.added} new, ${r.updated} updated`); await refresh(); } catch (e) { toast(e.message); } t.disabled = false; }
  else if (t.id === 'lkClear') { ST.local = null; ls.set('fl-local-feed', null); refresh(); }
  else if (t.id === 'joinLive') { if (DEMO) return toast('Create an account to join'); try { await q(sb.from('live_waitlist').upsert({ user_id: session.user.id, email: session.user.email })); ST.waitlisted = true; renderSetup(); toast('You’re on the list'); } catch (e) { toast('Could not join: ' + e.message); } }
  else if (t.id === 'exportMe') { try { const r = await callFn('account', 'export'); if (r) { const u = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' })), a = document.createElement('a'); a.href = u; a.download = 'fair-line-my-data.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); } } catch (e) { toast('Failed: ' + e.message); } }
  else if (t.id === 'delMe') { if ($('#delConfirm').value.trim() !== 'DELETE') return toast('Type DELETE to confirm'); try { await callFn('account', 'delete', { confirm: 'DELETE' }); await sb.auth.signOut(); toast('Account deleted'); setTimeout(() => location.reload(), 800); } catch (e) { toast('Failed: ' + e.message); } }
  else if (t.id === 'signOut' || t.id === 'soBtn') { await sb.auth.signOut(); location.reload(); }
});
$('#v-setup').addEventListener('change', ev => {
  const el = ev.target, d = el.dataset;
  if (el.id === 'lkSport') return renderLocalUrl();
  if (d.limst) return saveLimit(d.limst, { status: el.value });
  if (d.limmax) { const v = parseFloat(el.value); return saveLimit(d.limmax, { max_stake: v > 0 ? v : null }); }
  if (!d.k) return;
  let v = el.value;
  if (d.b) v = el.checked; else if (d.s) v = v.trim() || null; else if (d.pct) { v = parseFloat(v) / 100; if (!(v >= 0)) return toast('Enter a number'); } else if (d.n) { v = parseFloat(v); if (!(v > 0)) return toast('Enter a number above 0'); }
  saveCfg({ [d.k]: v });
});
$('#v-setup').addEventListener('input', ev => { if (ev.target.id === 'lkKey') { ls.set('fl-local-key', ev.target.value.trim()); renderLocalUrl(); } });
$('#v-setup').addEventListener('paste', ev => { if (ev.target.id === 'lkPaste') setTimeout(() => { const v = ev.target.value.trim(); if (v) loadPasted(v); }, 0); });
$('#pSport').addEventListener('change', e => { UI.sport = e.target.value; renderPicks(); renderBoard(); });
$('#bSport').addEventListener('change', e => { UI.sport = e.target.value; renderPicks(); renderBoard(); });
$('#prGame').addEventListener('change', e => { UI.propGame = e.target.value; UI.propMkt = 'all'; renderProps(); });
$('#fbBook').addEventListener('change', e => { UI.fbBook = e.target.value; renderTools(); });
$('#fbAmt').addEventListener('input', e => { UI.fbAmt = parseFloat(e.target.value) || 0; renderTools(); });
for (const id of ['zP', 'zA', 'zB']) $('#' + id).addEventListener('input', renderSizer);
for (const id of ['bO', 'bPct', 'bA', 'bB', 'bMax']) $('#' + id).addEventListener('input', renderBoost);
$('#addForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const o = E.parseAm($('#aOdds').value), f = E.parseAm($('#aFair').value), st = parseFloat($('#aStake').value);
  if (o === null) return toast('Odds must look like +110 or -120');
  if (!(st > 0)) return toast('Enter a stake above $0');
  const d = E.toDec(o);
  addBet({ pick: $('#aPick').value.trim() || 'Bet', book: $('#aBook').value, price: d, fair_p: f !== null ? 1 / E.toDec(f) : 1 / d, stake: st, kind: $('#aKind').value });
  ev.target.reset(); toast('Bet added');
});
$('#aBook').innerHTML = [...E.DEFAULT_BOOKS, ...SHARP_BOOKS].map(b => `<option value="${b}">${esc(E.bookName(b))}</option>`).join('');
addEventListener('hashchange', route);
const chartRO = new ResizeObserver(() => drawChart()); chartRO.observe($('#chart'));

/* ---------- start ---------- */
function showApp() { $('#login').hidden = true; $('#app').hidden = false; $('#tabs').hidden = false; route(); }
async function start() {
  setTimeout(() => track('open'), 1500);
  if (!ageOk()) await ageGate();
  if (DEMO) { await refresh(); showApp(); return; }
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  const hp = new URLSearchParams(location.hash.slice(1)), authErr = hp.get('error_description') || new URLSearchParams(location.search).get('error_description');
  ({ data: { session } } = await sb.auth.getSession());
  if (/access_token=|refresh_token=|error=|error_description=/.test(location.hash)) history.replaceState(null, '', location.pathname + '#picks');
  sb.auth.onAuthStateChange((_e, s) => { session = s; });
  if (session) return boot();
  $('#src').innerHTML = '<i class="dot warn"></i>Signed out'; $('#login').hidden = false;
  if (authErr) $('#lMsg').textContent = 'Google sign-in did not finish: ' + authErr.replace(/\+/g, ' ');
  let signup = false;
  const setMode = () => { $('#lConsent').hidden = !signup; $('#login h1').textContent = signup ? 'Create your account' : 'Sign in'; $('#loginForm button[type=submit]').textContent = signup ? 'Create account' : 'Sign in'; $('#lSwap').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account'; $('#lPass').autocomplete = signup ? 'new-password' : 'current-password'; };
  if (!DEMO) { $('#oauthRow').hidden = false; $('#googleBtn').addEventListener('click', async () => { const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname.replace(/index\.html$/, '') } }); if (error) $('#lMsg').textContent = error.message; }); }
  $('#loginForm').insertAdjacentHTML('beforeend', '<button class="btn g" type="button" id="lSwap"></button>');
  setMode();
  $('#lSwap').addEventListener('click', () => { signup = !signup; setMode(); $('#lMsg').textContent = ''; });
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (signup && !$('#lAge').checked) { $('#lMsg').textContent = 'Please confirm you are 21 or older and accept the terms.'; return; }
    $('#lMsg').textContent = signup ? 'Creating your account…' : 'Signing in…';
    const creds = { email: $('#lEmail').value.trim(), password: $('#lPass').value };
    const { data, error } = signup ? await sb.auth.signUp({ ...creds, options: { emailRedirectTo: location.href.split('#')[0], data: { age_confirmed_21: true, accepted_terms_at: new Date().toISOString() } } }) : await sb.auth.signInWithPassword(creds);
    if (error) { $('#lMsg').textContent = error.message; return; }
    if (!data.session) { $('#lMsg').textContent = 'Check your email to confirm your account, then sign in.'; return; }
    session = data.session; boot();
  });
}
async function hasAccess() {
  const { data, error } = await sb.rpc('has_access');
  if (error) return true; // billing not installed yet: don't lock anyone out
  return !!data;
}
async function boot() {
  $('#login').hidden = true;
  const params = new URLSearchParams(location.search);
  if (params.get('billing') === 'ok') { for (let i = 0; i < 8 && !(await hasAccess()); i++) await new Promise(r => setTimeout(r, 1500)); history.replaceState(null, '', location.pathname); }
  if (!(await hasAccess())) {
    $('#paywall').hidden = false; $('#app').hidden = true; $('#tabs').hidden = true;
    $('#startTrial').onclick = async () => { $('#startTrial').disabled = true; $('#payMsg').textContent = 'Opening secure checkout…'; try { const r = await callFn('billing', 'checkout', { returnUrl: location.origin + location.pathname }); location.href = r.url; } catch (e) { $('#payMsg').textContent = e.message; $('#startTrial').disabled = false; } };
    $('#paySignOut').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    return;
  }
  callFn('sportsbooks', 'status').then(r => { ST.ssEnabled = !!(r && r.enabled); renderSetup(); }).catch(() => {});
  await refresh(); showApp();
  let tmr = null; const soon = () => { clearTimeout(tmr); tmr = setTimeout(refresh, 1500); };
  sb.channel('fairline').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pull_log' }, soon).on('postgres_changes', { event: '*', schema: 'public', table: 'bets' }, soon).on('postgres_changes', { event: '*', schema: 'public', table: 'linked_accounts' }, soon).subscribe();
  setInterval(refresh, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
setInterval(renderSrc, 30e3);
const rebank = () => setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('#bankroll')) renderBankroll(); }, 0);
document.addEventListener('change', e => { if (e.target.id === 'goalIn') { ls.set('fl-goal', Math.max(0, +e.target.value || 0)); rebank(); } if (e.target.id === 'limIn2') { ls.set('fl-limit', Math.max(0, +e.target.value || 0)); renderGuard(); renderSafe(); rebank(); } if (e.target.id === 'stateSel0' && e.target.value) { ls.set('fl-state', e.target.value); renderAll(); } });
$('#allB').addEventListener('toggle', renderAllBets);
$('#abQ').addEventListener('input', () => { UI.abN = 25; renderAllBets(); });
$('#abList').addEventListener('click', e => { if (e.target.closest('a')) return; const r = e.target.closest('[data-abck]'); if (r) abOpen(+r.dataset.abck); });
$('#pgQ').addEventListener('input', () => { UI.pgN = 20; renderParlayPage(); });
$('#pgStake').addEventListener('input', renderParlayPage);
$('#pgBook').addEventListener('change', e => { UI.plBook = e.target.value; renderParlayPage(); });
UI.pl = ls.get('fl-slip', []);
$('#ckQ').addEventListener('input', e => { UI.ckQ = e.target.value; ckList(); });
$('#ckQ').addEventListener('focus', e => { UI.ckQ = ''; e.target.select(); ckList(); });
$('#ckQ').addEventListener('blur', () => setTimeout(() => { $('#ckList').hidden = true; UI.ckQ = ''; if (CK[UI.ck]) $('#ckQ').value = ckLabel(CK[UI.ck]); }, 220));
$('#ckQ').addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('#ckList button'); if (b) b.click(); e.preventDefault(); } });
$('#ckSel').addEventListener('change', e => { UI.ck = +e.target.value; UI.ckBook = null; UI.ckPrice = null; renderCheck(); });
$('#ckBook').addEventListener('change', e => { UI.ckBook = e.target.value; UI.ckPrice = null; renderCheck(); });
$('#ckPrice').addEventListener('input', e => { UI.ckPrice = e.target.value; renderCheck(); });
$('#dispCard').addEventListener('change', e => { if (e.target.id === 'stateSel') ls.set('fl-state', e.target.value); if (e.target.id === 'themeSel') ls.set('fl-theme', e.target.value); if (e.target.id === 'fmtSel') ls.set('fl-fmt', e.target.value); applyDisplay(); renderAll(); });
applyDisplay();
ls.set('fl-visits', ls.get('fl-visits', 0) + 1);
start();

$('#pSort').addEventListener('change', e => { UI.sort = e.target.value; renderPicks(); });
for (const id of ['simEdge', 'simOdds', 'simN', 'simStake']) $('#' + id).addEventListener('input', () => {
  SIM = { edge: Math.max(0, +$('#simEdge').value || 0), odds: $('#simOdds').value || '+100', n: Math.min(2000, Math.max(10, +$('#simN').value || 200)), stake: Math.max(1, +$('#simStake').value || 25) };
  renderLearn();
});

$('#cvIn').addEventListener('input', renderConvert);
$('#safeCard').addEventListener('input', e => { if (e.target.id === 'limIn') { ls.set('fl-limit', Math.max(0, +e.target.value || 0)); renderGuard(); } });
if (!ls.get('fl-onb', 0)) setTimeout(openTour, 600);

$('#bSearch').addEventListener('input', renderBoard);
$('#gear').addEventListener('click', e => { if (location.hash === '#setup') { e.preventDefault(); location.hash = '#' + LASTV; } });
addEventListener('scroll', () => { $('#toTop').classList.toggle('on', scrollY > 700); }, { passive: true });
$('#toTop').addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));

;document.addEventListener('click',e=>{if(e.target.closest('button,.ib')&&navigator.vibrate&&!matchMedia('(prefers-reduced-motion:reduce)').matches)try{navigator.vibrate(8)}catch{}},{passive:true});

;(() => {
  const open = document.getElementById('fbOpen'); if (!open) return;
  open.addEventListener('click', () => { const b = document.getElementById('fbBox'); b.hidden = false; b.style.display = 'flex'; document.getElementById('fbMsg').focus(); });
  document.getElementById('fbSend').addEventListener('click', async () => {
    const msg = document.getElementById('fbMsg').value.trim(), ok = document.getElementById('fbOk');
    if (msg.length < 3) { ok.textContent = 'Write a few words first.'; return; }
    if (!sb || DEMO) { location.href = 'mailto:ty.parkerr@gmail.com?subject=Fair%20Line%20feedback&body=' + encodeURIComponent(msg); return; }
    const { error } = await sb.from('feedback').insert({ message: msg, contact: document.getElementById('fbContact').value.trim() || null, view: location.hash.slice(1) || 'picks', ua: navigator.userAgent.slice(0, 200) });
    ok.textContent = error ? 'Could not send. Please use the email link.' : 'Thanks, got it.';
    if (!error) document.getElementById('fbMsg').value = '';
  });
})();

addEventListener('appinstalled', () => track('install'));

;(() => { const b = document.getElementById('fTog'); if (!b) return; b.addEventListener('click', () => { const c = document.getElementById('pCtl'), on = !c.classList.contains('open'); c.classList.toggle('open', on); b.setAttribute('aria-expanded', on); b.textContent = on ? 'Hide filters' : 'Filters'; }); })();

/* ---- version and force-update ---- */
const BUILD = '2026-12-10.18';
(() => { const v = document.getElementById('verTxt'); if (v) v.textContent = 'Build ' + BUILD; const b = document.getElementById('updBtn'); if (b) b.addEventListener('click', async () => { b.textContent = 'Updating…'; try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map(r => r.unregister())); const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); } catch (_) {} location.href = location.pathname + '?u=' + Date.now(); }); })();

/* parlay summary bar appears when the slip scrolls out of view */
(() => { const s = document.getElementById('pgSlip'); if (!s || !window.IntersectionObserver) return; new IntersectionObserver(([e]) => { UI.pgOff = !e.isIntersecting; const b = document.getElementById('pgBar'); if (b) b.hidden = !(UI.pgOff && (UI.pl || []).length > 1 && !document.getElementById('v-parlay').hidden); if (b && !b.hidden && UI.pgSum) document.getElementById('pgBarT').textContent = UI.pgSum; }, { threshold: 0 }).observe(s); })();

/* one calm heads-up if something unexpected breaks */
let _errShown = false;
addEventListener('error', e => { if (_errShown || e.target !== window) return; _errShown = true; try { toast('Something hiccuped. Pull down to refresh if a screen looks off.'); } catch (_) {} });
