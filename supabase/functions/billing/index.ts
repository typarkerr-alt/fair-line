// Fair Line — billing ($5/month, 30-day free trial) via Stripe Checkout.
//   POST ?action=checkout  → { url } Stripe Checkout (signed-in user; body: { returnUrl })
//   POST ?action=portal    → { url } Stripe customer portal to manage/cancel
//   POST ?action=webhook   → Stripe webhook (verified by signature)
// Secrets: STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

async function stripe(path: string, params?: Record<string, string>, method = 'POST'): Promise<Row> {
  const r = await fetch('https://api.stripe.com/v1' + path, {
    method, headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : new URLSearchParams(params || {}),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${j?.error?.message || 'error'}`);
  return j;
}

async function verify(raw: string, header: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=') as [string, string]));
  const t = parts.t, v1 = parts.v1;
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('STRIPE_WEBHOOK_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${raw}`)));
  const hex = [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === v1;
}

const iso = (s?: number | null) => (s ? new Date(s * 1000).toISOString() : null);
async function saveSub(sub: Row, userId?: string) {
  const uid = userId || sub.metadata?.user_id;
  if (!uid) return;
  await sb.from('subscriptions').upsert({
    user_id: uid, stripe_customer_id: String(sub.customer), stripe_subscription_id: sub.id, status: sub.status,
    trial_end: iso(sub.trial_end), current_period_end: iso(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end),
    cancel_at_period_end: !!sub.cancel_at_period_end, updated_at: new Date().toISOString(),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const action = new URL(req.url).searchParams.get('action') || '';
  try {
    if (action === 'webhook') {
      const raw = await req.text();
      if (!(await verify(raw, req.headers.get('stripe-signature') || ''))) return json({ error: 'bad signature' }, 400);
      const ev = JSON.parse(raw);
      const o = ev.data.object as Row;
      if (ev.type === 'checkout.session.completed' && o.subscription) {
        await saveSub(await stripe(`/subscriptions/${o.subscription}`, undefined, 'GET'), o.client_reference_id);
      } else if (ev.type.startsWith('customer.subscription.')) {
        await saveSub(o);
      }
      return json({ received: true });
    }

    const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
    const { data: u } = await sb.auth.getUser(token);
    const user = u?.user;
    if (!user) return json({ error: 'Sign in first' }, 401);
    const body = await req.json().catch(() => ({}));
    const back = String(body.returnUrl || env('APP_URL'));
    const { data: row } = await sb.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle();

    if (action === 'checkout') {
      if (row && ['trialing', 'active'].includes(row.status)) return json({ error: 'You already have an active plan.' }, 400);
      const p: Record<string, string> = {
        mode: 'subscription', client_reference_id: user.id, customer_email: row?.stripe_customer_id ? '' : user.email || '',
        'line_items[0][price]': env('STRIPE_PRICE_ID'), 'line_items[0][quantity]': '1',
        'subscription_data[trial_period_days]': row ? '0' : '30',   // free month for first-time subscribers only
        'subscription_data[metadata][user_id]': user.id,
        'payment_method_collection': 'always', success_url: back + (back.includes('?') ? '&' : '?') + 'billing=ok', cancel_url: back,
        allow_promotion_codes: 'true',
      };
      if (row?.stripe_customer_id) { p.customer = row.stripe_customer_id; delete p.customer_email; }
      if (!p.customer_email) delete p.customer_email;
      const s = await stripe('/checkout/sessions', p);
      return json({ url: s.url });
    }
    if (action === 'portal') {
      if (!row?.stripe_customer_id) return json({ error: 'No subscription yet.' }, 400);
      const s = await stripe('/billing_portal/sessions', { customer: row.stripe_customer_id, return_url: back });
      return json({ url: s.url });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
