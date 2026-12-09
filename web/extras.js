// Extra scanners and calculators. Pure functions only (no DOM, no network), so they are easy to test.
import * as E from './engine.js';

/* ---------- middles ---------- */
// Typical standard deviation of the final margin / total, by sport. Used only to estimate the chance of landing inside a window.
const SD = {
  americanfootball_nfl: { spreads: 13.5, totals: 13 }, americanfootball_ncaaf: { spreads: 16, totals: 14 },
  basketball_nba: { spreads: 12, totals: 17 }, basketball_ncaab: { spreads: 11, totals: 15 },
  icehockey_nhl: { spreads: 2.3, totals: 2.4 }, baseball_mlb: { spreads: 4.2, totals: 4.4 },
};
const sdFor = (sport, m) => (SD[sport] || {})[m] || (m === 'spreads' ? 12 : 14);

// P(lo < X < hi) for X ~ Normal(mu, sd)
const between = (lo, hi, mu, sd) => E.PHI((hi - mu) / sd) - E.PHI((lo - mu) / sd);

// quotes: raw price rows. evMap: event id -> event. mine: Set of bettable books.
export function findMiddles(quotes, evMap, mine, minGap = 1) {
  const by = new Map();
  for (const raw of quotes) {
    if (raw.market !== 'spreads' && raw.market !== 'totals') continue;
    const q = E.hydrate(raw);
    if (!mine.has(q.book) || q.point === null || !evMap.has(q.event_id)) continue;
    const k = q.event_id + '|' + q.market;
    (by.get(k) || by.set(k, []).get(k)).push(q);
  }
  const out = [];
  for (const [k, rows] of by) {
    const ev = evMap.get(rows[0].event_id), m = rows[0].market, sd = sdFor(ev.sport_key, m);
    const sides = m === 'spreads' ? [ev.away, ev.home] : ['Over', 'Under'];
    const A = rows.filter(r => r.name === sides[0]), B = rows.filter(r => r.name === sides[1]);
    // Consensus center of the final margin (home minus away) or total, from all quoted lines.
    const centre = m === 'spreads' ? -median(rows.filter(r => r.name === ev.home).map(r => r.point)) : median(rows.filter(r => r.name === 'Over').map(r => r.point));
    let best = null;
    for (const a of A) for (const b of B) {
      if (a.book === b.book) continue;
      // Window of final results where BOTH bets win. Spreads: X is the home margin; away +a.point wins when X < a.point, home b.point wins when X > -b.point.
      // Totals: over a.point wins when X > a.point, under b.point wins when X < b.point.
      const lo = m === 'spreads' ? -b.point : a.point, hi = m === 'spreads' ? a.point : b.point;
      if (!(hi - lo >= minGap)) continue;
      const d1 = a.price, d2 = b.price;
      const pBoth = between(lo, hi, centre, sd), pLow = E.PHI((lo - centre) / sd), pHigh = 1 - E.PHI((hi - centre) / sd);
      // Equal $1 on each side. Below the window only the low-side bet wins, above it only the high-side bet wins.
      const lowD = m === 'spreads' ? d1 : d2, highD = m === 'spreads' ? d2 : d1;
      const profit = pBoth * (d1 + d2 - 2) + pLow * (lowD - 2) + pHigh * (highD - 2); // total over $2 staked
      const cand = { gap: hi - lo, a, b, pBoth, ev: profit / 2, missLoss: Math.max(2 - d1, 2 - d2, 0) / 2 };
      if (!best || cand.ev > best.ev) best = cand;
    }
    if (best) out.push({ id: 'mid|' + k, event: ev, market: m, gap: best.gap, a: best.a, b: best.b, pBoth: best.pBoth, ev: best.ev, missLoss: best.missLoss, game: ev.away + ' at ' + ev.home, commence_time: ev.commence_time, sport_key: ev.sport_key, sport_title: ev.sport_title });
  }
  return out.filter(x => x.ev > -0.02).sort((x, y) => y.ev - x.ev);
}
const median = xs => { const s = xs.slice().sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/* ---------- hold (the book's built-in margin) ---------- */
export const holdOf = prices => prices.reduce((a, d) => a + 1 / d, 0) - 1;

// Average hold by book across all two-way markets we have, plus how often each book has the best price.
export function bookReport(groups, mine) {
  const acc = {};
  for (const g of groups) {
    if (E.isProp(g.market)) continue;
    const books = Object.keys(g.L);
    for (const b of books) {
      const r = (acc[b] = acc[b] || { book: b, n: 0, hold: 0, best: 0, slots: 0 });
      r.n++; r.hold += holdOf(g.L[b]);
    }
    g.outcomes.forEach((_, i) => {
      let top = -1;
      for (const b of books) top = Math.max(top, g.L[b][i]);
      for (const b of books) { acc[b].slots++; if (g.L[b][i] >= top - 1e-9) acc[b].best++; }
    });
  }
  return Object.values(acc).filter(r => r.n >= 3).map(r => ({ book: r.book, n: r.n, hold: r.hold / r.n, bestShare: r.best / r.slots, sharp: !!E.SHARP_W[r.book], bettable: mine.has(r.book) })).sort((a, b) => a.hold - b.hold);
}

// Lowest-hold two-way markets across your books (the cheapest places to bet both sides, and best for promo conversion).
export function lowHold(groups, mine, limit = 12) {
  const out = [];
  for (const g of groups) {
    if (E.isProp(g.market) || g.outcomes.length !== 2) continue;
    const best = g.outcomes.map((_, i) => { let b = null; for (const k of Object.keys(g.L)) if (mine.has(k) && (!b || g.L[k][i] > b.d)) b = { k, d: g.L[k][i] }; return b; });
    if (best.some(x => !x) || best[0].k === best[1].k) continue;
    const hold = holdOf(best.map(x => x.d));
    out.push({ id: 'lh|' + g.key, g, hold, legs: best, label: g.labels.join(' / '), game: g.event.away + ' at ' + g.event.home, commence_time: g.event.commence_time, sport_title: g.event.sport_title, sport_key: g.event.sport_key, market: g.market });
  }
  return out.sort((a, b) => a.hold - b.hold).slice(0, limit);
}

/* ---------- parlays ---------- */
// legs: [{ price (decimal), p (fair win probability) }]. Returns the parlay's payout, fair chance and true EV.
export function parlay(legs, stake = 1, sameGame = false) {
  if (!legs.length) return null;
  const dec = legs.reduce((a, l) => a * l.price, 1);
  const pFair = legs.reduce((a, l) => a * l.p, 1);
  const ev = pFair * dec - 1;
  const impl = 1 / dec;
  return { dec, am: E.toAm(dec), pFair, impl, ev, win: stake * (dec - 1), expProfit: stake * ev, sameGame };
}


/* ---------- parlay fair-price check ----------
   legs: [{key,event_id,market,label,game,p, prices:{book:dec}}]. All legs are priced at one book (or at each leg's best when book is 'best').
   The combined chance multiplies each leg's real chance, which is only right when the legs are independent, so same-game parlays are flagged. */
export function parlayCheck(legs, { book = 'best', price = null, stake = 10 } = {}) {
  const use = [], missing = [];
  for (const l of legs) {
    const d = book === 'best' ? Math.max(0, ...Object.values(l.prices || {})) : (l.prices || {})[book];
    if (d > 1) use.push({ ...l, d }); else missing.push(l);
  }
  const conflicts = [];
  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
    if (legs[i].event_id === legs[j].event_id && legs[i].market === legs[j].market) conflicts.push([legs[i], legs[j]]);
  }
  const sameGame = new Set(legs.map(l => l.event_id)).size < legs.length;
  if (use.length < 2 || missing.length || conflicts.length) return { ok: false, use, missing, conflicts, sameGame };
  const pFair = use.reduce((a, l) => a * l.p, 1), builtDec = use.reduce((a, l) => a * l.d, 1);
  const dec = price && price > 1 ? price : builtDec;
  const fairDec = 1 / pFair, ev = pFair * dec - 1;
  const weakest = use.reduce((m, l) => (l.p < m.p ? l : m), use[0]);
  const tone = ev >= 0.03 ? 'good' : ev >= 0.005 ? 'ok' : ev > -0.04 ? 'warn' : 'bad';
  const verdict = ev >= 0.03 ? 'Good bet' : ev >= 0.015 ? 'Decent bet' : ev >= 0.005 ? 'Small edge' : ev > -0.01 ? 'Fair price' : ev > -0.04 ? 'Below fair' : 'Poor price';
  // what each leg costs: the chance and edge with that leg removed
  const drop = use.map(l => { const rest = use.filter(x => x !== l); const p = rest.reduce((a, x) => a * x.p, 1), d = rest.reduce((a, x) => a * x.d, 1); return { label: l.label, p, ev: p * d - 1 }; });
  return { ok: true, use, pFair, builtDec, dec, fairDec, ev, verdict, tone, win: stake * (dec - 1), expProfit: stake * ev, weakest, drop, sameGame, usedOwnPrice: !!(price && price > 1) };
}

