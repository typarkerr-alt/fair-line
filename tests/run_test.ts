// End-to-end test of pull-odds against an in-memory database and a fake Odds API built from the demo feed.
// deno-lint-ignore-file no-explicit-any
import { DB } from './mock_supabase.ts';
import { demoApi } from '../web/demo.js';
import * as E from '../supabase/functions/_shared/engine.js';

Deno.env.set('SUPABASE_URL', 'http://mock');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'x');
Deno.env.set('ODDS_API_KEY', 'k');
Deno.env.set('CRON_SECRET', 's3cret');
Deno.env.set('NTFY_TOPIC', 'fairline-test');
Deno.env.set('APP_URL', 'https://example.com/fairline/');

let feed: any[] = demoApi();
const mainOf = (e: any) => ({ ...e, bookmakers: e.bookmakers.map((b: any) => ({ ...b, markets: b.markets.filter((m: any) => E.MAIN_MARKETS.includes(m.key)) })).filter((b: any) => b.markets.length) });
const calls: string[] = [], pushes: any[] = [];
let scores: any[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const u = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  if (u.hostname === 'ntfy.sh') { pushes.push(JSON.parse(init.body)); return new Response('{}'); }
  if (u.hostname === 'api.the-odds-api.com') {
    calls.push(u.pathname + '?' + u.searchParams.get('markets'));
    const hdr = { 'x-requests-remaining': '99000', 'x-requests-last': '6' };
    let m = u.pathname.match(/^\/v4\/sports\/([^/]+)\/odds\/?$/);
    if (m) { const byId = new Map(); for (const e of feed.filter(e => e.sport_key === m![1])) if (!byId.has(e.id)) byId.set(e.id, mainOf(e)); return new Response(JSON.stringify([...byId.values()]), { headers: hdr }); }
    m = u.pathname.match(/^\/v4\/sports\/([^/]+)\/events\/([^/]+)\/odds$/);
    if (m) { const want = (u.searchParams.get('markets') || '').split(','); const evs = feed.filter(e => e.id === m![2]); const bms = new Map(); for (const e of evs) for (const b of e.bookmakers) { const ms = b.markets.filter((x: any) => want.includes(x.key)); if (ms.length) bms.set(b.key, { ...b, markets: [...(bms.get(b.key)?.markets || []), ...ms] }); } return new Response(JSON.stringify({ ...evs[0], bookmakers: [...bms.values()] }), { headers: hdr }); }
    if (/\/scores\/?$/.test(u.pathname)) return new Response(JSON.stringify(scores), { headers: hdr });
    return new Response('not found', { status: 404 });
  }
  return realFetch(input, init);
}) as typeof fetch;

DB.app_config = [{ id: 1, books: E.DEFAULT_BOOKS, sharp_books: E.DEFAULT_SHARP_BOOKS, sports: ['basketball_nba', 'icehockey_nhl', 'americanfootball_nfl'], max_sports_per_pull: 3, props_on: true, props_window_hours: 3, props_max_events: 6, props_minutes: 10, poll_minutes_near: 5, poll_minutes_far: 30, paused: false, last_scores_at: null }];
const user = (id: string, topic: string | null, extra = {}) => ({ user_id: id, bankroll: 1000, kelly: 0.25, cap: 0.03, min_ev: 0.01, min_conf: 0.6, devig: 'power', weighting: 'sharp', my_books: E.DEFAULT_MY_BOOKS, alert_grade: 'B', alert_arbs: true, alert_stale: true, ntfy_topic: topic, ...extra });
DB.user_settings = [user('u1', 'topic-admin'), user('u2', 'topic-member', { my_books: ['fanduel', 'draftkings'], alert_grade: 'A' }), user('u3', null)];
DB.admins = [{ user_id: 'u1' }];

await import('../supabase/functions/pull-odds/index.ts');
const call = async (action = '', headers: Record<string, string> = { 'x-cron-secret': 's3cret' }) => {
  const r = await realFetch('http://localhost:8000/' + (action ? '?action=' + action : ''), { method: 'POST', headers });
  return { status: r.status, body: await r.json() };
};
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) Deno.exitCode = 1; };

// auth
ok((await call('', {})).status === 401, 'rejects calls without the cron secret or a user token');
ok((await call('test-alert', { authorization: 'Bearer member-token' })).body.sent === true && pushes.at(-1).topic === 'topic-member', 'a user\'s test alert goes to their own topic');
ok((await call('pull', { authorization: 'Bearer member-token' })).status === 403, 'only admins can pull on demand');
pushes.length = 0;

