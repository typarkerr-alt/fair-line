import * as E from './engine.js';
import CONFIG from './config.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fP = (x, n = 1) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(n) + '%';
const pc = (x, n = 0) => (x * 100).toFixed(n) + '%';
const usd = (x, c = 0) => (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: c, maximumFractionDigits: c });
const when = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const isLive = t => { const x = Date.parse(t); return x <= Date.now() && x > Date.now() - 4.5 * 36e5; };
const ago = t => { const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' d ago'; };
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } } };
const ext = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>';
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800); };
const linkAttr = u => (u && /^https:\/\//.test(u) ? ` href="${esc(u)}" target="_blank" rel="noopener"` : '');

const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;
const DEFAULT_CFG = { bankroll: 1000, kelly: 0.25, cap: 0.03, min_ev: 0.01, min_conf: 0.6, devig: 'power', weighting: 'sharp', my_books: E.DEFAULT_MY_BOOKS, sharp_books: E.DEFAULT_SHARP_BOOKS, sports: ['basketball_nba', 'americanfootball_nfl', 'icehockey_nhl'], props_on: true, props_window_hours: 3, props_max_events: 6, props_minutes: 10, poll_minutes_near: 5, poll_minutes_far: 30, paused: false, alert_grade: 'A', alert_arbs: true, alert_stale: true };
const SPORTS = [['basketball_nba', 'NBA'], ['americanfootball_nfl', 'NFL'], ['icehockey_nhl', 'NHL'], ['baseball_mlb', 'MLB'], ['americanfootball_ncaaf', 'College football'], ['basketball_ncaab', 'College basketball']];
const US_BOOKS = ['draftkings', 'fanduel', 'betmgm', 'williamhill_us', 'fanatics', 'betrivers', 'espnbet', 'hardrockbet', 'hardrockbet_az', 'ballybet', 'betparx'];
const SHARP_BOOKS = ['pinnacle', 'circasports', 'novig', 'prophetx', 'lowvig', 'betonlineag'];

const ST = { cfg: { ...DEFAULT_CFG }, limits: {}, events: new Map(), quotes: [], groups: [], picks: [], arbs: [], server: new Map(), bets: [], pull: null, hist: new Map() };
const UI = { sport: 'All', type: 'all', mkt: 'h2h', propGame: '', propMkt: 'all', fbBook: '', fbAmt: 50 };
let sb = null, session = null, demo = null;

/* ---------- data ---------- */
const ecfg = () => ({ devig: ST.cfg.devig, weighting: ST.cfg.weighting, myBooks: new Set(ST.cfg.my_books), limits: ST.limits, minEv: +ST.cfg.min_ev, minConf: +ST.cfg.min_conf, bankroll: +ST.cfg.bankroll, kelly: +ST.cfg.kelly, cap: +ST.cfg.cap, now: Date.now() });
function recompute() {
  ST.groups = E.groupQuotes(ST.quotes, ST.events);
  const { picks, arbs } = E.computePicks(ST.groups, ecfg());
  if (DEMO) { ST.hist = demo.history(picks); E.markStale(picks, ST.hist, Date.now()); }
  else {
    for (const p of picks) { const s = ST.server.get(p.id); if (s && s.stale) { p.stale = true; p.move = Number(s.move); p.score *= 1.25; } }
    picks.sort((a, b) => b.score - a.score);
  }
  ST.picks = picks; ST.arbs = arbs;
}
async function q(p) { const { data, error } = await p; if (error) throw new Error(error.message || JSON.stringify(error)); return data; }
async function pageAll(build) { const out = []; for (let f = 0; ; f += 1000) { const d = await q(build(f, f + 999)); out.push(...d); if (d.length < 1000) break; } return out; }
async function loadLive() {
  const since = new Date(Date.now() - 4.5 * 36e5).toISOString();
  const [cfg, lim, evs, pk, bets, log] = await Promise.all([
    q(sb.from('settings').select('*').eq('id', 1).single()),
    q(sb.from('book_limits').select('*')),
    pageAll((f, t) => sb.from('events').select('*').gt('commence_time', since).order('commence_time').range(f, t)),
    q(sb.from('picks').select('id,stale,move').eq('active', true).eq('stale', true)),
    pageAll((f, t) => sb.from('bets').select('*').order('created_at').range(f, t)),
    q(sb.from('pull_log').select('*').order('at', { ascending: false }).limit(1)),
  ]);
  ST.cfg = { ...DEFAULT_CFG, ...cfg };
  ST.limits = Object.fromEntries(lim.map(l => [l.book, l]));
  ST.events = new Map(evs.map(e => [e.id, e]));
  ST.server = new Map(pk.map(p => [p.id, p]));
  ST.bets = bets.map(numBet);
  ST.pull = log[0] || null;
  const ids = [...ST.events.keys()], quotes = [];
  for (let i = 0; i < ids.length; i += 40) quotes.push(...await pageAll((f, t) => sb.from('prices').select('*').in('event_id', ids.slice(i, i + 40)).range(f, t)));
  ST.quotes = quotes;
  recompute();
}
const numBet = b => ({ ...b, price: +b.price, fair_p: +b.fair_p, stake: +b.stake, point: b.point === null ? null : +b.point, clv: b.clv === null || b.clv === undefined ? null : +b.clv, closing_fair: b.closing_fair == null ? null : +b.closing_fair });
async function loadDemo() {
  const m = await import('./demo.js');
  const d = m.demoData();
  demo = { history: m.demoHistory };
  ST.cfg = { ...DEFAULT_CFG, ...ls.get('fl-demo-cfg', {}) };
  ST.limits = ls.get('fl-demo-limits', {});
  ST.events = d.events; ST.quotes = d.quotes;
  ST.bets = [...ls.get('fl-demo-bets', [])];
  ST.sampleBets = m.demoBets();
  ST.pull = { at: new Date(Date.now() - 90e3).toISOString(), credits_remaining: null };
  recompute();
}
async function refresh() { try { if (DEMO) await loadDemo(); else await loadLive(); renderAll(); } catch (e) { console.error(e); toast('Could not load: ' + e.message); } }

/* ---------- writes ---------- */
async function saveCfg(patch) {
  Object.assign(ST.cfg, patch);
  if (DEMO) ls.set('fl-demo-cfg', ST.cfg);
  else { try { await q(sb.from('settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1)); } catch (e) { toast('Not saved: ' + e.message); } }
  recompute(); renderAll();
}
async function saveLimit(book, patch) {
  ST.limits[book] = { ...(ST.limits[book] || { book, status: 'open', max_stake: null }), ...patch };
  if (DEMO) ls.set('fl-demo-limits', ST.limits);
  else { try { await q(sb.from('book_limits').upsert({ ...ST.limits[book], book, updated_at: new Date().toISOString() })); } catch (e) { toast('Not saved: ' + e.message); } }
  recompute(); renderAll();
}
async function addBet(b) {
  const row = { event_id: null, sport_key: null, event_start: null, market: null, outcome: null, point: null, game: '', book: '', kind: 'normal', ...b };
  if (DEMO) { ST.bets.push({ ...row, id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), created_at: new Date().toISOString(), status: 'open', clv: null }); ls.set('fl-demo-bets', ST.bets); renderTracker(); return; }
  try { const d = await q(sb.from('bets').insert(row).select().single()); ST.bets.push(numBet(d)); renderTracker(); } catch (e) { toast('Not saved: ' + e.message); }
}
async function updateBet(id, patch) {
  const b = ST.bets.find(x => x.id === id); if (!b) return;
  Object.assign(b, patch);
  if (DEMO) ls.set('fl-demo-bets', ST.bets); else { try { await q(sb.from('bets').update(patch).eq('id', id)); } catch (e) { toast('Not saved: ' + e.message); } }
  renderTracker();
}
async function deleteBet(id) {
  ST.bets = ST.bets.filter(x => x.id !== id);
  if (DEMO) ls.set('fl-demo-bets', ST.bets); else { try { await q(sb.from('bets').delete().eq('id', id)); } catch (e) { toast('Not deleted: ' + e.message); } }
  renderTracker();
}
async function callFn(action) {
  if (DEMO) { toast('Demo mode: connect Supabase to pull live odds'); return null; }
  const r = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/pull-odds?action=${action}`, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
const logPick = p => { addBet({ event_id: p.event_id, sport_key: p.sport_key, event_start: p.commence_time, market: p.market, outcome: p.outcome, point: p.point, pick: p.label, game: p.game, book: p.book, price: p.price, fair_p: p.fair_p, stake: p.stake }); toast(`Logged ${p.label} ${E.fAm(p.price)} for ${usd(p.stake)}`); };

/* ---------- shared bits ---------- */
const sportsInData = () => ['All', ...new Set([...ST.events.values()].map(e => e.sport_title))];
const segSport = () => sportsInData().map(s => `<button type="button" data-sport="${esc(s)}" aria-pressed="${UI.sport === s}">${esc(s)}</button>`).join('');
const inSport = x => UI.sport === 'All' || (x.sport_title || (x.event && x.event.sport_title)) === UI.sport;
function renderSrc() {
  const c = $('#src');
  if (DEMO) { c.textContent = 'Demo data'; c.className = 'chip warn'; return; }
  if (!ST.pull) { c.textContent = 'No pulls yet'; c.className = 'chip warn'; return; }
  const m = (Date.now() - Date.parse(ST.pull.at)) / 6e4;
  c.textContent = ST.cfg.paused ? 'Paused' : 'Updated ' + ago(ST.pull.at);
  c.className = 'chip' + (ST.cfg.paused || m > Math.max(15, ST.cfg.poll_minutes_far * 1.5) ? ' warn' : '');
}

/* ---------- picks ---------- */
let PL = [];
function whyText(p) {
  const n = p.books;
  const ref = ST.cfg.weighting === 'pin' ? 'Pinnacle' : `${n - 1} other books${ST.cfg.weighting === 'sharp' ? ', sharp books weighted up' : ''}`;
  return `Fair chance ${pc(p.fair_p, 1)} from ${ref}, ${ST.cfg.devig === 'power' ? 'power' : ST.cfg.devig === 'mult' ? 'multiplicative' : 'additive'} de-vig. ${E.bookName(p.book)} pays ${E.fAm(p.price)}, which implies only ${pc(1 / p.price, 1)}.${p.stale ? ` The fair line has moved ${(p.move * 100).toFixed(1)} points since ${E.bookName(p.book)} last changed this price ${ago(p.changed)}, so it may move soon.` : ''}`;
}
function renderPicks() {
  if (!sportsInData().includes(UI.sport)) UI.sport = 'All';
  $('#pSport').innerHTML = segSport();
  $('#pType').innerHTML = [['all', 'All bets'], ['lines', 'Game lines'], ['props', 'Props'], ['stale', 'Stale lines']].map(([k, t]) => `<button type="button" data-type="${k}" aria-pressed="${UI.type === k}">${t}</button>`).join('');
  PL = ST.picks.filter(p => inSport(p) && (UI.type === 'all' || (UI.type === 'props' ? E.isProp(p.market) : UI.type === 'lines' ? !E.isProp(p.market) : p.stale)));
  const T = PL[0];
  if (T) {
    $('#top').innerHTML = `<span class="lab">Top pick right now</span>
    <div class="tp"><div class="grd" aria-label="Grade ${T.grade}">${T.grade}</div><h1>${esc(T.label)} <span class="num">${E.fAm(T.price)}</span></h1>
    <p>${T.stale ? '<span class="badge">Stale line</span> ' : ''}${esc(T.game)} · ${isLive(T.commence_time) ? 'Live now' : when(T.commence_time)} · ${esc(E.bookName(T.book))}</p></div>
    <div class="tnums"><div><b>${fP(T.ev)}</b><span>Expected value</span></div><div><b>${pc(T.fair_p, 1)}</b><span>Real win chance</span></div><div><b>${pc(T.conf)}</b><span>Confidence</span></div><div><b>${usd(T.stake)}</b><span>Bet this much</span></div></div>
    <div class="tacts"><a class="btn w"${linkAttr(T.link)}>Bet at ${esc(E.bookName(T.book))} ${ext}</a><button class="btn q" type="button" data-log="0">Log bet</button></div>
    <p class="why">${esc(whyText(T))}</p>`;
  } else {
    $('#top').innerHTML = `<span class="lab">Top pick right now</span><h1 style="font-size:clamp(28px,5vw,40px);margin-top:8px">No bet clears the bar</h1><p style="margin:8px 0 0;max-width:60ch">Nothing here has at least ${pc(ST.cfg.min_ev, 1)} EV and ${pc(ST.cfg.min_conf)} confidence at your books. That's normal; most lines are fair. You'll get an alert when one shows up.</p>`;
  }
  const arbs = ST.arbs.filter(inSport);
  $('#arbs').innerHTML = arbs.map(a => {
    const tot = Math.max(50, Math.round(ST.cfg.bankroll * 0.1));
    const ss = a.legs.map(l => Math.round(tot * 100 * l.share) / 100);
    const paid = ss.reduce((x, y) => x + y, 0), low = Math.min(...a.legs.map((l, i) => ss[i] * l.price));
    return `<div class="arb"><h3>Sure profit +${(a.profit * 100).toFixed(2)}%</h3><p class="note" style="margin:4px 0 0">${esc(a.label)}. Bet every side and get back at least ${usd(low, 2)} on ${usd(paid, 2)} whatever happens (<b class="pos">+${usd(low - paid, 2)}</b>). Place both quickly; these close within minutes.</p>
    <ul>${a.legs.map((l, i) => `<li><span><b>${usd(ss[i], 2)}</b> on ${esc(l.label)} <span class="num">${E.fAm(l.price)}</span></span><a class="btn g"${linkAttr(l.link)}>${esc(E.bookName(l.book))} ${ext}</a></li>`).join('')}</ul></div>`;
  }).join('');
  $('#pHead').textContent = PL.length > 1 ? `${PL.length - 1} more winner${PL.length === 2 ? '' : 's'}, best first` : '';
  $('#plist').innerHTML = PL.slice(1, 80).map((p, j) => {
    const i = j + 1;
    return `<article class="pk ${p.grade}"><div class="pkm"><div class="grd" aria-label="Grade ${p.grade}">${p.grade}</div>
    <div><h3>${esc(p.label)}<span class="num">${E.fAm(p.price)}</span></h3><p>${p.stale ? '<span class="badge stale">Stale line</span> ' : ''}${E.isProp(p.market) ? '<span class="badge prop">Prop</span> ' : ''}${esc(p.game)} · ${isLive(p.commence_time) ? '<span class="badge live">Live</span>' : when(p.commence_time)} · ${esc(E.bookName(p.book))}</p>
    <div class="sts"><span><b class="pos">${fP(p.ev)}</b> EV</span><span><b>${pc(p.fair_p, 1)}</b> win</span><span><b>${pc(p.conf)}</b> conf.</span><span><b>${usd(p.stake)}</b> stake</span></div></div>
    <div class="pa"><a class="btn g"${linkAttr(p.link)}>${esc(E.bookAbbr(p.book))} ${ext}</a><button class="btn q" type="button" data-log="${i}">Log</button></div></div>
    <details class="mv" data-i="${i}"><summary>Why, and line movement</summary><div class="mvb"><p class="note" style="margin:0 0 8px">${esc(whyText(p))}</p><div class="spark"><svg></svg></div></div></details></article>`;
  }).join('');
  const k = ST.cfg.kelly;
  $('#pNote').textContent = `Grades: A = EV of 3%+ with 80%+ confidence, B = 1.5%+ with 65%+, C = clears your minimums. Stakes use ${k === 1 ? 'full' : k === 0.5 ? 'half' : k === 0.25 ? 'quarter' : 'eighth'} Kelly on ${usd(ST.cfg.bankroll)}, capped at ${pc(ST.cfg.cap, 1)} and at each book's max bet.`;
}
async function drawMovement(det) {
  const p = PL[+det.dataset.i]; if (!p) return;
  const svg = det.querySelector('svg');
  let fair = [], book = [];
  if (DEMO) {
    const h = ST.hist.get(p.id);
    fair = h ? h.map(r => ({ t: Date.parse(r.at), v: r.fair })) : [{ t: Date.now() - 60 * 60e3, v: p.fair_all }, { t: Date.now(), v: p.fair_all }];
    book = [{ t: Date.parse(p.changed), v: 1 / p.price }];
  } else {
    svg.innerHTML = '<text x="10" y="20">Loading…</text>';
    try {
      const since = new Date(Date.now() - 12 * 36e5).toISOString();
      const fh = await q(sb.from('fair_history').select('fair,at').eq('fkey', p.id).gt('at', since).order('at'));
      const ph = await q(sb.from('price_history').select('price,at').eq('event_id', p.event_id).eq('market', p.market).eq('outcome', p.outcome).eq('book', p.book).gt('at', since).order('at'));
      fair = fh.map(r => ({ t: Date.parse(r.at), v: +r.fair }));
      book = ph.map(r => ({ t: Date.parse(r.at), v: 1 / r.price }));
    } catch (e) { svg.innerHTML = '<text x="10" y="20">Could not load history</text>'; return; }
  }
  const now = Date.now();
  fair.push({ t: now, v: p.fair_all });
  if (!book.length) book.push({ t: now - 60 * 60e3, v: 1 / p.price });
  book.push({ t: now, v: 1 / p.price });
  const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const all = [...fair, ...book], t0 = Math.min(...all.map(r => r.t)), t1 = now;
  let lo = Math.min(...all.map(r => r.v)), hi = Math.max(...all.map(r => r.v)); const pad = Math.max(0.01, (hi - lo) * 0.25); lo -= pad; hi += pad;
  const ml = 44, mr = 90, mt = 10, mb = 22;
  const x = t => ml + (W - ml - mr) * (t - t0) / Math.max(1, t1 - t0), y = v => mt + (H - mt - mb) * (hi - v) / (hi - lo);
  const step = rs => rs.map((r, i) => (i ? `H${x(r.t).toFixed(1)}V${y(r.v).toFixed(1)}` : `M${x(r.t).toFixed(1)},${y(r.v).toFixed(1)}`)).join('');
  const fl = fair[fair.length - 1], bl = book[book.length - 1];
  let yf = y(fl.v), yb = y(bl.v); if (Math.abs(yf - yb) < 16) { const m = (yf + yb) / 2, d = yf < yb ? -1 : 1; yf = m + d * 8; yb = m - d * 8; }
  svg.innerHTML = `<line x1="${ml}" x2="${W - mr}" y1="${y((lo + hi) / 2)}" y2="${y((lo + hi) / 2)}" stroke="var(--line)"/>
  <text x="${ml - 6}" y="${y(hi - pad) + 4}" text-anchor="end">${pc(hi - pad, 1)}</text><text x="${ml - 6}" y="${y(lo + pad) + 4}" text-anchor="end">${pc(lo + pad, 1)}</text>
  <text x="${ml}" y="${H - 4}">${esc(new Date(t0).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))}</text><text x="${W - mr}" y="${H - 4}" text-anchor="end">now</text>
  <path d="${step(book)}" fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="5 4"/><path d="${step(fair)}" fill="none" stroke="var(--g)" stroke-width="2.6"/>
  <text x="${W - mr + 6}" y="${yf + 4}" style="fill:var(--gd);font-weight:700">Fair ${pc(fl.v, 1)}</text><text x="${W - mr + 6}" y="${yb + 4}" style="fill:var(--ink)">${esc(E.bookAbbr(p.book))} ${pc(bl.v, 1)}</text>`;
}

/* ---------- odds board ---------- */
const MK = [['h2h', 'Moneyline'], ['spreads', 'Spread'], ['totals', 'Total']];
const sortBooks = books => books.slice().sort((x, y) => (ST.cfg.my_books.includes(y) - ST.cfg.my_books.includes(x)) || (SHARP_BOOKS.indexOf(x) - SHARP_BOOKS.indexOf(y)) || E.bookName(x).localeCompare(E.bookName(y)));
function bookTable(a) {
  const books = sortBooks(a.books), mine = ST.cfg.my_books;
  return `<div class="scroll"><table class="tb"><thead><tr><th>Pick</th>${books.map(b => `<th title="${esc(E.bookName(b))}" class="${mine.includes(b) ? '' : 'off'}">${esc(E.bookAbbr(b))}</th>`).join('')}</tr></thead><tbody>${a.outs.map(o => `<tr><th scope="row">${esc(o.label)}</th>${books.map(b => `<td class="num${o.best && b === o.best.b ? ' hi' : ''}${mine.includes(b) ? '' : ' off'}">${E.fAm(a.g.L[b][o.i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const priceBtn = o => o.best ? `<a class="price${o.win ? ' win' : ''}"${linkAttr(o.best.link)}><b>${E.fAm(o.best.d)}</b><small>${esc(E.bookAbbr(o.best.b))}${o.win ? ' · bet' : ''}</small></a>` : '<span class="price">—</span>';
function renderBoard() {
  $('#bSport').innerHTML = segSport();
  $('#bMkt').innerHTML = MK.map(([k, t]) => `<button type="button" data-mkt="${k}" aria-pressed="${UI.mkt === k}">${t}</button>`).join('');
  const cfg = ecfg();
  const gs = ST.groups.filter(g => g.market === UI.mkt && inSport(g)).sort((a, b) => Date.parse(a.event.commence_time) - Date.parse(b.event.commence_time));
  let n = 0;
  $('#games').innerHTML = gs.map(g => {
    const a = E.analyze(g, cfg), ev = g.event;
    const outs = a.outs.map((o, k) => { if (o.win) n++; return `<div class="out${k ? '' : ' first'}"><div class="o1"><b>${esc(o.label)}</b><span>${pc(o.fair, 1)} real · fair ${E.fAm(1 / o.fair)}</span><i class="pbar"><i style="width:${pc(o.fair, 1)}"></i></i></div>${priceBtn(o)}<span class="evc ${o.best ? (o.win ? 'pos' : o.ev < 0 ? 'neg' : '') : ''}">${o.best ? fP(o.ev) : ''}</span></div>`; }).join('');
    const hold = a.sum === null ? '' : ` · margin at best prices ${a.sum < 1 ? '<b class="pos">' + fP(a.sum - 1, 2) + ' (sure profit)</b>' : pc(a.sum - 1, 1)}`;
    return `<article class="game"><header class="gh"><div><h3>${esc(ev.away)} <span class="mute">at</span> ${esc(ev.home)}</h3><p>${esc(ev.sport_title)} · ${when(ev.commence_time)}</p></div>${isLive(ev.commence_time) ? '<span class="badge live">Live</span>' : ''}</header>${outs}<details class="all"><summary>All ${a.books.length} books${hold}</summary>${bookTable(a)}</details></article>`;
  }).join('') || '<p class="empty">No games for this filter yet.</p>';
  $('#bNote').textContent = `${gs.length} games · ${n} winning price${n === 1 ? '' : 's'} in green. Tap a price to open that sportsbook.`;
}

/* ---------- props ---------- */
function renderProps() {
  const pg = ST.groups.filter(g => E.isProp(g.market));
  const games = [...new Map(pg.map(g => [g.event.id, g.event])).values()].sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time));
  if (!games.find(g => g.id === UI.propGame)) UI.propGame = games[0] ? games[0].id : '';
  $('#prGame').innerHTML = games.map(g => `<option value="${esc(g.id)}"${g.id === UI.propGame ? ' selected' : ''}>${esc(g.away)} at ${esc(g.home)} · ${when(g.commence_time)}</option>`).join('') || '<option value="">No games with props yet</option>';
  const mine = pg.filter(g => g.event.id === UI.propGame);
  const mks = [...new Set(mine.map(g => g.market))];
  if (UI.propMkt !== 'all' && !mks.includes(UI.propMkt)) UI.propMkt = 'all';
  $('#prMkt').innerHTML = [['all', 'All'], ...mks.map(m => [m, E.MARKET_LABEL[m] || m])].map(([k, t]) => `<button type="button" data-pmkt="${esc(k)}" aria-pressed="${UI.propMkt === k}">${esc(t)}</button>`).join('');
  const cfg = ecfg();
  const rows = mine.filter(g => UI.propMkt === 'all' || g.market === UI.propMkt).map(g => ({ g, a: E.analyze(g, cfg) })).map(r => ({ ...r, top: Math.max(...r.a.outs.map(o => (o.best ? o.ev : -1))) })).sort((x, y) => y.top - x.top);
  let n = 0;
  $('#prList').innerHTML = rows.map(({ g, a }) => {
    const [ov, un] = a.outs; if (ov.win) n++; if (un.win) n++;
    const cell = o => `<div style="display:grid;justify-items:end;gap:2px">${priceBtn(o)}<span class="evc ${o.best ? (o.win ? 'pos' : o.ev < 0 ? 'neg' : '') : ''}" style="font-size:13px">${o.best ? 'O U'.split(' ')[o.i] + ' ' + fP(o.ev) : ''}</span></div>`;
    return `<div class="prow"><div class="o1"><b>${esc(g.desc)}</b><span>${esc(E.MARKET_LABEL[g.market] || g.market)} ${g.pt} · over ${pc(ov.fair, 0)} real · ${a.books.length} books</span></div>${cell(ov)}${cell(un)}</div>`;
  }).join('') || '<p class="empty" style="padding:16px">No props yet. Props are pulled for games starting within your window in Setup.</p>';
  $('#prNote').textContent = rows.length ? `${rows.length} player lines · ${n} winning side${n === 1 ? '' : 's'} in green, best first. Props get a wider error margin, so they need a bigger edge for the same confidence.` : '';
}

/* ---------- tracker ---------- */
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
function renderTracker() {
  const mine = ST.bets.slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const settled = mine.filter(b => b.status !== 'open');
  const useSample = !settled.length && ST.sampleBets;
  const src = useSample ? ST.sampleBets : mine;
  CUR = stats(src); const c = CUR;
  const z = c.sd ? (c.act - c.exp) / c.sd : 0;
  const clvs = src.filter(b => b.clv !== null && b.clv !== undefined && Number.isFinite(b.clv)).map(b => b.clv);
  const cm = clvs.length ? clvs.reduce((a, b) => a + b, 0) / clvs.length : null;
  const beat = clvs.length ? clvs.filter(x => x > 0).length / clvs.length : null;
  $('#tHead').textContent = useSample ? 'How a real edge plays out' : !c.n ? 'Your results' : cm !== null && clvs.length >= 20 ? (cm > 0 ? 'You are beating the closing line' : 'You are not beating the closing line yet') : c.act >= c.exp ? 'Running ahead of expected' : 'Running behind expected';
  $('#kpis').innerHTML = [[usd(c.act), 'Actual profit'], [usd(c.exp), 'Expected profit'], [(z >= 0 ? '+' : '−') + Math.abs(z).toFixed(1) + 'σ', 'Luck'], [cm === null ? '—' : fP(cm, 2), 'Average CLV'], [beat === null ? '—' : pc(beat), 'Beat the close'], [String(c.n), 'Bets settled']].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
  if (c.n && c.exp > 0) {
    const mu = c.exp / c.n, s1 = c.sd / Math.sqrt(c.n), need = Math.ceil((2 * s1 / mu) ** 2);
    const luck = Math.abs(z) < 1 ? 'normal luck' : Math.abs(z) < 2 ? (z > 0 ? 'a hot streak' : 'a cold streak') : (z > 0 ? 'an unusually hot streak' : 'an unusually cold streak');
    $('#insight').textContent = `Law of large numbers: the average edge is ${usd(mu, 2)} a bet, but one bet swings about ${usd(s1)}. Luck grows like √n and edge grows like n, so it takes about ${need.toLocaleString()} bets before expected profit clears the ±2σ band. ${useSample ? 'This sample is' : "You're"} ${c.n} bets in, running ${luck}.`;
  } else $('#insight').textContent = c.n ? 'These settled bets carry no positive expected value. Log bets from Picks so each keeps its real win chance.' : 'No settled bets yet. Log a pick, and results appear here once the game ends.';
  if (clvs.length >= 5) {
    const sd = Math.sqrt(clvs.reduce((a, x) => a + (x - cm) ** 2, 0) / (clvs.length - 1)), t = cm / (sd / Math.sqrt(clvs.length));
    $('#clvInsight').textContent = `Closing line value is the faster test. Profit needs thousands of bets to separate skill from luck; CLV needs dozens. Across ${clvs.length} bets the average is ${fP(cm, 2)}, which puts the chance your edge is real at ${E.PHI(t) > 0.99 ? 'over 99%' : 'about ' + pc(E.PHI(t))}.`;
  } else $('#clvInsight').textContent = 'Closing line value fills in automatically once each game starts: it compares your price with the final fair line.';
  $('#trNote').textContent = useSample ? 'Sample history of 150 small +EV bets. Settle your first bet and your own results replace it.' : '';
  const order = [...mine.filter(b => b.status === 'open'), ...mine.filter(b => b.status !== 'open').reverse()];
  $('#blist').innerHTML = order.length ? order.map(b => {
    const pl = E.betPL(b), ev = b.kind === 'free_bet' ? E.betEV(b) / b.stake : b.fair_p * b.price - 1;
    const clv = b.clv !== null && b.clv !== undefined && Number.isFinite(b.clv) ? ` · CLV <span class="${b.clv > 0 ? 'pos' : 'neg'}">${fP(b.clv, 1)}</span>` : '';
    return `<div class="bet"><div><b>${esc(b.pick)}</b> <span class="num">${E.fAm(b.price)}</span>${b.kind !== 'normal' ? ` <span class="badge prop">${b.kind === 'free_bet' ? 'Free bet' : 'Boost'}</span>` : ''}<small>${esc(E.bookName(b.book))}${b.game ? ' · ' + esc(b.game) : ''} · ${usd(b.stake, b.stake % 1 ? 2 : 0)} · EV ${fP(ev)}${clv}${b.auto_settled ? ' · auto-settled' : ''}</small></div>
    <div class="acts">${b.status === 'open' ? `<button type="button" data-st="won" data-id="${esc(b.id)}">Won</button><button type="button" data-st="lost" data-id="${esc(b.id)}">Lost</button><button type="button" data-st="push" data-id="${esc(b.id)}">Push</button>` : `<span class="st ${pl > 0 ? 'pos' : pl < 0 ? 'neg' : ''}">${b.status === 'push' ? 'Push' : (pl > 0 ? '+' : '') + usd(pl, 2)}</span>`}<button type="button" data-del="${esc(b.id)}" aria-label="Delete bet">✕</button></div></div>`;
  }).join('') : '<p class="empty" style="padding:8px 0">No bets yet. Tap Log on any pick. Game-line bets settle themselves from final scores; settle props here.</p>';
  drawChart();
}
const nice = r => { const e = 10 ** Math.floor(Math.log10(r || 1)); const f = r / e; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e; };
function drawChart() {
  const s = $('#chart'); const W = s.clientWidth, H = s.clientHeight; if (!W || !H) return; const P = CUR.pts;
  if (P.length < 2) { s.innerHTML = ''; return; }
  const wide = W >= 520, ml = wide ? 58 : 46, mr = wide ? 96 : 10, mt = 14, mb = 26, N = P[P.length - 1].n;
  let lo = 0, hi = 0; for (const p of P) { lo = Math.min(lo, p.a, p.e - 2 * p.s); hi = Math.max(hi, p.a, p.e + 2 * p.s); } const pad = (hi - lo) * 0.05 || 10; lo -= pad; hi += pad;
  const x = n => ml + (W - ml - mr) * n / N, y = v => mt + (H - mt - mb) * (hi - v) / (hi - lo);
  const band = k => P.map(p => x(p.n).toFixed(1) + ',' + y(p.e + k * p.s).toFixed(1)).concat(P.slice().reverse().map(p => x(p.n).toFixed(1) + ',' + y(p.e - k * p.s).toFixed(1))).join(' ');
  const line = f => P.map((p, i) => (i ? 'L' : 'M') + x(p.n).toFixed(1) + ',' + y(f(p)).toFixed(1)).join('');
  let g = ''; const st = nice((hi - lo) / (wide ? 5 : 4));
  for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) g += `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${ml - 6}" y="${y(v) + 4}" text-anchor="end">${usd(v)}</text>`;
  const sx = nice(N / (wide ? 6 : 3)); for (let n = sx; n <= N; n += sx) g += `<text x="${x(n)}" y="${H - 6}" text-anchor="middle">${n}</text>`;
  const L = P[P.length - 1]; let ya = y(L.a), ye = y(L.e); if (Math.abs(ya - ye) < 18) { const m = (ya + ye) / 2, d = ya < ye ? -1 : 1; ya = m + d * 9; ye = m - d * 9; }
  s.innerHTML = `<polygon points="${band(2)}" fill="var(--mist)"/><polygon points="${band(1)}" fill="color-mix(in srgb,var(--g) 22%,transparent)"/>${g}<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" stroke="var(--mute)"/><path d="${line(p => p.e)}" fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="6 4"/><path d="${line(p => p.a)}" fill="none" stroke="var(--g)" stroke-width="2.6" stroke-linejoin="round"/>` + (wide ? `<text x="${W - mr + 8}" y="${ya + 4}" style="fill:var(--gd);font-weight:700">${usd(L.a)} actual</text><text x="${W - mr + 8}" y="${ye + 4}" style="fill:var(--ink)">${usd(L.e)} exp.</text>` : '');
}

/* ---------- tools ---------- */
function renderTools() {
  const books = ST.cfg.my_books;
  if (!books.includes(UI.fbBook)) UI.fbBook = books[0] || '';
  $('#fbBook').innerHTML = books.map(b => `<option value="${esc(b)}"${b === UI.fbBook ? ' selected' : ''}>${esc(E.bookName(b))}</option>`).join('');
  const F = UI.fbAmt;
  const list = F > 0 && UI.fbBook ? E.freeBetConversions(ST.groups.filter(g => Date.parse(g.event.commence_time) > Date.now()), ecfg(), UI.fbBook).filter(r => r.hedge.b !== UI.fbBook).slice(0, 5) : [];
  UI.fbList = list;
  $('#fbList').innerHTML = list.map((r, i) => {
    const h = F * (r.dA - 1) / r.hedge.d, prof = F * r.conv;
    return `<div class="fb"><div class="line"><span><b class="pos">${usd(prof, 2)}</b> locked (${pc(r.conv)} of the free bet)</span><span class="mute" style="font-size:13px">${esc(r.g.event.away)} at ${esc(r.g.event.home)} · ${when(r.g.event.commence_time)}</span></div>
    <div class="line"><span>1. Free bet ${usd(F)} on <b>${esc(r.label)}</b> ${E.fAm(r.dA)}</span><a class="btn g"${linkAttr(r.link)}>${esc(E.bookName(UI.fbBook))} ${ext}</a></div>
    <div class="line"><span>2. Cash ${usd(h, 2)} on <b>${esc(r.hedgeLabel)}</b> ${E.fAm(r.hedge.d)}</span><a class="btn q"${linkAttr(r.hedge.link)}>${esc(E.bookName(r.hedge.b))} ${ext}</a></div>
    <div><button class="btn q" type="button" data-fb="${i}">Log both bets</button></div></div>`;
  }).join('') || '<p class="empty" style="padding:8px 0">No two-sided markets at this book right now.</p>';
  renderSizer(); renderBoost();
}
function renderSizer() {
  const P = E.parseAm($('#zP').value), A = E.parseAm($('#zA').value), B = E.parseAm($('#zB').value);
  if (P === null || A === null || B === null) { $('#zRes').innerHTML = '<p class="note">Enter American odds like +110 or −120 in all three boxes.</p>'; return; }
  const dv = E.devig([E.toDec(A), E.toDec(B)], ST.cfg.devig), p = dv.p[0], d = E.toDec(P), ev = p * d - 1, fk = E.kelly(p, d);
  const f = Math.min(fk * ST.cfg.kelly, ST.cfg.cap), stake = f * ST.cfg.bankroll;
  $('#zRes').innerHTML = `<span class="mute">Expected value</span><div class="big ${ev > 0 ? 'pos' : 'neg'}">${fP(ev)}</div><p style="margin:6px 0 0">${ev > 0 ? `Bet <b>${usd(stake)}</b> (${(f * 100).toFixed(2)}% of bankroll).` : 'Skip it. This price pays less than the bet is worth.'}</p>
  <div class="rows"><div><b>${E.fAm(1 / p)}</b><span>Fair odds</span></div><div><b>${usd(ev * 100, 2)}</b><span>Expected profit per $100</span></div><div><b>${(fk * 100).toFixed(2)}%</b><span>Full Kelly</span></div><div><b>${(dv.hold * 100).toFixed(2)}%</b><span>Sharp book's margin</span></div></div>
  <div class="meter"><div><span>Your price implies</span><span class="num">${pc(1 / d, 1)}</span></div><i><b style="width:${pc(Math.min(1, 1 / d), 1)}"></b></i></div>
  <div class="meter f"><div><span>Real win chance</span><span class="num">${pc(p, 1)}</span></div><i><b style="width:${pc(p, 1)}"></b></i></div>`;
}
function renderBoost() {
  const O = E.parseAm($('#bO').value), b = parseFloat($('#bPct').value) / 100, A = E.parseAm($('#bA').value), B = E.parseAm($('#bB').value), mx = parseFloat($('#bMax').value) || 0;
  if (O === null || !(b >= 0) || A === null || B === null) { $('#bRes').innerHTML = '<p class="note">Fill in the odds, the boost and the sharp line.</p>'; return; }
  const p = E.devig([E.toDec(A), E.toDec(B)], ST.cfg.devig).p[0], d = E.boosted(E.toDec(O), b), ev = p * d - 1;
  const k = Math.min(E.kelly(p, d) * ST.cfg.kelly, ST.cfg.cap) * ST.cfg.bankroll, stake = mx > 0 ? Math.min(mx, k) : k;
  $('#bRes').innerHTML = `<span class="mute">Boosted odds ${E.fAm(d)}</span><div class="big ${ev > 0 ? 'pos' : 'neg'}">${fP(ev)}</div><p style="margin:6px 0 0">${ev > 0 ? `Take it. Bet <b>${usd(stake)}</b>${mx > 0 && k > mx ? ', the boost max' : ''}; expected profit ${usd(stake * ev, 2)}.` : `Skip it. Even boosted, it pays less than the ${pc(p, 1)} real chance is worth.`}</p>`;
}

/* ---------- setup ---------- */
function estCredits(c) {
  const books = new Set([...c.my_books, ...c.sharp_books]).size, reg = Math.max(1, Math.ceil(books / 10));
  const perPull = c.sports.length * 3 * reg;
  const pulls = 6 * 60 / c.poll_minutes_near + 18 * 60 / c.poll_minutes_far;
  const lines = pulls * perPull * 30;
  const propMk = c.sports.reduce((a, s) => a + ((E.PROP_MARKETS[s] || []).length), 0) / Math.max(1, c.sports.length);
  const props = c.props_on ? 10 * (c.props_window_hours * 60 / c.props_minutes) * propMk * 30 : 0;
  return { lines: Math.round(lines), props: Math.round(props), total: Math.round(lines + props + 400) };
}
function renderSetup() {
  const c = ST.cfg;
  const sc = $('#statusCard');
  if (DEMO) sc.innerHTML = `<h2>Demo mode</h2><p style="margin:0">You're looking at sample odds. Follow the README to connect your Supabase project; then odds refresh on their own and alerts reach your phone.</p>`;
  else {
    const p = ST.pull;
    sc.innerHTML = `<h2>Live data</h2><div class="stat"><div><b>${p ? esc(ago(p.at)) : '—'}</b><span>Last pull</span></div><div><b>${p && p.credits_remaining !== null ? Number(p.credits_remaining).toLocaleString() : '—'}</b><span>API credits left</span></div><div><b>${p ? p.events : '—'}</b><span>Games tracked</span></div><div><b>${ST.picks.length}</b><span>Picks now</span></div></div>
    ${p && p.note ? `<p class="note" style="margin:0">Last pull note: ${esc(p.note)}</p>` : ''}
    <div class="btns"><button class="btn g" type="button" id="pullNow">Pull now</button><button class="btn q" type="button" id="testAlert">Send test alert</button><button class="btn q" type="button" id="pauseBtn">${c.paused ? 'Resume auto-refresh' : 'Pause auto-refresh'}</button><button class="btn q" type="button" id="signOut">Sign out</button></div>`;
  }
  const lim = b => ST.limits[b] || { status: 'open', max_stake: null };
  $('#sBooks').innerHTML = US_BOOKS.map(b => `<div class="bk"><label><input type="checkbox" data-mybook="${b}"${c.my_books.includes(b) ? ' checked' : ''}>${esc(E.bookName(b))}</label>
    <select data-limst="${b}" aria-label="${esc(E.bookName(b))} account status">${['open', 'limited', 'closed'].map(s => `<option value="${s}"${lim(b).status === s ? ' selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select>
    <input data-limmax="${b}" inputmode="decimal" placeholder="Max $" aria-label="${esc(E.bookName(b))} max bet" value="${lim(b).max_stake ?? ''}"></div>`).join('');
  $('#sSharp').innerHTML = SHARP_BOOKS.map(b => `<label><input type="checkbox" data-sharp="${b}"${c.sharp_books.includes(b) ? ' checked' : ''}>${esc(E.bookName(b))}</label>`).join('');
  $('#sSports').innerHTML = SPORTS.map(([k, t]) => `<label><input type="checkbox" data-sportk="${k}"${c.sports.includes(k) ? ' checked' : ''}>${t}</label>`).join('');
  for (const el of document.querySelectorAll('#v-setup [data-k]')) {
    const v = c[el.dataset.k];
    if (el.dataset.b) el.checked = !!v; else if (el.dataset.pct) el.value = +(v * 100).toFixed(2); else el.value = String(v);
  }
  const e = estCredits(c);
  const plan = e.total <= 500 ? 'the free plan' : e.total <= 20000 ? 'the $30 plan (20K)' : e.total <= 100000 ? 'the $59 plan (100K)' : 'the $119 plan (5M)';
  $('#credits').innerHTML = `<b>About ${e.total.toLocaleString()} API credits a month</b><p class="note" style="margin:4px 0 0">${e.lines.toLocaleString()} for game lines, ${e.props.toLocaleString()} for props, plus scores. That fits ${plan}. Estimate assumes 6 busy hours a day and about 10 games a day with props.</p>`;
}

/* ---------- routing and events ---------- */
const VIEWS = ['picks', 'board', 'props', 'tracker', 'tools', 'setup'];
function route() {
  const h = location.hash.slice(1), v = VIEWS.includes(h) ? h : 'picks';
  for (const x of VIEWS) { $('#v-' + x).hidden = x !== v; $('#t-' + x).setAttribute('aria-current', x === v ? 'page' : 'false'); }
  if (v === 'tracker') requestAnimationFrame(drawChart);
  window.scrollTo(0, 0);
}
function renderAll() { renderSrc(); renderPicks(); renderBoard(); renderProps(); renderTracker(); renderTools(); renderSetup(); }

document.addEventListener('click', async ev => {
  const t = ev.target.closest('button,input[type=checkbox]'); if (!t) return;
  const d = t.dataset;
  if (d.sport) { UI.sport = d.sport; renderPicks(); renderBoard(); }
  else if (d.type) { UI.type = d.type; renderPicks(); }
  else if (d.mkt) { UI.mkt = d.mkt; renderBoard(); }
  else if (d.pmkt) { UI.propMkt = d.pmkt; renderProps(); }
  else if (d.log) { const p = PL[+d.log]; if (p) logPick(p); }
  else if (d.st) updateBet(d.id, { status: d.st, settled_at: new Date().toISOString() });
  else if (d.del) deleteBet(d.del);
  else if (d.fb) {
    const r = UI.fbList[+d.fb]; if (!r) return; const F = UI.fbAmt, g = r.g, ev2 = g.event;
    const base = { event_id: ev2.id, sport_key: ev2.sport_key, event_start: ev2.commence_time, market: g.market, game: ev2.away + ' at ' + ev2.home };
    const a = E.analyze(g, ecfg());
    addBet({ ...base, outcome: g.outcomes[r.i].key, point: g.outcomes[r.i].point, pick: r.label, book: UI.fbBook, price: r.dA, fair_p: a.outs[r.i].fair, stake: F, kind: 'free_bet' });
    addBet({ ...base, outcome: g.outcomes[1 - r.i].key, point: g.outcomes[1 - r.i].point, pick: r.hedgeLabel, book: r.hedge.b, price: r.hedge.d, fair_p: a.outs[1 - r.i].fair, stake: Math.round(F * (r.dA - 1) / r.hedge.d * 100) / 100 });
    toast('Logged the free bet and the hedge');
  }
  else if (d.mybook) saveCfg({ my_books: t.checked ? [...new Set([...ST.cfg.my_books, d.mybook])] : ST.cfg.my_books.filter(b => b !== d.mybook) });
  else if (d.sharp) saveCfg({ sharp_books: t.checked ? [...new Set([...ST.cfg.sharp_books, d.sharp])] : ST.cfg.sharp_books.filter(b => b !== d.sharp) });
  else if (d.sportk) saveCfg({ sports: t.checked ? [...new Set([...ST.cfg.sports, d.sportk])] : ST.cfg.sports.filter(b => b !== d.sportk) });
  else if (t.id === 'pullNow') { t.disabled = true; t.textContent = 'Pulling…'; try { const r = await callFn('pull'); toast(r ? `Pulled ${r.events} games, ${r.picks} picks, used ${r.credits_used} credits` : ''); await refresh(); } catch (e) { toast('Pull failed: ' + e.message); t.disabled = false; t.textContent = 'Pull now'; } }
  else if (t.id === 'testAlert') { try { const r = await callFn('test-alert'); if (r) toast(r.sent ? 'Test alert sent. Check your phone.' : 'Not sent: ' + r.reason); } catch (e) { toast('Failed: ' + e.message); } }
  else if (t.id === 'pauseBtn') saveCfg({ paused: !ST.cfg.paused });
  else if (t.id === 'signOut') { await sb.auth.signOut(); location.reload(); }
});
document.addEventListener('toggle', ev => { const det = ev.target; if (det.matches && det.matches('details.mv') && det.open) drawMovement(det); }, true);
$('#v-setup').addEventListener('change', ev => {
  const el = ev.target, d = el.dataset;
  if (d.limst) return saveLimit(d.limst, { status: el.value });
  if (d.limmax) { const v = parseFloat(el.value); return saveLimit(d.limmax, { max_stake: v > 0 ? v : null }); }
  if (!d.k) return;
  let v = el.value;
  if (d.b) v = el.checked; else if (d.pct) { v = parseFloat(v) / 100; if (!(v >= 0)) return toast('Enter a number'); } else if (d.n) { v = parseFloat(v); if (!(v > 0)) return toast('Enter a number above 0'); }
  saveCfg({ [d.k]: v });
});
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
$('#aBook').innerHTML = [...US_BOOKS, ...SHARP_BOOKS].map(b => `<option value="${b}">${esc(E.bookName(b))}</option>`).join('');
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
  if (!session) {
    $('#src').textContent = 'Signed out'; $('#login').hidden = false;
    $('#loginForm').addEventListener('submit', async e => {
      e.preventDefault(); $('#lMsg').textContent = 'Signing in…';
      const { data, error } = await sb.auth.signInWithPassword({ email: $('#lEmail').value.trim(), password: $('#lPass').value });
      if (error) { $('#lMsg').textContent = error.message; return; }
      session = data.session; await boot();
    });
    return;
  }
  await boot();
}
async function boot() {
  await refresh(); showApp();
  let tmr = null; const soon = () => { clearTimeout(tmr); tmr = setTimeout(refresh, 1500); };
  sb.channel('fairline').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pull_log' }, soon).on('postgres_changes', { event: '*', schema: 'public', table: 'bets' }, soon).subscribe();
  setInterval(refresh, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
setInterval(renderSrc, 30e3);
start();
