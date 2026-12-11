// Fair Line engine — shared by the Supabase function and the web app.
// Plain JavaScript with no dependencies, so the same file runs in Deno and the browser.
// Keep web/engine.js identical to this file.

/* ---------- books ---------- */
// key: [name, short label, homepage]
export const BOOKS = {
  draftkings: ['DraftKings', 'DK', 'https://sportsbook.draftkings.com'],
  fanduel: ['FanDuel', 'FD', 'https://sportsbook.fanduel.com'],
  betmgm: ['BetMGM', 'MGM', 'https://sports.betmgm.com'],
  williamhill_us: ['Caesars', 'CZR', 'https://sportsbook.caesars.com'],
  fanatics: ['Fanatics', 'FAN', 'https://sportsbook.fanatics.com'],
  betrivers: ['BetRivers', 'BR', 'https://www.betrivers.com'],
  espnbet: ['theScore Bet', 'SCR', 'https://thescore.bet'],
  hardrockbet: ['Hard Rock Bet', 'HR', 'https://www.hardrock.bet'],
  hardrockbet_az: ['Hard Rock Bet AZ', 'HRAZ', 'https://www.hardrock.bet'],
  ballybet: ['Bally Bet', 'BALY', 'https://play.ballybet.com'],
  betparx: ['betPARX', 'PARX', 'https://www.betparx.com'],
  pinnacle: ['Pinnacle', 'PIN', 'https://www.pinnacle.com'],
  circasports: ['Circa Sports', 'CIRC', 'https://www.circasports.com'],
  lowvig: ['LowVig.ag', 'LV', 'https://www.lowvig.ag'],
  betonlineag: ['BetOnline', 'BOL', 'https://www.betonline.ag'],
  novig: ['Novig', 'NOVG', 'https://www.novig.us'],
  prophetx: ['ProphetX', 'PX', 'https://www.prophetx.co'],
  kalshi: ['Kalshi', 'KLSH', 'https://kalshi.com'],
};
// How much each book counts toward the fair line. Unlisted books count 1.
export const SHARP_W = { pinnacle: 4, circasports: 3, novig: 3, prophetx: 2, kalshi: 2, lowvig: 2, betonlineag: 2 };
export const DEFAULT_BOOKS = ['draftkings', 'fanduel', 'betmgm', 'williamhill_us', 'fanatics', 'betrivers', 'espnbet', 'hardrockbet', 'ballybet', 'betparx'];
export const DEFAULT_MY_BOOKS = ['draftkings', 'fanduel', 'betmgm', 'williamhill_us', 'fanatics', 'betrivers', 'espnbet', 'hardrockbet'];
export const DEFAULT_SHARP_BOOKS = ['pinnacle', 'circasports', 'lowvig', 'betonlineag', 'novig'];
export const bookName = k => (BOOKS[k] && BOOKS[k][0]) || k;
export const bookAbbr = k => (BOOKS[k] && BOOKS[k][1]) || String(k).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
export const bookHome = k => (BOOKS[k] && BOOKS[k][2]) || null;

/* ---------- markets ---------- */
export const MAIN_MARKETS = ['h2h', 'spreads', 'totals'];
export const PROP_MARKETS = {
  basketball_nba: ['player_points', 'player_rebounds', 'player_assists', 'player_threes'],
  basketball_ncaab: ['player_points', 'player_rebounds'],
  americanfootball_nfl: ['player_pass_yds', 'player_rush_yds', 'player_reception_yds', 'player_receptions'],
  americanfootball_ncaaf: ['player_pass_yds', 'player_rush_yds'],
  icehockey_nhl: ['player_points', 'player_shots_on_goal'],
  baseball_mlb: ['batter_total_bases', 'pitcher_strikeouts'],
};
export const MARKET_LABEL = {
  h2h: 'Moneyline', spreads: 'Spread', totals: 'Total',
  player_points: 'pts', player_rebounds: 'reb', player_assists: 'ast', player_threes: '3PM',
  player_pass_yds: 'pass yds', player_rush_yds: 'rush yds', player_reception_yds: 'rec yds', player_receptions: 'rec',
  player_shots_on_goal: 'SOG', batter_total_bases: 'TB', pitcher_strikeouts: 'K',
};
export const isProp = m => !MAIN_MARKETS.includes(m);

