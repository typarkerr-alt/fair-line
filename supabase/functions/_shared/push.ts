// Web push delivery. Keys are created once and kept in the `vapid` table (server-only).
import webpush from 'npm:web-push@3.6.7';

// deno-lint-ignore no-explicit-any
type SB = any;
let ready = false;

export async function pushReady(sb: SB, subject: string): Promise<boolean> {
  if (ready) return true;
  const { data } = await sb.from('vapid').select('public_key,private_key').eq('id', 1).maybeSingle();
  let k = data;
  if (!k) {
    const g = webpush.generateVAPIDKeys();
    k = { public_key: g.publicKey, private_key: g.privateKey };
    const { error } = await sb.from('vapid').upsert({ id: 1, ...k });
    if (error) return false;
    await sb.from('app_config').update({ vapid_public: k.public_key }).eq('id', 1);
  }
  webpush.setVapidDetails(subject, k.public_key, k.private_key);
  ready = true;
  return true;
}

/** Sends to every subscription of one user. Returns how many were delivered; dead subscriptions are removed. */
export async function pushTo(sb: SB, // deno-lint-ignore no-explicit-any
  subs: any[], payload: { title: string; body: string; url?: string }): Promise<number> {
  let ok = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from('push_subs').delete().eq('endpoint', s.endpoint);
    }
  }
  return ok;
}