// pull 1
const r1 = await call();
console.log('pull 1:', JSON.stringify(r1.body));
ok(r1.status === 200 && r1.body.events === 9, 'stores 9 live/upcoming games');
ok(calls.some(c => c.includes('/events/')), 'pulls props for games starting soon: ' + calls.filter(c => c.includes('/events/')).length + ' games');
ok(DB.prices.length > 1000, `stores current prices (${DB.prices.length})`);
ok(DB.price_history.length === DB.prices.length, 'logs every first price into history');
ok(DB.picks.filter(p => p.active && p.kind === 'ev').length > 5, `saves picks (${DB.picks.filter(p => p.active && p.kind === 'ev').length}) and arbs (${DB.picks.filter(p => p.active && p.kind === 'arb').length})`);
const adminPush = pushes.filter(p => p.topic === 'topic-admin'), memberPush = pushes.filter(p => p.topic === 'topic-member');
ok(adminPush.length > 0 && adminPush.length <= 5, `admin gets up to 5 alerts (${adminPush.length}): ` + adminPush.map(p => p.title).join(' | '));
ok(memberPush.every(p => /Sure profit|Grade A/.test(p.title) && !/Fanatics|theScore|Caesars|BetRivers|Hard Rock|BetMGM/.test(p.message)), `member alerts follow their own books and grade (${memberPush.length})`);
ok(!pushes.some(p => !p.topic), 'users without a topic get nothing');

// not due yet
calls.length = 0;
const r2 = await call();
ok(r2.body.skipped === 'not due' && calls.length === 0, 'skips when a pull is not due, spending no credits');

// line move: sharp books move toward the Cardinals; theScore Bet stays put
const back = new Date(Date.now() - 30 * 60e3).toISOString(); // same timestamp, as one real pull writes both
for (const r of DB.prices) r.changed_at = back;
for (const r of DB.fair_history) r.at = back;
const card = feed.find(e => e.away_team === 'Arizona Cardinals');
for (const b of card.bookmakers) if (['pinnacle', 'circasports', 'novig', 'fanduel', 'draftkings'].includes(b.key)) {
  const h2h = b.markets.find((m: any) => m.key === 'h2h');
  h2h.outcomes[0].price = E.toDec(E.toAm(h2h.outcomes[0].price) - 25);
  h2h.outcomes[1].price = E.toDec(E.toAm(h2h.outcomes[1].price) + 20);
}
const espn = card.bookmakers.find((b: any) => b.key === 'espnbet').markets.find((m: any) => m.key === 'h2h').outcomes[0].price;
const histBefore = DB.price_history.length;
pushes.length = 0;
const r3 = await call('pull');
console.log('pull 3:', JSON.stringify(r3.body));
ok(DB.price_history.length - histBefore === 10, `logs only changed prices (${DB.price_history.length - histBefore})`);
const stale = DB.picks.find(p => p.active && p.stale);
ok(!!stale && stale.book === 'espnbet' && stale.label === 'Cardinals ML' && Math.abs(stale.price - espn) < 1e-9, 'flags theScore Bet Cardinals ML as a stale line' + (stale ? ` (moved ${(stale.move * 100).toFixed(1)} pts, ${stale.grade})` : ''));
ok(pushes.some(p => /Stale line/.test(p.title) && p.topic === 'topic-admin'), 'alerts the admin on the stale line');
ok(DB.alerts_sent.length > 0, 'remembers sent alerts');
pushes.length = 0;
await call('pull');
ok(pushes.length === 0, 'does not repeat an alert for the same price');