/* ---------- odds formats ---------- */
export const toDec = a => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
export const toAm = d => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
// Display format for odds: 'am' (American, default), 'dec' (decimal) or 'frac' (fractional). Inputs and storage stay decimal.
let ODDS_FMT = 'am';
export const setOddsFormat = f => { ODDS_FMT = f === 'dec' || f === 'frac' ? f : 'am'; };
const frac = d => {
  const x = d - 1; let best = [Math.round(x), 1], err = Infinity;
  for (const den of [1, 2, 3, 4, 5, 6, 8, 10, 11, 13, 20]) { const n = Math.round(x * den), e = Math.abs(n / den - x); if (n > 0 && e < err - 1e-9) { err = e; best = [n, den]; } }
  const g = (a, b) => (b ? g(b, a % b) : a), k = g(best[0], best[1]);
  return best[0] / k + '/' + best[1] / k;
};
export const fAm = d => {
  if (ODDS_FMT === 'dec') return d.toFixed(2);
  if (ODDS_FMT === 'frac') return frac(d);
  const a = toAm(d); return (a > 0 ? '+' : '') + a;
};
export const fPt = p => (p > 0 ? '+' + p : String(p));
export const parseAm = v => { const n = parseFloat(String(v).replace(/[^\d.+-]/g, '')); return Number.isFinite(n) && Math.abs(n) >= 100 ? n : null; };
export const short = n => String(n).split(' ').pop();

/* ---------- The Odds API v4 -> flat quotes ---------- */
const safeLink = x => { const u = x && (x.link || x.url); return typeof u === 'string' && u.startsWith('https://') ? u : null; };
// One quote = one book's price on one outcome. outcome key = "Player|Over" for props, the outcome name otherwise.
export function normalize(apiEvents, at) {
  const events = [], quotes = [];
  for (const e of apiEvents || []) {
    if (!e || !e.id) continue;
    events.push({ id: String(e.id), sport_key: String(e.sport_key || ''), sport_title: String(e.sport_title || e.sport_key || ''), home: String(e.home_team || ''), away: String(e.away_team || ''), commence_time: e.commence_time });
    for (const b of e.bookmakers || []) {
      const bl = safeLink(b);
      for (const m of b.markets || []) {
        const ml = safeLink(m) || bl;
        for (const o of m.outcomes || []) {
          const price = Number(o.price);
          if (!(price > 1)) continue;
          const desc = o.description ? String(o.description) : null;
          quotes.push({ event_id: String(e.id), market: String(m.key), outcome: (desc ? desc + '|' : '') + String(o.name), name: String(o.name), desc, point: Number.isFinite(o.point) ? Number(o.point) : null, book: String(b.key), price, link: safeLink(o) || ml || null, seen_at: at });
        }
      }
    }
  }
  return { events, quotes };
}
// Rows read back from the prices table carry outcome but not name/desc: split them again.
export function hydrate(q) {
  if (q.name) return q;
  const i = String(q.outcome).lastIndexOf('|');
  return { ...q, desc: i >= 0 ? q.outcome.slice(0, i) : null, name: i >= 0 ? q.outcome.slice(i + 1) : q.outcome, point: q.point === null || q.point === undefined ? null : Number(q.point), price: Number(q.price) };
}

