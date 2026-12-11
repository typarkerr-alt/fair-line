import * as E from '../web/engine.js';
// deterministic RNG + gaussian
let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const SOFT = ['draftkings','fanduel','betmgm','williamhill_us','fanatics','betrivers','espnbet','hardrockbet'];
const SHARP = ['pinnacle','novig','lowvig','betonlineag'];
function book(pt: number, noise: number, vig: number) { // returns decimal prices for [side0, side1]
  let p0 = Math.min(0.97, Math.max(0.03, pt + noise * gauss())); const q0 = p0 * (1 + vig), q1 = (1 - p0) * (1 + vig); return [1 / q0, 1 / q1];
}
function run(N: number, nSharp: number, nSoft: number, tweak?: (o: any) => void) {
  const rows: any[] = [];
  for (let n = 0; n < N; n++) {
    const pt = 0.12 + 0.76 * rnd();            // true prob of side 0
    const L: any = {}, K: any = {}, C: any = {};
    for (const b of SOFT.slice(0, nSoft)) L[b] = book(pt, 0.022, 0.045);
    for (const b of SHARP.slice(0, nSharp)) L[b] = book(pt, 0.009, 0.022);
    if (Object.keys(L).length < 2) continue;
    for (const b in L) { K[b] = [null, null]; C[b] = [null, null]; }
    const g: any = { key: 'x' + n, event: { id: 'e' + n, away: 'A', home: 'B', sport_key: 'x', sport_title: 'X', commence_time: '' }, market: 'h2h', desc: null, pt: null, outcomes: [{ name: 'A', point: null, key: 'A' }, { name: 'B', point: null, key: 'B' }], L, K, C, labels: ['A', 'B'] };
    const cfg: any = { devig: 'power', weighting: 'sharp', myBooks: new Set(SOFT), limits: {}, minEv: 0.005, minConf: 0.5, bankroll: 1000, kelly: 0.25, cap: 0.03, now: 0 };
    const a = E.analyze(g, cfg);
    a.outs.forEach((o: any, i: number) => { if (o.best && o.win) rows.push({ claimed: o.ev, conf: o.conf, grade: o.grade, nref: o.n, trueEv: (i === 0 ? pt : 1 - pt) * o.best.d - 1, stake: o.stake, d: o.best.d, ptrue: i === 0 ? pt : 1 - pt, p: o.p }); });
  }
  return rows;
}

let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const avg = (a: any[], f: (r: any) => number) => a.length ? a.reduce((x, r) => x + f(r), 0) / a.length : NaN;
// Simulated markets with a known true chance, so we can check the engine's claims against the truth.
const full = run(8000, 3, 8), thin = run(8000, 1, 3), soft3 = run(8000, 0, 3), soft8 = run(8000, 0, 8);
const A = (r: any[]) => r.filter(x => x.grade === 'A');
ok(avg(A(full), x => x.trueEv) >= 0.8 * avg(A(full), x => x.claimed), 'with sharp books, grade A bets are worth at least what we claim');
ok(avg(A(thin), x => x.trueEv) >= 0.8 * avg(A(thin), x => x.claimed), 'with one sharp book and a few soft ones, grade A still holds up');
ok(avg(A(full), x => +(x.trueEv > 0)) > 0.95, 'grade A bets are almost always truly +EV when sharp books are present');
ok(A(soft3).length === 0, 'three soft books alone can never earn an A');
ok(soft3.every(x => x.grade === 'C'), 'three soft books alone cap at C');
ok(avg(A(soft8), x => x.trueEv) >= 0.85 * avg(A(soft8), x => x.claimed), 'eight soft books agreeing earn an honest A');
ok(avg(full, x => x.trueEv) > 0, 'flagged bets are +EV on average');
console.log(fail ? `\n${fail} FAILED` : '\nall calibration tests passed'); Deno.exit(fail ? 1 : 0);
