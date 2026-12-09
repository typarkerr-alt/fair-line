// Test of the sportsbooks function (SharpSports BetSync) against the in-memory database and a fake SharpSports API.
// deno-lint-ignore-file no-explicit-any
import { DB } from './mock_supabase.ts';

Deno.env.set('SUPABASE_URL', 'http://mock');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'x');
Deno.env.set('CRON_SECRET', 's3cret');
Deno.env.set('APP_URL', 'https://example.com/fairline/');

const seen: string[] = [];
const realFetch = globalThis.fetch;
const placed = new Date(Date.now() - 2 * 36e5).toISOString();
globalThis.fetch = (async (input: any, init?: any) => {
  const u = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  if (u.hostname !== 'api.sharpsports.io') return realFetch(input, init);
  seen.push(`${init?.method || 'GET'} ${u.pathname} ${init?.headers?.Authorization}`);
  if (u.pathname === '/v1/context') return new Response(JSON.stringify({ cid: 'CTX_123' }));
  if (u.pathname.endsWith('/bettorAccounts')) return new Response(JSON.stringify([{ id: 'BACT_1', book: { name: 'FanDuel' }, verified: true, paused: false, balance: 12550 }]));
  if (u.pathname.endsWith('/betSlips')) return new Response(JSON.stringify([
    { id: 'SLIP_A', book: { name: 'FanDuel' }, type: 'single', oddsAmerican: 135, atRisk: 400, status: 'completed', outcome: 'win', netProfit: 540, timePlaced: placed, timeClosed: placed, bets: [{ bookDescription: 'Pittsburgh Steelers ML', event: { name: 'Baltimore Ravens @ Pittsburgh Steelers', startTime: placed } }] },
    { id: 'SLIP_B', book: { name: 'Caesars Sportsbook' }, type: 'parlay', oddsAmerican: 264, atRisk: 1000, status: 'pending', outcome: null, timePlaced: placed, bets: [{ event: { name: 'A @ B' } }, { event: { name: 'C @ D' } }] },
  ]));
  return new Response('nope', { status: 404 });
}) as typeof fetch;

DB.bets = [{ id: 'logged1', user_id: 'u1', source: 'pick', external_id: null, created_at: new Date(Date.now() - 3 * 36e5).toISOString(), pick: 'Steelers ML', game: 'Baltimore Ravens at Pittsburgh Steelers', book: 'fanduel', price: 2.35, fair_p: 0.45, stake: 4, status: 'open', kind: 'normal' }];
DB.linked_accounts = [];

const call = async (action: string, headers: Record<string, string>, body = {}) => {
  const r = await realFetch('http://localhost:8000/?action=' + action, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) Deno.exitCode = 1; };
const user = { authorization: 'Bearer good-user-token' };

await import('../supabase/functions/sportsbooks/index.ts');
ok((await call('status', user)).body.enabled === false, 'reports linking as off until SharpSports keys are set');
ok((await call('link', user)).status === 503, 'refuses to link without keys');
Deno.env.set('SHARPSPORTS_PUBLIC_KEY', 'pub'); Deno.env.set('SHARPSPORTS_PRIVATE_KEY', 'priv');
ok((await call('status', {})).status === 401, 'rejects anonymous calls');
const link = await call('link', user, { redirectUrl: 'https://example.com/fairline/#setup' });
ok(link.body.url === 'https://ui.sharpsports.io/link/CTX_123', 'returns the hosted link page for this user');
ok(seen.some(s => s.startsWith('POST /v1/context Token pub')), 'creates the context with the public key');
const sync = await call('sync', user);
console.log('sync:', JSON.stringify(sync.body));
const a = DB.bets.find(b => b.id === 'logged1')!, p = DB.bets.find(b => b.external_id === 'SLIP_B');
ok(a.external_id === 'SLIP_A' && a.status === 'won' && a.pl === 5.4 && a.fair_p === 0.45, 'matches the slip to the pick you logged, keeps its fair chance, takes the result');
ok(!!p && p.kind === 'parlay' && p.status === 'open' && p.book === 'williamhill_us' && p.stake === 10 && p.user_id === 'u1', 'adds a new parlay from Caesars as an open bet');
ok(DB.linked_accounts.length === 1 && DB.linked_accounts[0].balance === 125.5 && DB.linked_accounts[0].book === 'fanduel', 'records the linked FanDuel account and balance');
await call('sync', user);
ok(DB.bets.length === 2, 'syncing again does not duplicate bets');
const all = await call('sync-all', { 'x-cron-secret': 's3cret' });
ok(all.body.users === 1, 'cron syncs every user with a linked account');
ok(seen.filter(s => s.includes('/betSlips')).every(s => s.includes('Token priv')), 'reads bets with the private key');
Deno.exit(Deno.exitCode ?? 0);