/* ---------- group quotes into comparable markets ---------- */
const mode = a => { const c = {}; let best = null; for (const x of a) if (Number.isFinite(x)) { c[x] = (c[x] || 0) + 1; if (best === null || c[x] > c[best]) best = x; } return best; };
export function label(ev, m, desc, o) {
  if (m === 'h2h') return o.name === 'Draw' ? 'Draw' : short(o.name) + ' ML';
  if (m === 'spreads') return short(o.name) + ' ' + fPt(o.point);
  if (m === 'totals') return o.name + ' ' + o.point;
  return desc + ' ' + o.name + ' ' + o.point + ' ' + (MARKET_LABEL[m] || m);
}
// Every book in a group quotes the same line (the most common one), so prices compare like for like.
export function groupQuotes(quotes, evMap) {
  const by = new Map();
  for (const raw of quotes) {
    const q = hydrate(raw);
    const ev = evMap.get(q.event_id);
    if (!ev) continue;
    const gk = q.event_id + '|' + q.market + (q.desc ? '|' + q.desc : '');
    let g = by.get(gk);
    if (!g) { g = { key: gk, event: ev, market: q.market, desc: q.desc, rows: [] }; by.set(gk, g); }
    g.rows.push(q);
  }
  const out = [];
  for (const g of by.values()) { const r = buildGroup(g); if (r) out.push(r); }
  return out;
}
function buildGroup(g) {
  const { event: ev, market: m, rows } = g;
  let names, pt = null, ok;
  if (m === 'h2h') { names = [ev.away, ev.home]; if (rows.some(r => r.name === 'Draw')) names.push('Draw'); ok = () => true; }
  else if (m === 'spreads') { pt = mode(rows.filter(r => r.name === ev.home).map(r => r.point)); names = [ev.away, ev.home]; ok = r => r.point === (r.name === ev.home ? pt : -pt); }
  else { names = ['Over', 'Under']; pt = mode(rows.filter(r => r.name === 'Over').map(r => r.point)); ok = r => r.point === pt; }
  if (m !== 'h2h' && pt === null) return null;
  const byBook = {};
  for (const r of rows) { if (!names.includes(r.name) || !ok(r)) continue; (byBook[r.book] = byBook[r.book] || {})[r.name] = r; }
  const L = {}, K = {}, C = {};
  for (const b in byBook) {
    const rs = names.map(n => byBook[b][n]);
    if (rs.every(Boolean)) { L[b] = rs.map(r => r.price); K[b] = rs.map(r => r.link || null); C[b] = rs.map(r => r.changed_at || r.seen_at || null); }
  }
  if (Object.keys(L).length < 2) return null;
  const outcomes = names.map((n, i) => ({ name: n, point: m === 'spreads' ? (i === 1 ? pt : -pt) : pt, key: (g.desc ? g.desc + '|' : '') + n }));
  return { key: g.key, event: ev, market: m, desc: g.desc, pt, outcomes, L, K, C, labels: outcomes.map(o => label(ev, m, g.desc, o)) };
}

/* ---------- probability math ---------- */
// Remove the book's margin. Power method solves sum(q_i^k) = 1, which puts more of the margin on longshots.
export function devig(prices, method = 'power') {
  const q = prices.map(d => 1 / d);
  const s = q.reduce((a, b) => a + b, 0);
  let p;
  if (method === 'mult' || s <= 1) p = q.map(x => x / s);
  else if (method === 'add') { p = q.map(x => Math.max(0.001, x - (s - 1) / q.length)); const t = p.reduce((a, b) => a + b, 0); p = p.map(x => x / t); }
  else {
    let lo = 1, hi = 30;
    for (let j = 0; j < 60; j++) { const k = (lo + hi) / 2; if (q.reduce((a, x) => a + x ** k, 0) > 1) lo = k; else hi = k; }
    p = q.map(x => x ** lo); const t = p.reduce((a, b) => a + b, 0); p = p.map(x => x / t);
  }
  return { p, hold: s - 1 };
}
const NOSHARP_SE = 0.012, FEW_SE = 0.008;
const weightOf = (b, mode) => (mode === 'equal' ? 1 : SHARP_W[b] || 1);
// Fair chance of outcome i from every book except `excl`.
// se = how unsure that number is: spread between books, plus a floor because even sharp lines miss.
export function fairOf(dv, i, excl, mode = 'sharp', base = 0.015) {
  let bs = Object.keys(dv).filter(b => b !== excl);
  if (mode === 'pin' && dv.pinnacle && excl !== 'pinnacle') bs = ['pinnacle'];
  if (!bs.length) return null;
  let sw = 0, sw2 = 0, m = 0;
  for (const b of bs) { const w = weightOf(b, mode); sw += w; sw2 += w * w; m += w * dv[b][i]; }
  m /= sw;
  let v = 0;
  for (const b of bs) v += weightOf(b, mode) * (dv[b][i] - m) ** 2;
  v /= sw;
  let se2 = v / ((sw * sw) / sw2) + base * base;
  // Honest uncertainty: with no sharp book in the reference, or only one or two books, the spread between books says
  // little (they share blind spots), so widen the error bar instead of trusting a lucky-looking consensus.
  const sharp = bs.some(b => (SHARP_W[b] || 0) >= 2);
  if (!sharp) se2 += NOSHARP_SE ** 2;
  if (bs.length < 3) se2 += (FEW_SE * (3 - bs.length)) ** 2;
  return { p: m, se: Math.sqrt(se2), n: bs.length, sharp };
}
// Standard normal CDF.
export const PHI = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
export const kelly = (p, d) => { const b = d - 1; return Math.max(0, (b * p - (1 - p)) / b); };
export const gradeOf = (ev, c) => (ev >= 0.03 && c >= 0.8 ? 'A' : ev >= 0.015 && c >= 0.65 ? 'B' : 'C');
export const GRADE_RANK = { A: 3, B: 2, C: 1 };
export function stakeFor(p, d, cfg, book) {
  let s = Math.min(kelly(p, d) * cfg.kelly, cfg.cap) * cfg.bankroll;
  const lim = cfg.limits && cfg.limits[book] && Number(cfg.limits[book].max_stake);
  if (lim > 0) s = Math.min(s, lim);
  return Math.max(1, Math.round(s));
}
const usable = (cfg, b) => cfg.myBooks.has(b) && !(cfg.limits && cfg.limits[b] && cfg.limits[b].status === 'closed');