// closing line value + auto-settle: pretend the Suns game started 3 hours ago and finished
const suns = DB.events.find(e => e.home === 'Phoenix Suns');
const start = new Date(Date.now() - 3 * 36e5).toISOString();
const fk = E.fairKey(suns.id, 'h2h', 'Phoenix Suns');
DB.fair_history.push({ id: 9e6, fkey: fk, event_id: suns.id, fair: 0.47, at: new Date(Date.now() - 3.2 * 36e5).toISOString() });
DB.price_history.push({ id: 9e6 + 1, event_id: suns.id, market: 'h2h', outcome: 'Phoenix Suns', book: 'draftkings', price: 2.2, at: new Date(Date.now() - 3.2 * 36e5).toISOString() });
DB.bets = [
  { id: 'b1', user_id: 'u1', source: 'pick', event_id: suns.id, sport_key: 'basketball_nba', event_start: start, market: 'h2h', outcome: 'Phoenix Suns', point: null, pick: 'Suns ML', book: 'draftkings', price: 2.25, fair_p: 0.46, stake: 10, kind: 'normal', status: 'open', clv_checked: false },
  { id: 'b2', user_id: 'u1', source: 'manual', event_id: suns.id, sport_key: 'basketball_nba', event_start: start, market: 'totals', outcome: 'Over', point: 229.5, pick: 'Over 229.5', book: 'fanduel', price: 1.91, fair_p: 0.5, stake: 10, kind: 'normal', status: 'open', clv_checked: false },
];
scores = [{ id: suns.id, completed: true, home_team: 'Phoenix Suns', away_team: 'Denver Nuggets', scores: [{ name: 'Phoenix Suns', score: '118' }, { name: 'Denver Nuggets', score: '109' }] }];
DB.app_config[0].last_scores_at = null;
await call('pull');
const b1 = DB.bets.find(b => b.id === 'b1')!, b2 = DB.bets.find(b => b.id === 'b2')!;
ok(Math.abs(b1.clv - (2.25 * 0.47 - 1)) < 1e-9 && b1.closing_price === 2.2, `records CLV ${(b1.clv * 100).toFixed(2)}% and closing price for the Suns bet`);
ok(b1.status === 'won' && b2.status === 'lost' && b1.auto_settled, 'auto-settles Suns ML as won and Over 229.5 (227 total) as lost');

// scorecard: a recommended pick whose game has started is graded against the closing fair line, once
DB.picks.push({ id: 'pk-test', kind: 'ev', event_id: suns.id, sport_title: 'NBA', market: 'h2h', label: 'Suns ML', game: 'Denver Nuggets at Phoenix Suns', grade: 'B', book: 'draftkings', price: 2.25, fair_p: 0.46, ev: 0.035, commence_time: start, active: false });
DB.fair_history.push({ id: 9e6 + 2, fkey: 'pk-test', event_id: suns.id, fair: 0.47, at: new Date(Date.now() - 3.2 * 36e5).toISOString() });
DB.app_config[0].last_scores_at = null;
await call('pull'); await call('pull');
const pr = (DB.pick_results || []).filter((r: any) => r.id === 'pk-test');
ok(pr.length === 1 && Math.abs(pr[0].clv - (2.25 * 0.47 - 1)) < 1e-9 && pr[0].beat === true, 'scorecard grades a started pick against its closing fair line exactly once');

// price alerts: fire once when a book in the user's list reaches the target, never before
DB.price_alerts = [
  { id: 'pa1', user_id: 'u1', event_id: suns.id, market: 'h2h', outcome: 'Phoenix Suns', label: 'Suns ML', game: 'Nuggets at Suns', commence_time: new Date(Date.now() + 5 * 36e5).toISOString(), target: 1.5, active: true },
  { id: 'pa2', user_id: 'u1', event_id: suns.id, market: 'h2h', outcome: 'Phoenix Suns', label: 'Suns ML', game: 'Nuggets at Suns', commence_time: new Date(Date.now() + 5 * 36e5).toISOString(), target: 9, active: true },
];
pushes.length = 0; DB.alerts_sent = [];
await call('pull');
ok(DB.price_alerts.find((a: any) => a.id === 'pa1').active === false && DB.price_alerts.find((a: any) => a.id === 'pa1').fired_at, 'a price alert fires once its target is reached');
ok(DB.price_alerts.find((a: any) => a.id === 'pa2').active === true, 'a price alert stays armed while the price is below target');
ok(pushes.some(p => /Price alert/.test(p.title)), 'the price alert is delivered');

// book limits
DB.book_limits = [{ user_id: 'u1', book: 'espnbet', status: 'closed' }];
DB.alerts_sent = []; pushes.length = 0;
await call('pull');
ok(!pushes.filter(p => p.topic === 'topic-admin').some(p => /theScore/.test(p.message)), 'a book the user marked closed never appears in their alerts');

// sport rotation: with a one-sport budget, each pull refreshes the sport that waited longest
DB.app_config[0].max_sports_per_pull = 1; DB.app_config[0].sport_pulled = {};
const rot: string[] = [];
for (let i = 0; i < 3; i++) {
  calls.length = 0;
  await call('pull');
  const hit = calls.filter(c => /\/odds\/?\?/.test(c) && !c.includes('/events/')).map(c => c.split('/')[3]);
  rot.push(hit.join(','));
}
ok(rot.every(x => x.split(',').length === 1) && new Set(rot).size === 3, 'rotation refreshes one sport per pull and cycles through all three: ' + rot.join(' > '));

// paused
DB.app_config[0].paused = true;
ok((await call()).body.skipped === 'paused', 'pausing stops scheduled pulls');
console.log('done');
Deno.exit(Deno.exitCode ?? 0);
