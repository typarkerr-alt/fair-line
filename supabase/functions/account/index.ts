// Fair Line — account tools for the signed-in user.
//   POST ?action=export → { data } everything we store about you
//   POST ?action=delete → permanently deletes your account and data (body: { confirm: "DELETE" })
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
// Tables that hold rows for one user, keyed by user_id. All cascade from auth.users, but we clear them first so the result is explicit.
const USER_TABLES = ['user_settings', 'book_limits', 'bets', 'linked_accounts', 'subscriptions', 'live_waitlist', 'price_alerts', 'push_subs'];

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
  if (!token) return json({ error: 'Sign in first' }, 401);
  const { data: u, error: ue } = await sb.auth.getUser(token);
  if (ue || !u?.user) return json({ error: 'Sign in first' }, 401);
  const uid = u.user.id, action = new URL(req.url).searchParams.get('action');
  try {
    if (action === 'export') {
      const out: Record<string, unknown> = { account: { id: uid, email: u.user.email, created_at: u.user.created_at } };
      for (const t of USER_TABLES) { const { data } = await sb.from(t).select('*').eq('user_id', uid); out[t] = data ?? []; }
      return json({ data: out });
    }
    if (action === 'delete') {
      const body = await req.json().catch(() => ({}));
      if (body.confirm !== 'DELETE') return json({ error: 'Type DELETE to confirm' }, 400);
      const { data: adm } = await sb.from('admins').select('user_id').eq('user_id', uid).maybeSingle();
      if (adm) return json({ error: 'Admin accounts cannot be deleted from the app.' }, 403);
      for (const t of USER_TABLES) await sb.from(t).delete().eq('user_id', uid);
      const { error } = await sb.auth.admin.deleteUser(uid);
      if (error) throw error;
      return json({ ok: true });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
