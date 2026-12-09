import * as X from '../web/extras.js';
import * as E from '../web/engine.js';
let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const near = (a: number, b: number, t = 1e-6) => Math.abs(a - b) < t;
// odds converter
ok(near(X.convert('+150')!.dec, 2.5) && X.convert('-200')!.am === -200 && near(X.convert('50%')!.dec, 2) && near(X.convert('1.91')!.p, 1 / 1.91), 'converter handles american, percent, decimal');
ok(X.convert('abc') === null && X.convert('0.5') === null, 'converter rejects junk');
// parlay: two -110 legs at 52.38% each
const l = { price: E.toDec(-110), p: 0.5 }; const pl = X.parlay([l, l])!;
ok(near(pl.dec, E.toDec(-110) ** 2) && near(pl.pFair, 0.25) && pl.ev < 0, 'fair coin parlay at -110 has negative EV');
const good = X.parlay([{ price: 2.1, p: 0.5 }, { price: 2.1, p: 0.5 }])!; ok(good.ev > 0 && near(good.ev, 0.25 * 2.1 * 2.1 - 1), 'parlay EV is product of fair chances times payout minus 1');
// hold
ok(near(X.holdOf([E.toDec(-110), E.toDec(-110)]), 2 * (1 / E.toDec(-110)) - 1), 'hold of -110/-110 is about 4.76%');
// middles
const ev = new Map([['e1', { id: 'e1', away: 'Away', home: 'Home', sport_key: 'basketball_nba', sport_title: 'NBA', commence_time: '2026-12-12T00:00:00Z' }]]);
const q = (book: string, market: string, name: string, point: number, price = 1.91) => ({ event_id: 'e1', market, outcome: name, book, point, price });
const mine = new Set(['dk', 'fd']);
const m1 = X.findMiddles([q('dk', 'spreads', 'Away', 5.5), q('fd', 'spreads', 'Home', -3.5), q('dk', 'spreads', 'Home', -5.5), q('fd', 'spreads', 'Away', 3.5)], ev, mine);
ok(m1.length === 1 && near(m1[0].gap, 2) && m1[0].pBoth > 0.05 && m1[0].pBoth < 0.09, "spread middle: Away +5.5 vs Home -3.5 gives a 2 point window (~6-7% to land in an NBA game)");
const m2 = X.findMiddles([q('dk', 'totals', 'Over', 220.5), q('fd', 'totals', 'Under', 222.5), q('dk', 'totals', 'Under', 220.5), q('fd', 'totals', 'Over', 222.5)], ev, mine);
ok(m2.length === 1 && near(m2[0].gap, 2) && m2[0].a.name === 'Over', 'totals middle: Over 220.5 at one book, Under 222.5 at another');
ok(X.findMiddles([q('dk', 'spreads', 'Away', 3.5), q('fd', 'spreads', 'Home', -3.5)], ev, mine).length === 0, 'matching numbers are not a middle');
ok(X.findMiddles([q('dk', 'spreads', 'Away', 5.5), q('x', 'spreads', 'Home', -3.5)], ev, mine).length === 0, 'books you cannot bet at are excluded');
// ev sanity: a 4 point window must beat a 2 point window on the same prices
const wide = X.findMiddles([q('dk', 'totals', 'Over', 218.5), q('fd', 'totals', 'Under', 222.5)], ev, mine)[0], narrow = X.findMiddles([q('dk', 'totals', 'Over', 220.5), q('fd', 'totals', 'Under', 222.5)], ev, mine)[0];
ok(wide.ev > narrow.ev && wide.pBoth > narrow.pBoth, 'wider window is worth more');
// breakdown and csv
const bets = [{ status: 'won', stake: 10, price: 2, fair_p: 0.5, kind: 'normal', sport: 'NBA' }, { status: 'lost', stake: 10, price: 2, fair_p: 0.5, kind: 'normal', sport: 'NBA' }, { status: 'open', stake: 5, price: 2, kind: 'normal', sport: 'NFL' }];
const bd = X.breakdown(bets, (b: any) => b.sport); ok(bd.length === 1 && bd[0].n === 2 && near(bd[0].pl, 0), 'breakdown ignores open bets');
ok(X.toCSV([{ pick: 'A, "B"', stake: 5 }]).split('\n')[1].includes('"A, ""B"""'), 'csv escapes commas and quotes');
ok(near(X.netLoss([{ status: 'lost', stake: 25, price: 2, kind: 'normal', settled_at: new Date().toISOString() }], 30), 25), 'net loss counts recent losses');
// check a bet
const mkG = (L: Record<string, number[]>) => ({ event: ev.get('e1'), market: 'h2h', outcomes: [{ name: 'A', key: 'A', point: null }, { name: 'B', key: 'B', point: null }], L, K: Object.fromEntries(Object.keys(L).map(k => [k, [null, null]])), C: Object.fromEntries(Object.keys(L).map(k => [k, [null, null]])), labels: ['A ML', 'B ML'] });
const cfg = { devig: 'power', weighting: 'sharp', myBooks: new Set(['dk', 'fd']), minEv: 0.01, minConf: 0.6, bankroll: 1000, kelly: 0.25, cap: 0.03, limits: {} };
const G = mkG({ pinnacle: [1.909, 1.909], novig: [1.92, 1.92], lowvig: [1.91, 1.91], dk: [1.80, 2.0], fd: [2.05, 1.8] });
const gd = X.checkBet(G, 0, 'fd', 2.05, cfg)!; ok(gd.tone === "good" && gd.ev > 0.03 && gd.stake > 0, 'check: a price well above the sharp consensus is a good bet');
const bad = X.checkBet(G, 0, 'dk', 1.80, cfg)!; ok(bad.tone === 'bad' && bad.alt && bad.alt.book === 'fd' && bad.stake === 0, 'check: a poor price says skip and points to the better book');
const fair = X.checkBet(G, 0, 'dk', 2.0, cfg)!; ok(Math.abs(fair.ev) < 0.01 && fair.tone === 'ok', 'check: near-fair price is not called poor');
ok(X.checkBet(G, 0, 'dk', 0.5, cfg) === null, 'check: rejects a nonsense price');
// odds formats
E.setOddsFormat('dec'); ok(E.fAm(2.5) === '2.50', 'decimal display'); E.setOddsFormat('frac'); ok(E.fAm(2.5) === '3/2' && E.fAm(1.91) === '10/11', 'fractional display'); E.setOddsFormat('am'); ok(E.fAm(2.5) === '+150' && E.fAm(1.9091) === '-110', 'american display is the default');

