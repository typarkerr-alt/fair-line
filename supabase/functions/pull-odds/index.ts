// Fair Line — pull-odds
// Called every 2 minutes by pg_cron (migrations/002_schedule.sql) and by the app's "Pull now" and
// "Send test alert" buttons. When a pull is due it:
//   1. pulls game lines for the app's sports, then player props for games starting soon
//   2. stores every price change (line movement) and the fair line over time
//   3. scores the whole market, flags stale lines and arbitrage, saves picks
//   4. scores again for each user who turned on alerts (their books, limits, thresholds) and pushes new ones
//   5. records closing line value for bets whose games have started
//   6. settles finished moneyline, spread and total bets from final scores
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as E from '../_shared/engine.js';
import * as PACE from '../_shared/pacing.js';
import { settleRows } from '../_shared/espn.ts';
import { fetchKalshi, kalshiQuotes } from '../_shared/kalshi.ts';
import { pushReady, pushTo } from '../_shared/push.ts';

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

async function notify(topic: string | null, title: string, message: string, click?: string | null) {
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

const userCfg = (u: Row, limits: Row[], now: number) => ({
  devig: u.devig, weighting: u.weighting, myBooks: new Set(u.my_books || []),
  limits: Object.fromEntries(limits.filter(l => l.user_id === u.user_id).map(l => [l.book, l])),
  minEv: Number(u.min_ev), minConf: Number(u.min_conf), bankroll: Number(u.bankroll), kelly: Number(u.kelly), cap: Number(u.cap), now,
});

async function run(force: boolean) {
  const cfg = await must(sb.from('app_config').select('*').eq('id', 1).single()) as Row;
  const now = Date.now(), at = new Date(now).toISOString();
  const iso = (ms: number) => new Date(ms).toISOString();

  // Pacing: spend the month's credits evenly in *game-day weighted* time (see _shared/pacing.js), so pulls land in the
  // evening and before kickoff instead of at 4am, and the allowance lasts exactly until it resets.
  const pace = async (lastAt: number, remainingNow: number | null) => {
    const paid = await must(sb.from('pull_log').select('at,credits_used,credits_remaining').gt('credits_used', 0).order('at', { ascending: false }).limit(5)) as Row[];
    const monthly = Number(cfg.monthly_credits ?? 500);
    // credits come back on the 1st: a "remaining" figure logged last month says nothing about this month
    const fresh = paid[0] && Date.parse(paid[0].at) >= PACE.resetBefore(now);
    const remaining = remainingNow ?? (fresh && paid[0].credits_remaining !== null ? Number(paid[0].credits_remaining) : monthly);
    const costs = paid.map(r => Number(r.credits_used)).filter(c => c > 0);
    const cost = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 6;
    const evs = await must(sb.from('events').select('commence_time').gt('commence_time', iso(now - 5 * 36e5)).lt('commence_time', iso(now + 14 * 864e5)).order('commence_time').limit(1000)) as Row[];
    const starts = evs.map(e => Date.parse(e.commence_time)).filter(Number.isFinite);
    const minGapMin = Math.min(45, Math.max(2, Number(cfg.poll_minutes_near ?? 45)));
    return { ...PACE.plan({ now, last: lastAt, remaining, cost, reserve: Number(cfg.credit_reserve ?? 15), starts, minGapMin }), remaining, cost };
  };
  // shown in the app as "Next refresh about 7:10 PM"; kept inside sport_pulled so no schema change is needed
  const savePlan = async (p: Row, force = false) => {
    const old = (cfg.sport_pulled || {})._plan;
    const next = new Date(p.nextAt).toISOString();
    if (!force && old && old.pulls_left === p.pullsLeft && Math.abs(Date.parse(old.next_at) - p.nextAt) < 10 * 60e3) return;
    const sp = { ...(cfg.sport_pulled || {}), _plan: { next_at: next, pulls_left: p.pullsLeft, per_day: Math.round(p.perDay * 10) / 10, reset_at: new Date(p.resetAt).toISOString(), exhausted: !!p.exhausted, at: iso(now) } };
    await must(sb.from('app_config').update({ sport_pulled: sp }).eq('id', 1));
    cfg.sport_pulled = sp;
  };

  if (!force) {
    if (cfg.paused) return { skipped: 'paused' };
    const lastRow = await must(sb.from('pull_log').select('at').order('at', { ascending: false }).limit(1)) as Row[];
    const p = await pace(lastRow[0] ? Date.parse(lastRow[0].at) : 0, null);
    if (!p.due) { await savePlan(p); return { skipped: p.exhausted ? 'credit budget used up' : 'not due', next: iso(p.nextAt), pulls_left: p.pullsLeft }; }
  }

  const notes: string[] = [];
  const softBooks: string[] = cfg.books || E.DEFAULT_BOOKS;
  const books = [...new Set([...softBooks, ...(cfg.sharp_books || [])])];

  // 1. game lines. The schedule lookup is free, so first find which sports have a game soon, then refresh only the few
  //    that matter most this time: sports with a game inside 6 hours first, then whichever was refreshed longest ago.
  //    That keeps credit use flat however many sports are switched on.
  const pulledAt: Record<string, string> = { ...(cfg.sport_pulled || {}) };
  const cands: { sport: string; soon: boolean; last: number }[] = [];
  for (const sport of cfg.sports || []) {
    let upcoming = true, soon = false;
    try {
      const sched = await odds(`/sports/${sport}/events`, { dateFormat: 'iso' }) as Row[];
      const ts = sched.map(e => Date.parse(e.commence_time)).filter(t => t > now - 4.5 * 36e5);
      upcoming = ts.some(t => t < now + 36 * 36e5);
      soon = ts.some(t => t < now + 6 * 36e5);
    } catch (_) { /* unknown schedule: treat as a candidate */ }
    if (!upcoming && !force) { notes.push(`${sport}: no games soon, skipped`); continue; }
    cands.push({ sport, soon, last: pulledAt[sport] ? Date.parse(pulledAt[sport]) : 0 });
  }
  cands.sort((a, b) => Number(b.soon) - Number(a.soon) || a.last - b.last);
  const maxSports = Math.max(1, Number(cfg.max_sports_per_pull ?? 2));
  if (cands.length > maxSports) notes.push(`rotating: ${cands.slice(maxSports).map(c => c.sport).join(', ')} next`);
  for (const { sport } of cands.slice(0, maxSports)) {
    try {
      const data = await odds(`/sports/${sport}/odds/`, { bookmakers: books.join(','), markets: 'h2h,spreads,totals', oddsFormat: 'decimal', includeLinks: 'true' });
      const { events, quotes } = E.normalize(data, at);
      pulledAt[sport] = at;
      if (!events.length) continue;
      try { (quotes as Record<string, unknown>[]).push(...kalshiQuotes(events, await fetchKalshi(sport), at)); } catch (e) { notes.push('kalshi: ' + String((e as Error).message || e)); } // optional source: never block the pull
      await upsert('events', events.map((e: Row) => ({ ...e, updated_at: at })), 'id');
      await storeQuotes(events.map((e: Row) => e.id), E.MAIN_MARKETS, quotes, at);
    } catch (e) { notes.push(String((e as Error).message || e)); }
  }
  cfg.sport_pulled = { ...pulledAt, _plan: (cfg.sport_pulled || {})._plan };
  await must(sb.from('app_config').update({ sport_pulled: cfg.sport_pulled }).eq('id', 1));

  // 1b. player props for games starting soon (priced per game, so the costly part)
  if (cfg.props_on) {
    const evs = await must(sb.from('events').select('id,sport_key,commence_time,props_pulled_at').gt('commence_time', at).lt('commence_time', iso(now + Number(cfg.props_window_hours) * 36e5)).order('commence_time').limit(cfg.props_max_events)) as Row[];
    const propBooks = [...new Set([...softBooks.slice(0, 8), 'pinnacle', 'novig'])].slice(0, 10);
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

  // 2–3. score the whole market (every soft book counts as bettable here)
  const evRows = await all((f, t) => sb.from('events').select('*').gt('commence_time', iso(now - 4.5 * 36e5)).range(f, t));
  const evMap = new Map(evRows.map(e => [e.id, e]));
  const prices: Row[] = [];
  for (const ids of chunks([...evMap.keys()], 40)) prices.push(...await all((f, t) => sb.from('prices').select('*').in('event_id', ids).range(f, t)));
  const groups = E.groupQuotes(prices, evMap);
  const market = { devig: 'power', weighting: 'sharp', myBooks: new Set(softBooks), limits: {}, minEv: 0.005, minConf: 0.5, bankroll: 1000, kelly: 0.25, cap: 0.03, now };
  const { picks, arbs, fairs } = E.computePicks(groups, market);

  // fair line over time: log a point whenever it moves 0.2 points or more
  const latest = new Map<string, Row>();
  for (const ids of chunks([...evMap.keys()], 40)) for (const r of await all((f, t) => sb.from('fair_latest').select('fkey,fair').in('event_id', ids).range(f, t))) latest.set(r.fkey, r);
  const moved = fairs.filter((x: Row) => { const o = latest.get(x.fkey); return !o || Math.abs(Number(o.fair) - x.fair) >= 0.002; });
  await insert('fair_history', moved.map((x: Row) => ({ fkey: x.fkey, event_id: x.event_id, fair: x.fair, at })));
  await upsert('fair_latest', moved.map((x: Row) => ({ fkey: x.fkey, event_id: x.event_id, fair: x.fair, at })), 'fkey');

  // each alerting user's own picks
  const subRows = await must(sb.from('push_subs').select('*')) as Row[];
  const subsOf = (id: string) => subRows.filter(s => s.user_id === id);
  const canPush = await pushReady(sb, env('VAPID_SUBJECT') || 'mailto:alerts@fairline.app').catch(() => false);
  // one place to deliver: the user's ntfy topic and every device they enabled push on
  const deliver = async (u: Row, title: string, message: string, click?: string | null): Promise<boolean> => {
    const a = await notify(u.ntfy_topic, title, message, click);
    const b = canPush && subsOf(u.user_id).length ? await pushTo(sb, subsOf(u.user_id), { title, body: message, url: env('APP_URL') || undefined }) > 0 : false;
    return a || b;
  };
  const users = (await must(sb.from('user_settings').select('*').neq('alert_grade', 'off')) as Row[]).filter(u => u.ntfy_topic || subsOf(u.user_id).length);
  const limits = users.length ? await must(sb.from('book_limits').select('*').in('user_id', users.map(u => u.user_id))) as Row[] : [];
  const perUser = users.map(u => ({ u, ...E.computePicks(groups, userCfg(u, limits, now)) }));

  // stale lines: the fair line moved our way after the book last changed its price
  const ids = [...new Set([...picks.map((p: Row) => p.id), ...perUser.flatMap(x => x.picks.map((p: Row) => p.id))])];
  const hist = new Map<string, Row[]>();
  for (const c of chunks(ids, 40)) {
    for (const r of await all((f, t) => sb.from('fair_history').select('fkey,fair,at').in('fkey', c).gt('at', iso(now - 6 * 36e5)).order('at').range(f, t))) {
      if (!hist.has(r.fkey)) hist.set(r.fkey, []);
      hist.get(r.fkey)!.push(r);
    }
  }
  E.markStale(picks, hist, now);

  const keep = ['id', 'kind', 'event_id', 'sport_key', 'sport_title', 'market', 'outcome', 'point', 'label', 'game', 'commence_time', 'book', 'price', 'link', 'changed', 'fair_p', 'fair_all', 'se', 'ev', 'conf', 'grade', 'stake', 'books', 'stale', 'move', 'score', 'profit', 'legs'];
  const pickRows = [...picks.slice(0, 400), ...arbs].map((p: Row) => ({ ...Object.fromEntries(keep.map(k => [k, p[k] ?? null])), stale: !!p.stale, move: p.move ?? 0, active: true, updated_at: at }));
  await upsert('picks', pickRows, 'id');
  await must(sb.from('picks').update({ active: false }).eq('active', true).lt('updated_at', at));

  // 4. alerts, per user
  let sent = 0;
  for (const { u, picks: up, arbs: ua } of perUser) {
    E.markStale(up, hist, now);
    const th = E.GRADE_RANK[u.alert_grade as 'A'] ?? 99;
    const cands: Row[] = [
      ...(u.alert_arbs ? ua : []),
      ...up.filter((p: Row) => E.GRADE_RANK[p.grade as 'A'] >= th || (u.alert_stale && p.stale && E.GRADE_RANK[p.grade as 'A'] >= 2)),
    ];
    if (!cands.length) continue;
    const keyOf = (c: Row) => u.user_id + '|' + (c.kind === 'arb' ? c.id + '|' + c.legs.map((l: Row) => l.price).join('/') : c.id + '|' + c.price + '|' + c.grade + (c.stale ? '|stale' : ''));
    const done = new Set((await must(sb.from('alerts_sent').select('key').in('key', cands.map(keyOf))) as Row[]).map(r => r.key));
    let n = 0;
    for (const c of cands) {
      const k = keyOf(c);
      if (done.has(k) || n >= 5) continue;
      const ok = c.kind === 'arb'
        ? await deliver(u, `Sure profit +${(c.profit * 100).toFixed(2)}%`, c.legs.map((l: Row) => `${l.label} ${E.fAm(l.price)} at ${E.bookName(l.book)} (${Math.round(l.share * 100)}%)`).join('\n') + `\n${c.game}`, c.legs[0].link)
        : await deliver(u, `${c.stale ? 'Stale line · ' : ''}Grade ${c.grade}: ${c.label} ${E.fAm(c.price)}`, `${E.bookName(c.book)} · EV +${(c.ev * 100).toFixed(1)}% · ${Math.round(c.conf * 100)}% confidence · bet $${c.stake}\n${c.game}`, c.link);
      if (ok) { n++; sent++; await must(sb.from('alerts_sent').upsert({ key: k, sent_at: at })); }
    }
  }

  // 4b. price alerts: "tell me when this reaches +105"
  try {
    const open = await must(sb.from('price_alerts').select('*').eq('active', true)) as Row[];
    for (const a of open) {
      if (a.commence_time && Date.parse(a.commence_time) < now) { await must(sb.from('price_alerts').update({ active: false }).eq('id', a.id)); continue; }
      const g = groups.find((x: Row) => x.event.id === a.event_id && x.market === a.market);
      const i = g ? g.outcomes.findIndex((o: Row) => o.key === a.outcome) : -1;
      if (!g || i < 0) continue;
      const u = (await must(sb.from('user_settings').select('*').eq('user_id', a.user_id).limit(1)) as Row[])[0];
      if (!u) continue;
      let best: { b: string; d: number } | null = null;
      for (const b of (u.my_books || []) as string[]) { const d = (g.L as Record<string, number[]>)[b]?.[i]; if (d && (!best || d > best.d)) best = { b, d }; }
      if (!best || best.d < Number(a.target) - 1e-9) continue;
      const ok = await deliver(u, `Price alert: ${a.label} ${E.fAm(best.d)}`, `${E.bookName(best.b)} now pays ${E.fAm(best.d)}, at or above your ${E.fAm(Number(a.target))} target. ${a.game || ''}`.trim());
      if (ok) { sent++; await must(sb.from('price_alerts').update({ active: false, fired_at: at }).eq('id', a.id)); }
    }
  } catch (e) { notes.push('price alerts: ' + String((e as Error).message || e)); }

  // 5. closing line value for bets whose games have started
  const needClv = await must(sb.from('bets').select('id,event_id,market,outcome,book,price,event_start').eq('clv_checked', false).lte('event_start', at).not('event_id', 'is', null).limit(60)) as Row[];
  for (const b of needClv) {
    const fh = await must(sb.from('fair_history').select('fair').eq('fkey', E.fairKey(b.event_id, b.market, b.outcome)).lte('at', b.event_start).order('at', { ascending: false }).limit(1)) as Row[];
    const ph = await must(sb.from('price_history').select('price').eq('event_id', b.event_id).eq('market', b.market).eq('outcome', b.outcome).eq('book', b.book).lte('at', b.event_start).order('at', { ascending: false }).limit(1)) as Row[];
    const upd: Row = { clv_checked: true };
    if (fh[0]) { upd.closing_fair = Number(fh[0].fair); upd.clv = E.clvOf(Number(b.price), upd.closing_fair); }
    if (ph[0]) upd.closing_price = Number(ph[0].price);
    await must(sb.from('bets').update(upd).eq('id', b.id));
  }

  // 5b. scorecard: grade our own recommendations against the closing fair line (price is the last one we saw before the game)
  try {
    const recorded = new Set((await must(sb.from('pick_results').select('id').gt('commence_time', iso(now - 5 * 864e5))) as Row[]).map(r => r.id));
    const started = await must(sb.from('picks').select('id,event_id,sport_key,sport_title,market,outcome,point,label,game,grade,book,price,fair_p,ev,commence_time').eq('kind', 'ev').lte('commence_time', at).gt('commence_time', iso(now - 3 * 864e5)).limit(300)) as Row[];
    const fresh: Row[] = [];
    for (const p of started) {
      if (recorded.has(p.id)) continue;
      const fh = await must(sb.from('fair_history').select('fair').eq('fkey', p.id).lte('at', p.commence_time).order('at', { ascending: false }).limit(1)) as Row[];
      if (!fh[0]) continue;
      const closing = Number(fh[0].fair), clv = E.clvOf(Number(p.price), closing);
      fresh.push({ ...p, closing_fair: closing, clv, beat: clv > 0, recorded_at: at });
    }
    // 010_pick_results_wins.sql adds sport_key/outcome/point; until it is run, keep recording the closing-line grade without them
    try { await upsert('pick_results', fresh, 'id'); }
    catch (_) { await upsert('pick_results', fresh.map(({ sport_key: _a, outcome: _b, point: _c, ...r }) => r), 'id'); }
  } catch (e) { notes.push('scorecard: ' + String((e as Error).message || e)); }

  // 5c. did each recommended bet win? Final scores come from ESPN's free scoreboard, so this costs no Odds API credits.
  try {
    const gate = (cfg.sport_pulled || {})._picksettle;
    if (!gate || now - Date.parse(gate) > 55 * 60e3) {
      const open = await must(sb.from('pick_results').select('id,sport_key,market,outcome,point,game,commence_time').is('result', null).in('market', E.MAIN_MARKETS).lt('commence_time', iso(now - 3 * 36e5)).gt('commence_time', iso(now - 4 * 864e5)).limit(400)) as Row[];
      const done = await settleRows(open.filter(r => r.sport_key));
      for (const d of done) await must(sb.from('pick_results').update({ result: d.result, settled_at: at }).eq('id', d.id));
      cfg.sport_pulled = { ...(cfg.sport_pulled || {}), _picksettle: at };
      await must(sb.from('app_config').update({ sport_pulled: cfg.sport_pulled }).eq('id', 1));
      if (done.length) notes.push(`graded ${done.length} bet(s) win/loss`);
    }
  } catch (e) { const m = String((e as Error).message || e); if (!/result|sport_key|column/i.test(m)) notes.push('win/loss: ' + m); }

  // 6. settle finished game-line bets from scores, at most every 30 minutes
  let settled = 0;
  if (!cfg.last_scores_at || now - Date.parse(cfg.last_scores_at) > 30 * 60e3) {
    const open = await must(sb.from('bets').select('*').eq('status', 'open').neq('source', 'sportsbook').in('market', E.MAIN_MARKETS).lt('event_start', iso(now - 2 * 36e5)).gt('event_start', iso(now - 3 * 864e5))) as Row[];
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
    await must(sb.from('app_config').update({ last_scores_at: at }).eq('id', 1));
  }

  const log = { at, credits_used: credits.used, credits_remaining: credits.remaining, events: evMap.size, picks: picks.length, arbs: arbs.length, alerts: sent, note: notes.join(' | ').slice(0, 900) || (settled ? `Settled ${settled} bet(s)` : null) };
  await must(sb.from('pull_log').insert(log));
  try { await savePlan(await pace(Date.now(), credits.remaining), true); } catch (e) { console.error('plan: ' + String((e as Error).message || e)); }
  return log;
}

const cronOk = async (h: string | null) => {
  if (!h) return false;
  if (env('CRON_SECRET')) return h === env('CRON_SECRET');
  try { const { data } = await sb.rpc('check_cron_secret', { s: h }); return data === true; } catch (_) { return false; }
};
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  // Callers: the cron job (shared secret) or a signed-in user. Pulling on demand is for admins only.
  const isCron = await cronOk(req.headers.get('x-cron-secret'));
  let user: Row | null = null;
  if (!isCron) {
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (tok) { const { data } = await sb.auth.getUser(tok); user = data?.user ?? null; }
    if (!user) return json({ error: 'unauthorized' }, 401);
  }
  const action = new URL(req.url).searchParams.get('action') || 'cron';
  try {
    if (action === 'test-alert') {
      if (!user) return json({ error: 'sign in first' }, 400);
      const s = await must(sb.from('user_settings').select('ntfy_topic').eq('user_id', user.id).single()) as Row;
      const ok = await notify(s?.ntfy_topic, 'Fair Line test', 'Alerts are working. Top picks and sure-profit bets will show up here.');
      return json({ sent: ok, reason: ok ? null : s?.ntfy_topic ? 'ntfy refused the message' : 'Add your ntfy topic in Settings first' });
    }
    if (user) {
      const adm = await must(sb.from('admins').select('user_id').eq('user_id', user.id)) as Row[];
      if (!adm.length) return json({ error: 'only an admin can pull odds on demand' }, 403);
    }
    return json(await run(action === 'pull'));
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