/* cfg: {devig, weighting, myBooks:Set, limits:{book:{status,max_stake}}, minEv, minConf, bankroll, kelly, cap, now} */
export function analyze(g, cfg) {
  const books = Object.keys(g.L);
  const dv = {};
  for (const b of books) dv[b] = devig(g.L[b], cfg.devig).p;
  const base = isProp(g.market) ? 0.025 : 0.015; // props are priced less carefully, so trust their fair line less
  const mine = books.filter(b => usable(cfg, b));
  const outs = g.outcomes.map((oc, i) => {
    const all = fairOf(dv, i, null, cfg.weighting, base);
    let best = null;
    for (const b of mine) { const d = g.L[b][i]; if (!best || d > best.d) best = { b, d, link: g.K[b][i] || bookHome(b), changed: g.C[b][i] }; }
    const o = { i, key: oc.key, label: g.labels[i], point: oc.point, fair: all.p, best };
    if (best) {
      const f = fairOf(dv, i, best.b, cfg.weighting, base) || all;
      o.p = f.p; o.se = f.se; o.n = f.n;
      o.ev = f.p * best.d - 1;
      o.conf = PHI(o.ev / (best.d * f.se));
      o.win = o.ev >= cfg.minEv && o.conf >= cfg.minConf;
      o.grade = gradeOf(o.ev, o.conf);
      // Tested on simulated markets: with a sharp book in the reference the grades hold up (true value at or above the claim).
      // With only soft books, a thin reference over-sells itself, so the best grade is capped by how many books agree.
      o.sharp = f.sharp;
      if (!f.sharp) { const cap = f.n < 4 ? 'C' : f.n < 6 ? 'B' : 'A'; if (GRADE_RANK[o.grade] > GRADE_RANK[cap]) o.grade = cap; }
      o.stake = stakeFor(Math.max(0, o.p - 0.5 * o.se), best.d, cfg, best.b); // size on a cautious win chance, half an error bar lower
    }
    return o;
  });
  const sum = outs.every(o => o.best) ? outs.reduce((a, o) => a + 1 / o.best.d, 0) : null;
  return { g, outs, books, dv, sum, arb: sum !== null && sum < 1 ? 1 / sum - 1 : 0 };
}
export const fairKey = (eventId, market, outcomeKey) => eventId + '|' + market + '|' + outcomeKey;