// parlay fair-price check
{
  const L = (key, ev, mk, p, prices) => ({ key, event_id: ev, market: mk, label: key, game: ev, p, prices });
  const a = L('A', 'e1', 'h2h', 0.6, { dk: 1.8, fd: 1.85 }), b = L('B', 'e2', 'h2h', 0.5, { dk: 2.05, fd: 2.0 });
  const r = X.parlayCheck([a, b], { book: 'dk' });
  ok(r.ok && Math.abs(r.pFair - 0.3) < 1e-9 && Math.abs(r.builtDec - 1.8 * 2.05) < 1e-9, 'parlay multiplies chances and the one book\'s prices');
  ok(Math.abs(r.ev - (0.3 * 1.8 * 2.05 - 1)) < 1e-9 && r.weakest.label === 'B', 'parlay edge and weakest leg');
  ok(X.parlayCheck([a, b], { book: 'best' }).builtDec > r.builtDec, 'best-of-each is better than one book');
  ok(Math.abs(X.parlayCheck([a, b], { book: 'dk', price: 3.8 }).dec - 3.8) < 1e-9, 'the book\'s own parlay price is used when entered');
  ok(!X.parlayCheck([a, L('C', 'e3', 'h2h', 0.5, { fd: 2 })], { book: 'dk' }).ok, 'a leg not offered at the chosen book blocks the check');
  ok(X.parlayCheck([a, L('A2', 'e1', 'h2h', 0.4, { dk: 2.4 })], { book: 'dk' }).conflicts.length === 1, 'both sides of one market are flagged as a conflict');
  ok(X.parlayCheck([a, L('S', 'e1', 'spreads', 0.5, { dk: 1.9 })], { book: 'dk' }).sameGame, 'same-game legs are flagged');
}

Deno.exit(fail ? 1 : 0);
