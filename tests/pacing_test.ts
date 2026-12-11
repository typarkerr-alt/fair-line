import * as P from '../supabase/functions/_shared/pacing.js';
let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const H = 36e5, utc = (s: string) => Date.parse(s);
// Simulate a whole month tick by tick (cron fires every 2 minutes) and count what the planner does.
function sim(startISO: string, gamesPerDay: number, credits = 500, cost = 6) {
  const t0 = utc(startISO), end = P.resetAfter(t0);
  // games: evenings 7pm and 10pm ET (about 00:00 and 03:00 UTC next day), count per day
  const starts: number[] = [];
  for (let d = t0 - 864e5; d < end + 864e5; d += 864e5) for (let g = 0; g < gamesPerDay; g++) starts.push(d + (24 + g * 1.5) * H);
  starts.sort((a, b) => a - b);
  let remaining = credits, last = 0, pulls = 0; const at: number[] = [];
  for (let t = t0; t < end; t += 2 * 60e3) {
    const p = P.plan({ now: t, last, remaining, cost, reserve: 15, starts: starts.filter(s => s > t - 5 * H && s < t + 14 * 864e5), minGapMin: 45 });
    if (p.due) { remaining -= cost; last = t; pulls++; at.push(t); }
  }
  return { pulls, remaining, at };
}
const a = sim('2026-12-01T00:00:00Z', 6);
ok(a.remaining >= 0 && a.remaining <= 15 + 6, `month uses the whole allowance and never overspends (left ${a.remaining}, pulls ${a.pulls})`);
ok(a.pulls >= 75 && a.pulls <= 82, `about 80 pulls from 500 credits at 6 each (got ${a.pulls})`);
const night = a.at.filter(t => { const h = P.hourET(t); return h >= 1 && h < 8; }).length;
ok(night <= 2, `almost no pulls between 1am and 8am Eastern (got ${night})`);
const eve = a.at.filter(t => P.hourET(t) >= 16).length;
ok(eve / a.pulls > 0.55, `most pulls land from 4pm Eastern on (${Math.round(100 * eve / a.pulls)}%)`);
const gaps = a.at.slice(1).map((t, i) => t - a.at[i]);
ok(Math.min(...gaps) >= 45 * 60e3 - 1, 'never two pulls within 45 minutes');
const b = sim('2026-12-01T00:00:00Z', 0);
ok(b.remaining >= 0 && b.remaining <= 21 && b.pulls >= 75, `a month with no known games still paces itself (pulls ${b.pulls}, left ${b.remaining})`);
// month rollover: a nearly empty budget last month must not freeze the app
const r = P.plan({ now: utc('2027-01-01T20:00:00Z'), last: utc('2026-12-31T23:00:00Z'), remaining: 500, cost: 6, starts: [] });
ok(!r.exhausted && r.pullsLeft > 70, 'fresh month starts with a full budget');
ok(P.plan({ now: utc('2026-12-20T20:00:00Z'), last: 0, remaining: 18, cost: 6, starts: [] }).exhausted, 'stops when only the reserve is left');
const ex = P.plan({ now: utc('2026-12-20T20:00:00Z'), last: 0, remaining: 18, cost: 6, starts: [] });
ok(ex.nextAt === utc('2027-01-01T00:00:00Z'), 'when empty, next refresh is the reset on the 1st');
// next time is in the future, and before the reset
const n = P.plan({ now: utc('2026-12-10T15:00:00Z'), last: utc('2026-12-10T14:30:00Z'), remaining: 300, cost: 6, starts: [utc('2026-12-11T00:00:00Z')] });
ok(!n.due && n.nextAt > utc('2026-12-10T15:00:00Z') && n.nextAt < P.resetAfter(utc('2026-12-10T15:00:00Z')), 'a not-due plan gives a future next refresh');
// heavy slate days get more pulls than empty days
const day = (starts: number[]) => { let c = 0, rem = 300, last = 0; const t0 = utc('2026-12-12T00:00:00Z'); for (let t = t0; t < t0 + 864e5; t += 2 * 60e3) { const p = P.plan({ now: t, last, remaining: rem, cost: 6, starts }); if (p.due) { c++; last = t; rem -= 6; } } return c; };
const busy = day([0, 1, 2, 3, 4, 5].map(i => utc('2026-12-12T23:00:00Z') + i * 1.5 * H)), quiet = day([]);
ok(busy >= quiet, `a busy slate gets at least as many pulls as a quiet day (${busy} vs ${quiet})`);
console.log(fail ? `\n${fail} FAILED` : '\nall pacing tests passed'); Deno.exit(fail ? 1 : 0);