export function computePicks(groups, cfg) {
  const picks = [], arbs = [], fairs = [];
  for (const g of groups) {
    const a = analyze(g, cfg);
    const ev = g.event;
    const game = ev.away + ' at ' + ev.home;
    for (const o of a.outs) {
      const id = fairKey(ev.id, g.market, o.key);
      fairs.push({ fkey: id, event_id: ev.id, fair: o.fair });
      if (!o.best || !o.win) continue;
      picks.push({ id, kind: 'ev', event_id: ev.id, sport_key: ev.sport_key, sport_title: ev.sport_title, market: g.market, outcome: o.key, point: o.point, label: o.label, game, commence_time: ev.commence_time, book: o.best.b, price: o.best.d, link: o.best.link, changed: o.best.changed, fair_p: o.p, fair_all: o.fair, se: o.se, ev: o.ev, conf: o.conf, grade: o.grade, stake: o.stake, books: a.books.length, stale: false, move: 0, score: o.ev * o.conf });
    }
    if (a.arb > 0 && a.arb < 0.12) { // bigger "arbs" are almost always a bad price in the feed
      arbs.push({ id: 'arb|' + g.key, kind: 'arb', event_id: ev.id, sport_key: ev.sport_key, sport_title: ev.sport_title, market: g.market, game, label: (isProp(g.market) ? g.desc + ' ' + (MARKET_LABEL[g.market] || g.market) : MARKET_LABEL[g.market]) + ' · ' + game, commence_time: ev.commence_time, profit: a.arb, legs: a.outs.map(o => ({ label: o.label, outcome: o.key, point: o.point, book: o.best.b, price: o.best.d, link: o.best.link, share: 1 / o.best.d / a.sum })) });
    }
  }
  picks.sort((x, y) => y.score - x.score);
  arbs.sort((x, y) => y.profit - x.profit);
  return { picks, arbs, fairs };
}
// A stale line: the fair price has moved our way since this book last changed its price.
// hist: Map(fkey -> [{fair, at}] oldest first)
export function markStale(picks, hist, now, minMove = 0.012) {
  for (const p of picks) {
    const h = hist.get(p.id);
    if (!h || !p.changed) continue;
    const ch = Date.parse(p.changed);
    if (!(now - ch >= 5 * 60e3)) continue;
    let then = null;
    for (const r of h) { if (Date.parse(r.at) <= ch) then = Number(r.fair); else break; }
    if (then === null) continue;
    const move = p.fair_all - then;
    if (move >= minMove) { p.stale = true; p.move = move; p.score *= 1.25; }
  }
  picks.sort((x, y) => y.score - x.score);
  return picks;
}

/* ---------- free bets and boosts ---------- */
// Free bet: you keep only the winnings. Bet it at fbBook, hedge the other side with cash at your best book.
// Locked profit = F × (dA−1)(dB−1)/dB.
export function freeBetConversions(groups, cfg, fbBook) {
  const r = [];
  for (const g of groups) {
    if (g.outcomes.length !== 2 || !g.L[fbBook]) continue;
    const mine = Object.keys(g.L).filter(b => usable(cfg, b));
    for (let i = 0; i < 2; i++) {
      const dA = g.L[fbBook][i];
      let best = null;
      for (const b of mine) { const d = g.L[b][1 - i]; if (!best || d > best.d) best = { b, d, link: g.K[b][1 - i] || bookHome(b) }; }
      if (!best) continue;
      r.push({ g, i, label: g.labels[i], hedgeLabel: g.labels[1 - i], dA, link: g.K[fbBook][i] || bookHome(fbBook), hedge: best, conv: (dA - 1) * (best.d - 1) / best.d });
    }
  }
  return r.sort((a, b) => b.conv - a.conv);
}
export const boosted = (d, boost) => 1 + (d - 1) * (1 + boost);

/* ---------- settlement and closing line value ---------- */
// scoreEvent: one item from /v4/sports/{sport}/scores
export function settle(bet, scoreEvent) {
  const ev = scoreEvent;
  if (!ev || !ev.completed || !Array.isArray(ev.scores)) return null;
  const s = {};
  for (const x of ev.scores) s[x.name] = Number(x.score);
  const h = s[ev.home_team], a = s[ev.away_team];
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  const name = bet.outcome;
  if (bet.market === 'h2h') {
    if (name === 'Draw') return h === a ? 'won' : 'lost';
    if (h === a) return bet.sport_key && String(bet.sport_key).startsWith('soccer') ? 'lost' : 'push'; // a soccer draw loses a team bet
    return (name === ev.home_team ? h > a : a > h) ? 'won' : 'lost';
  }
  if (bet.market === 'spreads') {
    const mine = name === ev.home_team ? h : a, opp = name === ev.home_team ? a : h;
    const v = mine + Number(bet.point) - opp;
    return v > 0 ? 'won' : v < 0 ? 'lost' : 'push';
  }
  if (bet.market === 'totals') {
    const t = h + a - Number(bet.point);
    if (t === 0) return 'push';
    return (name === 'Over') === (t > 0) ? 'won' : 'lost';
  }
  return null;
}
// CLV: what your price was worth against the closing fair line. Positive = you beat the close.
export const clvOf = (price, closingFair) => price * closingFair - 1;

