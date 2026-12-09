import * as E from './engine.js';
import CONFIG from './config.js';
import * as I from './insights.js';
import * as L from './learn.js';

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
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800); };
const href = u => (u && /^https:\/\//.test(u) ? ` href="${esc(u)}" target="_blank" rel="noopener"` : '');

const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;
const USER_KEYS = ['bankroll', 'kelly', 'cap', 'min_ev', 'min_conf', 'devig', 'weighting', 'my_books', 'alert_grade', 'alert_arbs', 'alert_stale', 'ntfy_topic'];
const DEFAULT_USER = { bankroll: 1000, kelly: 0.25, cap: 0.03, min_ev: 0.01, min_conf: 0.6, devig: 'power', weighting: 'sharp', my_books: E.DEFAULT_MY_BOOKS, alert_grade: 'A', alert_arbs: true, alert_stale: true, ntfy_topic: null };
const DEFAULT_APP = { books: E.DEFAULT_BOOKS, sharp_books: E.DEFAULT_SHARP_BOOKS, sports: ['basketball_nba', 'americanfootball_nfl', 'icehockey_nhl'], props_on: true, props_window_hours: 3, props_max_events: 6, props_minutes: 10, poll_minutes_near: 5, poll_minutes_far: 30, paused: false };
const SPORTS = [['basketball_nba', 'NBA'], ['americanfootball_nfl', 'NFL'], ['icehockey_nhl', 'NHL'], ['baseball_mlb', 'MLB'], ['americanfootball_ncaaf', 'College football'], ['basketball_ncaab', 'College basketball']];
const SHARP_BOOKS = ['pinnacle', 'circasports', 'novig', 'prophetx', 'lowvig', 'betonlineag'];

const ST = { user: null, isAdmin: false, cfg: { ...DEFAULT_USER }, app: { ...DEFAULT_APP }, limits: {}, events: new Map(), quotes: [], groups: [], picks: [], arbs: [], server: new Map(), bets: [], linked: [], pull: null, hist: new Map(), ssEnabled: false, local: null, sampleBets: null };
const UI = { sort: 'best', sport: 'All', type: 'all', mkt: 'h2h', propGame: '', propMkt: 'all', fbBook: '', fbAmt: 50, tool: 'fb', open: new Set() };
let sb = null, session = null, demo = null;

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
async function refresh() { try { if (DEMO) await loadDemo(); else await loadLive(); renderAll(); } catch (e) { console.error(e); toast('Could not load: ' + e.message); } }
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
const sportsInData = () => ['All', ...new Set([...ST.events.values()].map(e => e.sport_title))];
const sportOpts = () => sportsInData().map(s => `<option value="${esc(s)}"${UI.sport === s ? ' selected' : ''}>${s === 'All' ? 'All sports' : esc(s)}</option>`).join('');
const inSport = x => UI.sport === 'All' || (x.sport_title || (x.event && x.event.sport_title)) === UI.sport;
const seg = (items, cur, attr) => items.map(([k, t]) => `<button type="button" data-${attr}="${esc(k)}" aria-pressed="${cur === k}">${esc(t)}</button>`).join('');
function renderSrc() {
  const c = $('#src');
  const dot = w => `<i class="dot${w ? ' warn' : ''}"></i>`;
  if (DEMO && !ST.local) { c.innerHTML = dot(true) + 'Demo'; return; }
  if (!ST.pull) { c.innerHTML = dot(true) + 'Waiting for odds'; return; }
  const m = (Date.now() - Date.parse(ST.pull.at)) / 6e4;
  const warn = ST.app.paused || m > (ST.local ? 15 : Math.max(15, ST.app.poll_minutes_far * 1.5));
  c.innerHTML = dot(warn) + (ST.app.paused && !DEMO ? 'Paused' : (ST.local ? 'Pasted ' : 'Live · ') + ago(ST.pull.at));
}

/* ---------- picks ---------- */
let PL = [];
function whyText(p) {
  const ref = ST.cfg.weighting === 'pin' ? 'Pinnacle' : `${p.books - 1} other books${ST.cfg.weighting === 'sharp' ? ', sharp books weighted up' : ''}`;
  return `Fair chance ${pc(p.fair_p, 1)} from ${ref}. ${E.bookName(p.book)} pays ${E.fAm(p.price)}, which implies only ${pc(1 / p.price, 1)}.${p.stale ? ` The fair line moved ${(p.move * 100).toFixed(1)} points since ${E.bookName(p.book)} last changed this price ${ago(p.changed)}, so grab it before it moves.` : ''}`;
}
function evBlock(p) {
  let e = null; try { e = I.evidence(p, ST.groups, ecfg()); } catch (_) {}
  return `<div class="why2">${I.whyHTML(p, e)}</div>${e ? I.evidenceHTML(e, p, ST.pull && ST.pull.at) : ''}<button class="btn g sm" type="button" data-share="${esc(p.id)}">Copy to share</button>`;
}
const SORTS = { best: 'Best overall', edge: 'Biggest edge', conf: 'Most confident', soon: 'Starting soonest' };
function sortPicks(a) {
  const f = { best: (x, y) => y.score - x.score, edge: (x, y) => y.ev - x.ev, conf: (x, y) => y.conf - x.conf, soon: (x, y) => Date.parse(x.commence_time) - Date.parse(y.commence_time) }[UI.sort] || (() => 0);
  return a.slice().sort(f);
}
function renderPicks() {
  if (!sportsInData().includes(UI.sport)) UI.sport = 'All';
  $('#pSport').innerHTML = sportOpts();
  $('#pType').innerHTML = seg([['all', 'All'], ['lines', 'Games'], ['props', 'Props'], ['stale', 'Stale']], UI.type, 'type');
  PL = ST.picks.filter(p => inSport(p) && (UI.type === 'all' || (UI.type === 'props' ? E.isProp(p.market) : UI.type === 'lines' ? !E.isProp(p.market) : p.stale)));
  PL = sortPicks(PL);
  $('#pSort').innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${k === UI.sort ? ' selected' : ''}>${v}</option>`).join('');
  const nA = PL.filter(p => p.grade === 'A').length;
  $('#pSub').textContent = PL.length ? `${PL.length} bet${PL.length === 1 ? '' : 's'} beat the fair line${nA ? `, ${nA} rated A` : ''}` : 'Nothing beats the fair line right now';
  const T = PL[0];
  $('#top').innerHTML = T ? `<div class="tk"><div class="tkh"><span>Top pick</span><span><span class="gp ${T.grade}" aria-label="Grade ${T.grade}">${T.grade}</span></span></div>
    <h2>${esc(T.label)} <span class="num">${E.fAm(T.price)}</span></h2>
    <p class="meta">${T.stale ? '<span class="pill stale">Stale line</span> ' : ''}${esc(T.game)} · ${isLive(T.commence_time) ? 'Live now' : when(T.commence_time)}</p>
    <div class="tkn"><div><b class="a">${fP(T.ev)}</b><span>Edge (EV)</span></div><div><b>${pc(T.fair_p, 1)}</b><span>Real win chance</span></div><div><b>${pc(T.conf)}</b><span>Confidence</span></div><div><b>${usd(T.stake)}</b><span>Suggested bet</span></div></div>
    <div class="tka"><a class="btn a"${href(T.link)}>Bet ${usd(T.stake)} at ${esc(E.bookName(T.book))} ${ext}</a><button class="btn g" type="button" data-log="0">Log</button></div>
    <p class="why">${esc(whyText(T))}</p></div><div class="card pad evcard"><h3>Why this is a good bet</h3>${evBlock(T)}</div>`
    : `<div class="card pad" style="margin-top:14px;text-align:center"><h3 style="font-size:18px">No bet clears the bar</h3><p class="note" style="margin:6px auto 0;max-width:46ch">Most lines are fair most of the time. ${DEMO && !ST.local ? '' : "You'll get an alert the moment one shows up."}</p></div>`;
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
  $('#plist').innerHTML = PL.slice(1, 80).map((p, j) => {
    const i = j + 1, open = UI.open.has(p.id);
    return `<div class="row"><div class="rm"><span class="gp ${p.grade}" aria-label="Grade ${p.grade}">${p.grade}</span>
      <button class="rx" type="button" data-open="${esc(p.id)}" aria-expanded="${open}"><b>${esc(p.label)}</b><small>${p.stale ? '<span class="pill stale">Stale</span> ' : ''}${isLive(p.commence_time) ? '<span class="pill live">Live</span> ' : ''}<span class="ev">${fP(p.ev)}</span> · ${esc(shortGame(p.game))} · ${isLive(p.commence_time) ? 'now' : when(p.commence_time)}</small></button>
      <a class="pb"${href(p.link)} aria-label="Bet at ${esc(E.bookName(p.book))}"><b>${E.fAm(p.price)}</b><small>${esc(E.bookAbbr(p.book))}</small></a></div>
      ${open ? `<div class="rd"><div class="kv"><div><b class="pos">${fP(p.ev)}</b><span>Edge</span></div><div><b>${pc(p.fair_p, 1)}</b><span>Win chance</span></div><div><b>${pc(p.conf)}</b><span>Confidence</span></div><div><b>${usd(p.stake)}</b><span>Suggested bet</span></div></div>
      ${evBlock(p)}<div class="spark" data-i="${i}"><svg></svg></div>
      <div class="tka" style="display:flex;gap:8px"><a class="btn a" style="flex:1"${href(p.link)}>Bet at ${esc(E.bookName(p.book))} ${ext}</a><button class="btn g" type="button" data-log="${i}">Log</button></div></div>` : ''}</div>`;
  }).join('');
  for (const s of document.querySelectorAll('#plist .spark')) drawMovement(s);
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
const MK = [['h2h', 'Moneyline'], ['spreads', 'Spread'], ['totals', 'Total'], ['props', 'Props']];
const sortBooks = books => books.slice().sort((x, y) => (ST.cfg.my_books.includes(y) - ST.cfg.my_books.includes(x)) || (SHARP_BOOKS.indexOf(x) - SHARP_BOOKS.indexOf(y)) || E.bookName(x).localeCompare(E.bookName(y)));
function bookTable(a) {
  const books = sortBooks(a.books), mine = ST.cfg.my_books;
  return `<div class="scroll"><table class="tb"><thead><tr><th>Pick</th>${books.map(b => `<th title="${esc(E.bookName(b))}" class="${mine.includes(b) ? '' : 'off'}">${esc(E.bookAbbr(b))}</th>`).join('')}</tr></thead><tbody>${a.outs.map(o => `<tr><th scope="row">${esc(o.label)}</th>${books.map(b => `<td class="num${o.best && b === o.best.b ? ' hi' : ''}${mine.includes(b) ? '' : ' off'}">${E.fAm(a.g.L[b][o.i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const priceBtn = o => (o.best ? `<a class="pb${o.win ? '' : ' n'}"${href(o.best.link)}><b>${E.fAm(o.best.d)}</b><small>${esc(E.bookAbbr(o.best.b))}</small></a>` : '<span class="pb n"><b>—</b></span>');
const evCell = o => `<span class="evc ${o.best ? (o.win ? 'pos' : o.ev < 0 ? 'neg' : '') : ''}">${o.best ? fP(o.ev) : ''}</span>`;
function renderBoard() {
  $('#bSport').innerHTML = sportOpts();
  $('#bMkt').innerHTML = seg(MK, UI.mkt, 'mkt');
  const props = UI.mkt === 'props';
  $('#boardWrap').hidden = props; $('#propsWrap').hidden = !props;
  if (props) return renderProps();
  const cfg = ecfg();
  const gs = ST.groups.filter(g => g.market === UI.mkt && inSport(g)).sort((a, b) => Date.parse(a.event.commence_time) - Date.parse(b.event.commence_time));
  let n = 0;
  $('#games').innerHTML = gs.map(g => {
    const a = E.analyze(g, cfg), ev = g.event;
    const outs = a.outs.map(o => { if (o.win) n++; return `<div class="out"><div class="o1"><b>${esc(o.label)}</b><span>${pc(o.fair, 1)} real chance · fair ${E.fAm(1 / o.fair)}</span><i class="pbar"><i style="width:${pc(o.fair, 1)}"></i></i></div>${priceBtn(o)}${evCell(o)}</div>`; }).join('');
    const hold = a.sum === null ? '' : ` · best-price margin ${a.sum < 1 ? '<b class="pos">' + fP(a.sum - 1, 2) + '</b>' : pc(a.sum - 1, 1)}`;
    return `<article class="card game"><header class="gh"><div><h3>${esc(ev.away)} <span class="mute">@</span> ${esc(ev.home)}</h3><p>${esc(ev.sport_title)} · ${when(ev.commence_time)}</p></div>${isLive(ev.commence_time) ? '<span class="pill live">Live</span>' : ''}</header>${outs}<details class="all"><summary>Compare all ${a.books.length} books${hold}</summary>${bookTable(a)}</details></article>`;
  }).join('') || '<p class="empty">No games for this filter yet.</p>';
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
  for (const t of ['fb', 'sz', 'bo']) { $('#tool-' + t).hidden = UI.tool !== t; }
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
  renderSizer(); renderBoost();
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
    html += `<h2 class="sec" style="margin-top:8px">Account</h2><div class="card grp"><div class="li"><span>${esc(ST.user.email)}<small>${ST.isAdmin ? 'Admin' : 'Member'}</small></span><button class="btn sm g" type="button" id="signOut">Sign out</button></div></div>
    <h2 class="sec">Linked sportsbooks</h2><div class="card grp">${ST.linked.map(a => `<div class="li"><span>${esc(a.book_name || E.bookName(a.book))}<small>${a.verified === false ? 'Needs you to sign in again' : 'Syncing'}${a.synced_at ? ' · ' + esc(ago(a.synced_at)) : ''}${a.balance != null ? ' · balance ' + usd(+a.balance, 2) : ''}</small></span><span class="pill ${a.verified === false ? 'stale' : 'prop'}">${a.verified === false ? 'Fix' : 'Linked'}</span></div>`).join('')}
      <div class="li"><span>${ST.ssEnabled ? 'Link a sportsbook<small>Sign in on the secure SharpSports page. Fair Line never sees your password.</small>' : `Linking is coming soon<small>${ST.isAdmin ? 'Add your SharpSports keys to switch this on.' : 'The app owner is switching this on.'}</small>`}</span><span style="display:flex;gap:6px">${ST.ssEnabled ? `${ST.linked.length ? '<button class="btn sm g" type="button" id="ssSync">Sync</button>' : ''}<button class="btn sm a" type="button" id="ssLink">Link</button>` : ''}</span></div></div>
    <h2 class="sec">Phone alerts</h2><div class="card grp">
      <label class="li"><span>ntfy topic<small>Install the free ntfy app and subscribe to a name only you know</small></span><input id="sTopic" data-k="ntfy_topic" data-s="1" autocomplete="off" placeholder="fairline-you-7k2p" value="${esc(c.ntfy_topic || '')}"></label>
      <label class="li"><span>Alert me for</span><select data-k="alert_grade">${[['A', 'Grade A'], ['B', 'Grade A and B'], ['C', 'Every pick'], ['off', 'Nothing']].map(([k, t]) => `<option value="${k}"${c.alert_grade === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="li"><span>Sure-profit bets</span><input type="checkbox" class="sw2" data-k="alert_arbs" data-b="1"${c.alert_arbs ? ' checked' : ''}></label>
      <label class="li"><span>Stale lines<small>Grade B or better</small></span><input type="checkbox" class="sw2" data-k="alert_stale" data-b="1"${c.alert_stale ? ' checked' : ''}></label>
      <div class="li"><span>Test it</span><button class="btn sm g" type="button" id="testAlert">Send test alert</button></div></div>`;
    if (!ST.isAdmin) html += `<div class="card grp"><div class="li"><span>Subscription<small>$5/month</small></span><button class="btn sm g" type="button" id="manageSub">Manage</button></div></div>`;
    if (ST.isAdmin) html += `<h2 class="sec">Data (admin)</h2><div class="card"><div class="stats"><div><b>${p ? esc(ago(p.at)) : '—'}</b><span>Last pull</span></div><div><b>${p && p.credits_remaining != null ? Number(p.credits_remaining).toLocaleString() : '—'}</b><span>Credits left</span></div><div><b>${p ? p.events : '—'}</b><span>Games</span></div><div><b>${p ? p.picks : '—'}</b><span>Market picks</span></div></div>${p && p.note ? `<p class="note" style="margin:0 16px 12px">Note: ${esc(p.note)}</p>` : ''}<div class="btns"><button class="btn sm a" type="button" id="pullNow">Pull now</button><button class="btn sm g" type="button" id="pauseBtn">${A.paused ? 'Resume refresh' : 'Pause refresh'}</button></div></div>`;
  }
  $('#statusCard').innerHTML = html;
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
const VIEWS = ['picks', 'board', 'bets', 'tools', 'learn', 'setup'];
function route() {
  const h = location.hash.slice(1), v = VIEWS.includes(h) ? h : 'picks';
  for (const x of VIEWS) { $('#v-' + x).hidden = x !== v; const t = $('#t-' + x); if (t) t.setAttribute('aria-current', x === v ? 'page' : 'false'); }
  $('#gear').setAttribute('aria-current', v === 'setup' ? 'page' : 'false');
  if (v === 'bets') requestAnimationFrame(drawChart);
  if (v === 'learn') requestAnimationFrame(renderLearn);
  window.scrollTo(0, 0);
}
let SIM = { edge: 3, odds: '+100', n: 200, stake: 25 };
function renderLearn() {
  $('#lessons').innerHTML = L.lessonsHTML();
  const s = L.runSim(SIM);
  L.drawSim($('#simSvg'), s, SIM.n);
  $('#simOut').innerHTML = L.simSummary(s, SIM.n, SIM.stake);
}
function renderAll() { renderSrc(); renderPicks(); renderBoard(); renderBets(); renderTools(); renderLearn(); renderSetup(); }

document.addEventListener('click', async ev => {
  const t = ev.target.closest('button,input[type=checkbox]'); if (!t) return;
  const d = t.dataset;
  if (d.type) { UI.type = d.type; renderPicks(); }
  else if (d.share) { const p = ST.picks.find(x => x.id === d.share); if (p) { const tx = I.shareText(p); try { await navigator.clipboard.writeText(tx); t.textContent = 'Copied'; } catch (_) { t.textContent = 'Copy failed'; } } }
  else if (d.simrun) renderLearn();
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
  else if (t.id === 'signOut') { await sb.auth.signOut(); location.reload(); }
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
  if (DEMO) { await refresh(); showApp(); return; }
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  ({ data: { session } } = await sb.auth.getSession());
  sb.auth.onAuthStateChange((_e, s) => { session = s; });
  if (session) return boot();
  $('#src').innerHTML = '<i class="dot warn"></i>Signed out'; $('#login').hidden = false;
  let signup = false;
  const setMode = () => { $('#login h1').textContent = signup ? 'Create your account' : 'Sign in'; $('#loginForm button[type=submit]').textContent = signup ? 'Create account' : 'Sign in'; $('#lSwap').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account'; $('#lPass').autocomplete = signup ? 'new-password' : 'current-password'; };
  if (!DEMO) { $('#oauthRow').hidden = false; $('#googleBtn').addEventListener('click', async () => { const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.href.split('#')[0] } }); if (error) $('#lMsg').textContent = error.message; }); }
  $('#loginForm').insertAdjacentHTML('beforeend', '<button class="btn g" type="button" id="lSwap"></button>');
  setMode();
  $('#lSwap').addEventListener('click', () => { signup = !signup; setMode(); $('#lMsg').textContent = ''; });
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); $('#lMsg').textContent = signup ? 'Creating your account…' : 'Signing in…';
    const creds = { email: $('#lEmail').value.trim(), password: $('#lPass').value };
    const { data, error } = signup ? await sb.auth.signUp({ ...creds, options: { emailRedirectTo: location.href.split('#')[0] } }) : await sb.auth.signInWithPassword(creds);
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
start();

$('#pSort').addEventListener('change', e => { UI.sort = e.target.value; renderPicks(); });
for (const id of ['simEdge', 'simOdds', 'simN', 'simStake']) $('#' + id).addEventListener('input', () => {
  SIM = { edge: Math.max(0, +$('#simEdge').value || 0), odds: $('#simOdds').value || '+100', n: Math.min(2000, Math.max(10, +$('#simN').value || 200)), stake: Math.max(1, +$('#simStake').value || 25) };
  renderLearn();
});
