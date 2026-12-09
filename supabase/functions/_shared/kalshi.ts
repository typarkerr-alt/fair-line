// Kalshi (free public API, no key) as an extra sharp price source for moneylines.
// Only used when a market is liquid: tight spread and real open interest. Thin markets are ignored.
export const KALSHI_SERIES: Record<string, string> = {
  americanfootball_nfl: 'KXNFLGAME', basketball_nba: 'KXNBAGAME', icehockey_nhl: 'KXNHLGAME', baseball_mlb: 'KXMLBGAME',
};
const BASE = 'https://api.elections.kalshi.com/trade-api/v2';
const MAX_SPREAD = 0.03, MIN_OI = 500;
type Row = Record<string, any>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
// Kalshi labels teams by city ("Denver"), or city plus the nickname's first letter when a city has two teams ("Los Angeles L").
export function teamMatches(label: string, team: string): boolean {
  const l = norm(label), t = norm(team);
  if (!l || !t) return false;
  const m = l.match(/^(.+) ([a-z])$/);
  if (m && t.startsWith(m[1] + ' ')) return t.slice(m[1].length + 1)[0] === m[2];
  return t === l || t.startsWith(l + ' ');
}

export function kalshiQuotes(events: Row[], markets: Row[], at: string): Row[] {
  const byEvent = new Map<string, Row[]>();
  for (const m of markets) {
    if (m.status !== 'active' && m.status !== 'open') continue;
    const bid = Number(m.yes_bid_dollars), ask = Number(m.yes_ask_dollars), oi = Number(m.open_interest_fp);
    if (!(bid > 0) || !(ask > bid) || ask - bid > MAX_SPREAD + 1e-9 || !(oi >= MIN_OI)) continue;
    (byEvent.get(m.event_ticker) || byEvent.set(m.event_ticker, []).get(m.event_ticker)!).push(m);
  }
  const out: Row[] = [];
  for (const e of events) {
    for (const ms of byEvent.values()) {
      if (ms.length !== 2) continue;
      const when = Date.parse(ms[0].expected_expiration_time || ms[0].occurrence_datetime || ms[0].close_time);
      if (Math.abs(when - Date.parse(e.commence_time)) > 2 * 864e5) continue;
      const home = ms.find(m => teamMatches(m.yes_sub_title, e.home)), away = ms.find(m => m !== home && teamMatches(m.yes_sub_title, e.away));
      if (!home || !away) continue;
      for (const [m, name] of [[away, e.away], [home, e.home]] as [Row, string][]) {
        const mid = (Number(m.yes_bid_dollars) + Number(m.yes_ask_dollars)) / 2;
        out.push({ event_id: e.id, market: 'h2h', outcome: name, name, desc: null, point: null, book: 'kalshi', price: Math.round((1 / mid) * 1000) / 1000, link: 'https://kalshi.com/markets/' + String(m.event_ticker).split('-')[0].toLowerCase(), seen_at: at });
      }
      break;
    }
  }
  return out;
}

export async function fetchKalshi(sport: string): Promise<Row[]> {
  const series = KALSHI_SERIES[sport];
  if (!series) return [];
  const res = await fetch(`${BASE}/markets?series_ticker=${series}&status=open&limit=1000`);
  if (!res.ok) throw new Error('kalshi ' + res.status);
  return ((await res.json()).markets || []) as Row[];
}
