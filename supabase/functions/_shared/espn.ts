// Fair Line — free final scores from ESPN's public scoreboard, used to record whether recommended bets won.
// (The Odds API charges credits for scores, and the free plan has none to spare.)
import * as E from './engine.js';

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
export const ESPN_PATH: Record<string, string> = {
  americanfootball_nfl: 'football/nfl', americanfootball_ncaaf: 'football/college-football',
  basketball_nba: 'basketball/nba', basketball_ncaab: 'basketball/mens-college-basketball',
  icehockey_nhl: 'hockey/nhl', baseball_mlb: 'baseball/mlb',
  soccer_epl: 'soccer/eng.1', soccer_usa_mls: 'soccer/usa.1', soccer_spain_la_liga: 'soccer/esp.1',
};
const GROUPS: Record<string, string> = { basketball_ncaab: '50', americanfootball_ncaaf: '80' };

export const etDate = (ms: number) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  return p.replace(/-/g, '');
};
const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

export type Game = { completed: boolean; home: Row; away: Row; hs: number; as: number };
export function parseBoard(j: Row): Game[] {
  const out: Game[] = [];
  for (const ev of j?.events || []) {
    const c = ev?.competitions?.[0]; if (!c) continue;
    const h = c.competitors?.find((x: Row) => x.homeAway === 'home'), a = c.competitors?.find((x: Row) => x.homeAway === 'away');
    if (!h || !a) continue;
    out.push({ completed: !!(ev.status?.type?.completed ?? c.status?.type?.completed), home: h.team || {}, away: a.team || {}, hs: Number(h.score), as: Number(a.score) });
  }
  return out;
}
// Does an Odds API team name ("Los Angeles Clippers") refer to this ESPN team?
export function sameTeam(oddsName: string, t: Row): boolean {
  const al = (x: string) => norm(x).replace(/^la /, 'los angeles ').replace(/\bst\b/g, 'saint');
  const n = al(oddsName);
  if (!n) return false;
  const nick = al(t.name), loc = al(t.location);
  if ([t.displayName, t.shortDisplayName, nick && loc ? `${loc} ${nick}` : ''].some(x => x && al(x) === n)) return true;
  // "Duke Blue Devils" vs ESPN location "Duke" + nickname "Blue Devils"
  return !!(nick && loc && n.endsWith(' ' + nick) && (n.startsWith(loc) || loc.startsWith(n.split(' ')[0])));
}
// Build the score record E.settle expects, from "Away at Home" and the day's board.
export function scoreEventFor(game: string, board: Game[]): Row | null {
  const m = String(game || '').match(/^(.*) at (.*)$/); if (!m) return null;
  const [, away, home] = m;
  const g = board.find(x => sameTeam(home, x.home) && sameTeam(away, x.away));
  if (!g || !g.completed || !Number.isFinite(g.hs) || !Number.isFinite(g.as)) return null;
  return { completed: true, home_team: home, away_team: away, scores: [{ name: home, score: String(g.hs) }, { name: away, score: String(g.as) }] };
}
export async function boardFor(sportKey: string, ms: number): Promise<Game[]> {
  const path = ESPN_PATH[sportKey]; if (!path) return [];
  const g = GROUPS[sportKey] ? `&groups=${GROUPS[sportKey]}&limit=400` : '';
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${etDate(ms)}${g}`);
  if (!r.ok) throw new Error(`ESPN ${r.status}`);
  return parseBoard(await r.json());
}
// rows: pick_results rows still open. Returns [{id, result}] for the ones that finished.
export async function settleRows(rows: Row[], board = boardFor): Promise<{ id: string; result: string }[]> {
  const out: { id: string; result: string }[] = [], cache = new Map<string, Game[]>();
  for (const r of rows) {
    if (!ESPN_PATH[r.sport_key]) continue;
    const ms = Date.parse(r.commence_time), k = r.sport_key + '|' + etDate(ms);
    if (!cache.has(k)) cache.set(k, await board(r.sport_key, ms).catch(() => []));
    const ev = scoreEventFor(r.game, cache.get(k)!);
    if (!ev) continue;
    const res = E.settle({ market: r.market, outcome: r.outcome, point: r.point, sport_key: r.sport_key }, ev);
    if (res) out.push({ id: r.id, result: res });
  }
  return out;
}