/* ---------- bet results ---------- */
export function betPL(b) {
  if (b.pl !== null && b.pl !== undefined && b.status !== 'open') return Number(b.pl); // the sportsbook's own number, when synced
  const free = b.kind === 'free_bet';
  if (b.status === 'won') return b.stake * (b.price - 1);
  if (b.status === 'lost') return free ? 0 : -b.stake;
  return 0;
}
export function betEV(b) { return b.kind === 'free_bet' ? b.fair_p * b.stake * (b.price - 1) : b.stake * (b.fair_p * b.price - 1); }
export function betVar(b) { const win = b.stake * (b.price - 1), lose = b.kind === 'free_bet' ? 0 : -b.stake; return b.fair_p * (1 - b.fair_p) * (win - lose) ** 2; }

/* ---------- linked sportsbooks (SharpSports BetSync) ---------- */
// Match a sportsbook's display name to our book key ("BetMGM" -> betmgm, "Caesars Sportsbook" -> williamhill_us).
export function bookKeyFromName(name) {
  const n = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!n) return null;
  for (const [k, v] of Object.entries(BOOKS)) {
    const m = v[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (n === m || n.startsWith(m) || m.startsWith(n)) return k;
  }
  if (n.includes('caesars') || n.includes('williamhill')) return 'williamhill_us';
  if (n.includes('espn') || n.includes('thescore')) return 'espnbet';
  if (n.includes('hardrock')) return 'hardrockbet';
  return null;
}
const SLIP_OUTCOME = { win: 'won', halfwin: 'won', loss: 'lost', halfloss: 'lost', push: 'push', void: 'push', cashout: 'push' };
// One SharpSports betSlip -> one row for our bets table.
export function fromSharpSlip(s) {
  const legs = Array.isArray(s.bets) ? s.bets : [];
  const leg = legs[0] || {};
  const am = Number(s.oddsAmerican ?? leg.oddsAmerican);
  if (!Number.isFinite(am) || Math.abs(am) < 100) return null;
  const price = toDec(am);
  const ev = leg.event || {};
  const bookName = (s.book && s.book.name) || '';
  const parlay = s.type === 'parlay' || legs.length > 1;
  const pick = parlay ? `Parlay (${legs.length} legs)` : (leg.bookDescription || [leg.position, leg.line].filter(x => x !== null && x !== undefined && x !== '').join(' ') || 'Bet');
  const done = s.status === 'completed';
  return {
    source: 'sportsbook', external_id: String(s.id),
    created_at: s.timePlaced || new Date().toISOString(),
    pick, game: parlay ? legs.map(l => (l.event && l.event.name) || '').filter(Boolean).join(' + ').slice(0, 200) : (ev.name || ''),
    event_start: ev.startTime || null,
    book: bookKeyFromName(bookName) || bookName,
    price, fair_p: 1 / price, // no edge assumed unless it matches a pick you logged
    stake: Number(s.atRisk || 0) / 100,
    kind: parlay ? 'parlay' : s.adjusted && s.adjusted.atRisk === 0 ? 'free_bet' : s.adjusted && s.adjusted.odds ? 'boost' : 'normal',
    status: done ? SLIP_OUTCOME[s.outcome] || 'push' : 'open',
    pl: done && s.netProfit !== null && s.netProfit !== undefined ? Number(s.netProfit) / 100 : null,
    settled_at: done ? s.timeClosed || s.dateClosed || null : null,
    auto_settled: done,
  };
}
// A synced slip that is really a pick you logged in the app: same book, about the same price, placed within a day.
export function matchLogged(row, logged) {
  const t = Date.parse(row.created_at);
  const lastWords = String(row.game || '').toLowerCase();
  return logged.find(b => b.source === 'pick' && !b.external_id && b.book === row.book && Math.abs(Number(b.price) - row.price) < 0.03 &&
    Math.abs(t - Date.parse(b.created_at)) < 864e5 && (!b.game || b.game.split(' at ').every(team => lastWords.includes(short(team).toLowerCase())))) || null;
}
