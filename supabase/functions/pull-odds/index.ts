// Fair Line — pull-odds
// Called every 2 minutes by pg_cron (see migrations/002_schedule.sql), and by the app's
// "Pull now" and "Send test alert" buttons. Each run, when a pull is due, it:
//   1. pulls game lines for your sports, then player props for games starting soon
//   2. stores every price change (line movement) and the fair line over time
//   3. scores every bet at your books, flags stale lines and arbitrage, saves picks
//   4. pushes new top picks to your phone through ntfy
//   5. records closing line value for bets whose games have started
//   6. settles finished moneyline, spread and total bets from final scores
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as E from '../_shared/engine.js';

const API = 'https://api.the-odds-api.com/v4';
const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const credits = { remaining: null as number | null, used: 0 };

async function odds(path: string, params: Record<string, string>) {
  const u = new URL(API + path);
  u.searchParams.set('apiKey', env('ODDS_API_KEY'));
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u);
  const rem = r.headers.get('x-requests-remaining'), last = r.headers.get('x-requests-last');
  if (rem !== null) credits.remaining = Number(rem);
  if (last) credits.used += Number(last);
  if (!r.ok) throw new Error(`Odds API ${r.status} on ${path}: ${(await r.text()).slice(0, 160)}`);
  return r.json();
}

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(JSON.stringify(error));
  return data;
}
async function upsert(table: string, rows: Row[], onConflict: string) {
  for (let i = 0; i < rows.length; i += 500) await must(sb.from(table).upsert(rows.slice(i, i + 500), { onConflict }));
}
async function insert(table: string, rows: Row[]) {
  for (let i = 0; i < rows.length; i += 500) await must(sb.from(table).insert(rows.slice(i, i + 500)));
}
// Read every row, 1000 at a time.
async function all(build: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>) {
  const out: Row[] = [];
  for (let f = 0; ; f += 1000) {
    const d = (await must(build(f, f + 999))) || [];
    out.push(...d);
    if (d.length < 1000) break;
  }
  return out;
}
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function notify(title: string, message: string, click?: string | null) {
  const topic = env('NTFY_TOPIC');
  if (!topic) return false;
  const app = env('APP_URL');
  const r = await fetch('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic, title, message, priority: 4, tags: ['chart_with_upwards_trend'],
      click: click || app || undefined,
      actions: app ? [{ action: 'view', label: 'Open Fair Line', url: app }] : undefined,
    }),
  });
  return r.ok;
}

// Save quotes, log every price that changed, and drop prices a book no longer offers.
async function storeQuotes(eventIds: string[], markets: string[], quotes: Row[], at: string) {
  if (!eventIds.length) return;
  const existing: Row[] = [];
  for (const ids of chunks(eventIds, 40)) existing.push(...await all((f, t) => sb.from('prices').select('event_id,market,outcome,book,point,price,changed_at').in('event_id', ids).in('market', markets).range(f, t)));
  const old = new Map(existing.map(r => [`${r.event_id}|${r.market}|${r.outcome}|${r.book}`, r]));
  const rows = new Map<string, Row>(), hist: Row[] = [];
  for (const q of quotes) {
    const k = `${q.event_id}|${q.market}|${q.outcome}|${q.book}`;
    if (rows.has(k)) continue;
    const o = old.get(k);
    const changed = !o || Number(o.price) !== q.price || String(o.point ?? '') !== String(q.point ?? '');
    if (changed) hist.push({ event_id: q.event_id, market: q.market, outcome: q.outcome, book: q.book, point: q.point, price: q.price, at });
    rows.set(k, { event_id: q.event_id, market: q.market, outcome: q.outcome, book: q.book, point: q.point, price: q.price, link: q.link, seen_at: at, changed_at: changed ? at : o!.changed_at });
  }
  await upsert('prices', [...rows.values()], 'event_id,market,outcome,book');
  await insert('price_history', hist);
  for (const ids of chunks(eventIds, 40)) await must(sb.from('prices').delete().in('event_id', ids).in('market', markets).lt('seen_at', at));
}