/* ---------- odds converter ---------- */
export function convert(input) {
  const s = String(input).trim();
  let dec = null;
  if (/%$/.test(s)) { const p = parseFloat(s) / 100; if (p > 0 && p < 1) dec = 1 / p; }
  else if (/^[+-]\d+(\.\d+)?$/.test(s) || /^\d{3,}$/.test(s)) { const a = parseFloat(s); if (Math.abs(a) >= 100) dec = E.toDec(a); }
  else if (/^\d+(\.\d+)?$/.test(s)) { const d = parseFloat(s); if (d > 1) dec = d; }
  if (!dec || !(dec > 1)) return null;
  return { dec, am: E.toAm(dec), p: 1 / dec };
}

/* ---------- bet breakdown ---------- */
export function breakdown(bets, keyFn) {
  const m = new Map();
  for (const b of bets) {
    if (b.status === 'open') continue;
    const k = keyFn(b) || 'Other';
    const r = m.get(k) || { key: k, n: 0, pl: 0, stake: 0, exp: 0 };
    r.n++; r.pl += E.betPL(b); r.stake += Number(b.stake) || 0; r.exp += E.betEV(b) || 0;
    m.set(k, r);
  }
  return [...m.values()].map(r => ({ ...r, roi: r.stake ? r.pl / r.stake : 0 })).sort((a, b) => b.n - a.n);
}

