// Fair Line — sportsbooks
// Lets users link their sportsbook accounts through SharpSports BetSync. Users sign in to each sportsbook
// on SharpSports' hosted page; Fair Line never sees or stores their passwords. Linked bets sync into the
// user's bet tracker.
//   POST ?action=status    → { enabled } (is SharpSports configured?)
//   POST ?action=link      → { url } for the hosted "link a sportsbook" page (body: { redirectUrl })
//   POST ?action=sync      → pull the signed-in user's bets now
//   POST ?action=sync-all  → cron only: pull bets for every user with a linked account
// Secrets: SHARPSPORTS_PUBLIC_KEY, SHARPSPORTS_PRIVATE_KEY (and CRON_SECRET for the schedule).
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as E from '../_shared/engine.js';

const SS = 'https://api.sharpsports.io/v1';
const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const enabled = () => !!env('SHARPSPORTS_PUBLIC_KEY') && !!env('SHARPSPORTS_PRIVATE_KEY');

async function ss(path: string, init: RequestInit & { key: 'public' | 'private' }) {
  const key = init.key === 'public' ? env('SHARPSPORTS_PUBLIC_KEY') : env('SHARPSPORTS_PRIVATE_KEY');
  const r = await fetch(SS + path, { ...init, headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`SharpSports ${r.status} on ${path}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const list = (x: unknown): Row[] => (Array.isArray(x) ? x : x && typeof x === 'object' && Array.isArray((x as Row).data) ? (x as Row).data : x && typeof x === 'object' && Array.isArray((x as Row).results) ? (x as Row).results : []);

async function syncUser(userId: string) {
  const at = new Date().toISOString();
  // linked accounts (book, verified, balance)
  let accounts: Row[] = [];
  try { accounts = list(await ss(`/bettors/${encodeURIComponent(userId)}/bettorAccounts`, { method: 'GET', key: 'private' })); } catch (_) { /* no accounts yet */ }
  if (accounts.length) {
    const rows = accounts.map(a => {
      const name = (a.book && a.book.name) || a.bookName || '';
      return { user_id: userId, account_id: String(a.id), book: E.bookKeyFromName(name) || name, book_name: name, verified: a.verified ?? null, paused: a.paused ?? null, balance: a.balance !== undefined && a.balance !== null ? Number(a.balance) / 100 : null, synced_at: at };
    });
    const { error } = await sb.from('linked_accounts').upsert(rows, { onConflict: 'user_id,account_id' });
    if (error) throw new Error(JSON.stringify(error));
  }
  // bets from the last 30 days
  const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const slips = list(await ss(`/bettors/${encodeURIComponent(userId)}/betSlips?limit=200&timePlacedStart=${since}`, { method: 'GET', key: 'private' }));
  const { data: mine, error: e1 } = await sb.from('bets').select('*').eq('user_id', userId).gte('created_at', new Date(Date.now() - 31 * 864e5).toISOString());
  if (e1) throw new Error(JSON.stringify(e1));
  let added = 0, updated = 0;
  for (const s of slips) {
    const row = E.fromSharpSlip(s);
    if (!row) continue;
    const already = (mine || []).find(b => b.external_id === row.external_id);
    const logged = already || E.matchLogged(row, mine || []);
    if (logged) {
      // keep the fair chance we logged with the pick; take the sportsbook's stake, status and profit
      const patch = { external_id: row.external_id, stake: row.stake, status: row.status, pl: row.pl, settled_at: row.settled_at, auto_settled: row.auto_settled };
      const { error } = await sb.from('bets').update(patch).eq('id', logged.id);
      if (error) throw new Error(JSON.stringify(error));
      logged.external_id = row.external_id;
      updated++;
    } else {
      const { error } = await sb.from('bets').insert({ ...row, user_id: userId });
      if (error) throw new Error(JSON.stringify(error));
      added++;
    }
  }
  return { accounts: accounts.length, slips: slips.length, added, updated };
}

const cronOk = async (h: string | null) => {
  if (!h) return false;
  if (env('CRON_SECRET')) return h === env('CRON_SECRET');
  try { const { data } = await sb.rpc('check_cron_secret', { s: h }); return data === true; } catch (_) { return false; }
};
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const action = new URL(req.url).searchParams.get('action') || 'status';
  const isCron = await cronOk(req.headers.get('x-cron-secret'));
  let user: Row | null = null;
  if (!isCron) {
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (tok) { const { data } = await sb.auth.getUser(tok); user = data?.user ?? null; }
    if (!user) return json({ error: 'unauthorized' }, 401);
  }
  try {
    if (action === 'status') return json({ enabled: enabled() });
    if (!enabled()) return json({ error: 'Linking sportsbooks is not switched on yet: the app owner needs to add SharpSports keys.' }, 503);
    if (action === 'link' && user) {
      const body = await req.json().catch(() => ({}));
      const redirectUrl = typeof body.redirectUrl === 'string' && body.redirectUrl.startsWith('https://') ? body.redirectUrl : env('APP_URL') || undefined;
      const r = await ss('/context', { method: 'POST', key: 'public', body: JSON.stringify({ internalId: user.id, redirectUrl, uiMode: 'system' }) });
      const cid = r && (r.cid || r.id || r.contextId);
      if (!cid) throw new Error('SharpSports did not return a context id');
      return json({ url: `https://ui.sharpsports.io/link/${cid}` });
    }
    if (action === 'sync' && user) return json(await syncUser(user.id));
    if (action === 'sync-all' && isCron) {
      const { data } = await sb.from('linked_accounts').select('user_id');
      const ids = [...new Set((data || []).map(r => r.user_id))];
      const out: Row = {};
      for (const id of ids) { try { out[id] = await syncUser(id); } catch (e) { out[id] = { error: String((e as Error).message || e) }; } }
      return json({ users: ids.length, results: out });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