async function run(force: boolean) {
  const cfg = await must(sb.from('settings').select('*').eq('id', 1).single()) as Row;
  const now = Date.now(), at = new Date(now).toISOString();
  const iso = (ms: number) => new Date(ms).toISOString();

  if (!force) {
    if (cfg.paused) return { skipped: 'paused' };
    const last = await must(sb.from('pull_log').select('at').order('at', { ascending: false }).limit(1)) as Row[];
    const { count } = await sb.from('events').select('id', { count: 'exact', head: true }).gt('commence_time', iso(now - 4.5 * 36e5)).lt('commence_time', iso(now + 3 * 36e5));
    const mins = count ? cfg.poll_minutes_near : cfg.poll_minutes_far;
    if (last[0] && now - Date.parse(last[0].at) < mins * 60e3 - 20e3) return { skipped: 'not due' };
  }

  const notes: string[] = [];
  const myBooks: string[] = cfg.my_books || [];
  const books = [...new Set([...myBooks, ...(cfg.sharp_books || [])])];

  // 1. game lines
  for (const sport of cfg.sports || []) {
    try {
      const data = await odds(`/sports/${sport}/odds/`, { bookmakers: books.join(','), markets: 'h2h,spreads,totals', oddsFormat: 'decimal', includeLinks: 'true' });
      const { events, quotes } = E.normalize(data, at);
      if (!events.length) continue;
      await upsert('events', events.map((e: Row) => ({ ...e, updated_at: at })), 'id');
      await storeQuotes(events.map((e: Row) => e.id), E.MAIN_MARKETS, quotes, at);
    } catch (e) { notes.push(String((e as Error).message || e)); }
  }

  // 1b. player props for games starting soon (props are priced per game, so this is the costly part)
  if (cfg.props_on) {
    const evs = await must(sb.from('events').select('id,sport_key,commence_time,props_pulled_at').gt('commence_time', at).lt('commence_time', iso(now + Number(cfg.props_window_hours) * 36e5)).order('commence_time').limit(cfg.props_max_events)) as Row[];
    const propBooks = [...new Set([...myBooks, 'pinnacle', 'novig'])].slice(0, 10);
    for (const ev of evs) {
      const mk = (E.PROP_MARKETS as Record<string, string[]>)[ev.sport_key];
      if (!mk) continue;
      if (!force && ev.props_pulled_at && now - Date.parse(ev.props_pulled_at) < cfg.props_minutes * 60e3 - 20e3) continue;
      try {
        const data = await odds(`/sports/${ev.sport_key}/events/${ev.id}/odds`, { bookmakers: propBooks.join(','), markets: mk.join(','), oddsFormat: 'decimal', includeLinks: 'true' });
        const { quotes } = E.normalize([data], at);
        await storeQuotes([ev.id], mk, quotes, at);
        await must(sb.from('events').update({ props_pulled_at: at }).eq('id', ev.id));
      } catch (e) { notes.push(String((e as Error).message || e)); }
    }
  }

  // 2–3. score everything for games that haven't finished
  const evRows = await all((f, t) => sb.from('events').select('*').gt('commence_time', iso(now - 4.5 * 36e5)).range(f, t));
  const evMap = new Map(evRows.map(e => [e.id, e]));
  const prices: Row[] = [];
  for (const ids of chunks([...evMap.keys()], 40)) prices.push(...await all((f, t) => sb.from('prices').select('*').in('event_id', ids).range(f, t)));
  const limitsRows = await must(sb.from('book_limits').select('*')) as Row[];
  const ecfg = {
    devig: cfg.devig, weighting: cfg.weighting, myBooks: new Set(myBooks),
    limits: Object.fromEntries(limitsRows.map(l => [l.book, l])),
    minEv: Number(cfg.min_ev), minConf: Number(cfg.min_conf), bankroll: Number(cfg.bankroll), kelly: Number(cfg.kelly), cap: Number(cfg.cap), now,
  };
  const groups = E.groupQuotes(prices, evMap);
  const { picks, arbs, fairs } = E.computePicks(groups, ecfg);

  // fair line over time: log a point whenever it moves 0.2 points or more
  const latest = new Map<string, Row>();
  for (const ids of chunks([...evMap.keys()], 40)) for (const r of await all((f, t) => sb.from('fair_latest').select('fkey,fair').in('event_id', ids).range(f, t))) latest.set(r.fkey, r);
  const moved = fairs.filter((x: Row) => { const o = latest.get(x.fkey); return !o || Math.abs(Number(o.fair) - x.fair) >= 0.002; });
  await insert('fair_history', moved.map((x: Row) => ({ fkey: x.fkey, event_id: x.event_id, fair: x.fair, at })));
  await upsert('fair_latest', moved.map((x: Row) => ({ fkey: x.fkey, event_id: x.event_id, fair: x.fair, at })), 'fkey');

  // stale lines: the fair line moved our way after this book last changed its price
  const hist = new Map<string, Row[]>();
  for (const ids of chunks(picks.map((p: Row) => p.id), 40)) {
    for (const r of await all((f, t) => sb.from('fair_history').select('fkey,fair,at').in('fkey', ids).gt('at', iso(now - 6 * 36e5)).order('at').range(f, t))) {
      if (!hist.has(r.fkey)) hist.set(r.fkey, []);
      hist.get(r.fkey)!.push(r);
    }
  }
  E.markStale(picks, hist, now);

  const keep = ['id', 'kind', 'event_id', 'sport_key', 'sport_title', 'market', 'outcome', 'point', 'label', 'game', 'commence_time', 'book', 'price', 'link', 'changed', 'fair_p', 'fair_all', 'se', 'ev', 'conf', 'grade', 'stake', 'books', 'stale', 'move', 'score', 'profit', 'legs'];
  const pickRows = [...picks.slice(0, 300), ...arbs].map((p: Row) => ({ ...Object.fromEntries(keep.map(k => [k, p[k] ?? null])), stale: !!p.stale, move: p.move ?? 0, active: true, updated_at: at }));
  await upsert('picks', pickRows, 'id');
  await must(sb.from('picks').update({ active: false }).eq('active', true).lt('updated_at', at));

  // 4. alerts
  let sent = 0;
  const th = cfg.alert_grade === 'off' ? 99 : E.GRADE_RANK[cfg.alert_grade as 'A'];
  const cands: Row[] = [
    ...(cfg.alert_arbs ? arbs : []),
    ...picks.filter((p: Row) => E.GRADE_RANK[p.grade as 'A'] >= th || (cfg.alert_stale && p.stale && E.GRADE_RANK[p.grade as 'A'] >= 2)),
  ];
  if (cands.length) {
    const keyOf = (c: Row) => c.kind === 'arb' ? c.id + '|' + c.legs.map((l: Row) => l.price).join('/') : c.id + '|' + c.price + '|' + c.grade + (c.stale ? '|stale' : ''); // re-alert when a pick upgrades or turns stale
    const keys = cands.map(keyOf);
    const done = new Set((await must(sb.from('alerts_sent').select('key').in('key', keys)) as Row[]).map(r => r.key));
    for (const c of cands) {
      const k = keyOf(c);
      if (done.has(k) || sent >= 5) continue;
      const ok = c.kind === 'arb'
        ? await notify(`Sure profit +${(c.profit * 100).toFixed(2)}%`, c.legs.map((l: Row) => `${l.label} ${E.fAm(l.price)} at ${E.bookName(l.book)} (${Math.round(l.share * 100)}%)`).join('\n') + `\n${c.game}`, c.legs[0].link)
        : await notify(`${c.stale ? 'Stale line · ' : ''}Grade ${c.grade}: ${c.label} ${E.fAm(c.price)}`, `${E.bookName(c.book)} · EV +${(c.ev * 100).toFixed(1)}% · ${Math.round(c.conf * 100)}% confidence · bet $${c.stake}\n${c.game}`, c.link);
      if (ok) { sent++; await must(sb.from('alerts_sent').upsert({ key: k, sent_at: at })); }
    }
  }

  // 5. closing line value for bets whose games have started
  const needClv = await must(sb.from('bets').select('id,event_id,market,outcome,book,price,event_start').eq('clv_checked', false).lte('event_start', at).not('event_id', 'is', null).limit(40)) as Row[];
  for (const b of needClv) {
    const fh = await must(sb.from('fair_history').select('fair').eq('fkey', E.fairKey(b.event_id, b.market, b.outcome)).lte('at', b.event_start).order('at', { ascending: false }).limit(1)) as Row[];
    const ph = await must(sb.from('price_history').select('price').eq('event_id', b.event_id).eq('market', b.market).eq('outcome', b.outcome).eq('book', b.book).lte('at', b.event_start).order('at', { ascending: false }).limit(1)) as Row[];
    const upd: Row = { clv_checked: true };
    if (fh[0]) { upd.closing_fair = Number(fh[0].fair); upd.clv = E.clvOf(Number(b.price), upd.closing_fair); }
    if (ph[0]) upd.closing_price = Number(ph[0].price);
    await must(sb.from('bets').update(upd).eq('id', b.id));
  }

  // 6. settle finished game-line bets from scores, at most every 30 minutes
  let settled = 0;
  if (!cfg.last_scores_at || now - Date.parse(cfg.last_scores_at) > 30 * 60e3) {
    const open = await must(sb.from('bets').select('*').eq('status', 'open').in('market', E.MAIN_MARKETS).lt('event_start', iso(now - 2 * 36e5)).gt('event_start', iso(now - 3 * 864e5))) as Row[];
    for (const sport of [...new Set(open.map(b => b.sport_key).filter(Boolean))]) {
      try {
        const scores = await odds(`/sports/${sport}/scores/`, { daysFrom: '3' }) as Row[];
        const m = new Map(scores.map(s => [s.id, s]));
        for (const b of open.filter(x => x.sport_key === sport)) {
          const r = E.settle(b, m.get(b.event_id));
          if (r) { settled++; await must(sb.from('bets').update({ status: r, settled_at: at, auto_settled: true }).eq('id', b.id)); }
        }
      } catch (e) { notes.push(String((e as Error).message || e)); }
    }
    await must(sb.from('settings').update({ last_scores_at: at }).eq('id', 1));
  }

  const log = { at, credits_used: credits.used, credits_remaining: credits.remaining, events: evMap.size, picks: picks.length, arbs: arbs.length, alerts: sent, note: notes.join(' | ').slice(0, 900) || (settled ? `Settled ${settled} bet(s)` : null) };
  await must(sb.from('pull_log').insert(log));
  return log;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  // Allowed callers: the cron job (shared secret) or a signed-in app user.
  let ok = !!env('CRON_SECRET') && req.headers.get('x-cron-secret') === env('CRON_SECRET');
  if (!ok) {
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (tok) { const { data } = await sb.auth.getUser(tok); ok = !!data?.user; }
  }
  if (!ok) return json({ error: 'unauthorized' }, 401);
  const action = new URL(req.url).searchParams.get('action') || 'cron';
  try {
    if (action === 'test-alert') {
      const sentOk = await notify('Fair Line test', 'Alerts are working. Top picks and sure-profit bets will show up here.');
      return json({ sent: sentOk, reason: sentOk ? null : env('NTFY_TOPIC') ? 'ntfy refused the message' : 'NTFY_TOPIC secret is not set' });
    }
    return json(await run(action === 'pull'));
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