export function toCSV(bets) {
  const cols = ['created_at', 'game', 'pick', 'book', 'kind', 'price', 'stake', 'fair_p', 'status', 'clv', 'settled_at'];
  const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return [cols.join(','), ...bets.map(b => cols.map(c => q(b[c])).join(','))].join('\n');
}

/* ---------- responsible betting ---------- */
// Net loss over the last `days` days from settled bets (positive number = money lost).
export function netLoss(bets, days, now = Date.now()) {
  const since = now - days * 864e5;
  let pl = 0;
  for (const b of bets) if (b.status !== 'open' && Date.parse(b.settled_at || b.created_at) >= since) pl += E.betPL(b);
  return -pl;
}

/* ---------- "Should I bet this?" ---------- */
// g: a group from E.groupQuotes, i: outcome index, book: the sportsbook the user is looking at, dec: the decimal price they see there.
export function checkBet(g, i, book, dec, cfg) {
  if (!(dec > 1)) return null;
  const a = E.analyze(g, cfg);
  const f = E.fairOf(a.dv, i, book, cfg.weighting, E.isProp(g.market) ? 0.025 : 0.015);
  if (!f) return null;
  const ev = f.p * dec - 1, conf = E.PHI(ev / (dec * f.se));
  let alt = null;
  for (const b of Object.keys(g.L)) if (b !== book && cfg.myBooks.has(b) && g.L[b][i] > dec * 1.005 && (!alt || g.L[b][i] > alt.dec)) alt = { book: b, dec: g.L[b][i] };
  let tone, verdict, line;
  if (ev >= 0.03 && conf >= 0.8) { tone = 'good'; verdict = 'Good bet'; line = 'This price is clearly better than the fair price, and the books agree.'; }
  else if (ev >= 0.015 && conf >= 0.65) { tone = 'good'; verdict = 'Decent bet'; line = 'A real edge, though a modest one.'; }
  else if (ev >= 0.005) { tone = 'ok'; verdict = 'Small edge'; line = 'Slightly better than fair. Fine if you like the bet, but not a standout.'; }
  else if (ev > -0.01) { tone = 'ok'; verdict = 'Fair price'; line = 'About what this bet is worth. No edge either way.'; }
  else if (ev > -0.04) { tone = 'warn'; verdict = 'Below fair'; line = 'You are paying a bit more than this bet is worth.'; }
  else { tone = 'bad'; verdict = 'Poor price'; line = 'This pays well under the fair price. Skip it or shop around.'; }
  return { p: f.p, ev, conf, tone, verdict, line, breakEven: 1 / dec, fairDec: 1 / f.p, books: f.n, stake: ev > 0 ? E.stakeFor(f.p, dec, cfg, book) : 0, alt, thin: f.n < 3 };
}
