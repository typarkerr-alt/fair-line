// Demo data so the app runs before you connect Supabase. Built in the same shape The Odds API returns,
// then fed through the same engine as live data.
import * as E from './engine.js';

let seed = 1;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const gs = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
const r5 = d => E.toDec(Math.round(E.toAm(d) / 5) * 5);
const quote = (p, v, n) => { const q = p.map(x => Math.min(0.97, Math.max(0.03, x + n * gs()))); const s = q.reduce((a, b) => a + b, 0); return q.map(x => r5(1 / (x / s * (1 + v)))); };

const SOFT = [['draftkings', 0.046], ['fanduel', 0.044], ['betmgm', 0.05], ['williamhill_us', 0.048], ['fanatics', 0.045], ['betrivers', 0.052], ['espnbet', 0.05], ['hardrockbet', 0.042]];
const SHARP = [['pinnacle', 0.022, 0.004], ['circasports', 0.03, 0.006], ['novig', 0.02, 0.005]];
// [sport_key, title, away, home, home win chance, home spread, total, hours from now]
const GAMES = [
  ['basketball_nba', 'NBA', 'Milwaukee Bucks', 'Minnesota Timberwolves', 0.58, -3.5, 223.5, -0.7],
  ['basketball_nba', 'NBA', 'Denver Nuggets', 'Phoenix Suns', 0.46, 1.5, 229.5, 1.6],
  ['basketball_nba', 'NBA', 'Boston Celtics', 'New York Knicks', 0.52, -1.5, 221.5, 2.2],
  ['basketball_nba', 'NBA', 'Los Angeles Lakers', 'Golden State Warriors', 0.55, -2.5, 226.5, 25],
  ['icehockey_nhl', 'NHL', 'Colorado Avalanche', 'Vegas Golden Knights', 0.53, -1.5, 6.5, 2.5],
  ['icehockey_nhl', 'NHL', 'Edmonton Oilers', 'Utah Mammoth', 0.47, 1.5, 6.5, 24],
  ['americanfootball_nfl', 'NFL', 'Arizona Cardinals', 'Seattle Seahawks', 0.68, -6.5, 44.5, 68],
  ['americanfootball_nfl', 'NFL', 'Buffalo Bills', 'Kansas City Chiefs', 0.55, -1.5, 47.5, 140],
  ['americanfootball_nfl', 'NFL', 'Baltimore Ravens', 'Pittsburgh Steelers', 0.44, 2, 41.5, 164],
];
const PLAYERS = {
  'Phoenix Suns': [['Devin Booker', 26.5], ['Kevin Durant', 25.5], ['Bradley Beal', 17.5]],
  'Denver Nuggets': [['Nikola Jokic', 27.5], ['Jamal Murray', 21.5], ['Michael Porter Jr.', 16.5]],
  'New York Knicks': [['Jalen Brunson', 27.5], ['Karl-Anthony Towns', 24.5], ['OG Anunoby', 15.5]],
  'Boston Celtics': [['Jayson Tatum', 27.5], ['Jaylen Brown', 23.5], ['Derrick White', 15.5]],
};
const PROP_SCALE = { player_points: 1, player_rebounds: 0.32, player_assists: 0.24 };

function book(key, markets) { return { key, title: E.bookName(key), markets }; }
function mkt(key, outcomes) { return { key, outcomes }; }

// The raw API-shaped feed (also used by the backend test).
export function demoApi() {
  seed = 20261207;
  const base = new Date(); base.setMinutes(0, 0, 0);
  const api = [];
  GAMES.forEach(([sk, st, away, home, ph, sp, tot, h], i) => {
    const ps = 0.5 + gs() * 0.012, po = 0.5 + gs() * 0.012;
    const bms = [];
    for (const [k, v, n = 0.016] of [...SOFT, ...SHARP]) {
      const ml = quote([1 - ph, ph], v, n), s = quote([1 - ps, ps], v, n), t = quote([po, 1 - po], v, n);
      bms.push(book(k, [
        mkt('h2h', [{ name: away, price: ml[0] }, { name: home, price: ml[1] }]),
        mkt('spreads', [{ name: away, price: s[0], point: -sp }, { name: home, price: s[1], point: sp }]),
        mkt('totals', [{ name: 'Over', price: t[0], point: tot }, { name: 'Under', price: t[1], point: tot }]),
      ]));
    }
    api.push({ id: 'demo' + i, sport_key: sk, sport_title: st, commence_time: new Date(base.getTime() + h * 36e5).toISOString(), home_team: home, away_team: away, bookmakers: bms });
    // player props for two NBA games; Pinnacle rarely posts props through the feed, so leave it out
    if (PLAYERS[home]) {
      const pb = [];
      for (const [k, v, n = 0.017] of [...SOFT, ['novig', 0.025, 0.008]]) {
        const ms = [];
        for (const m of Object.keys(PROP_SCALE)) {
          const outs = [];
          for (const [pl, line] of [...PLAYERS[home], ...PLAYERS[away]]) {
            const pt = Math.floor(line * PROP_SCALE[m]) + 0.5;
            const po2 = 0.5 + ((pl.length * 7 + m.length) % 9 - 4) * 0.006;
            const [o, u] = quote([po2, 1 - po2], v, n);
            outs.push({ name: 'Over', description: pl, price: o, point: pt }, { name: 'Under', description: pl, price: u, point: pt });
          }
          ms.push(mkt(m, outs));
        }
        pb.push(book(k, ms));
      }
      api.push({ id: 'demo' + i, sport_key: sk, sport_title: st, commence_time: new Date(base.getTime() + h * 36e5).toISOString(), home_team: home, away_team: away, bookmakers: pb });
    }
  });
  return api;
}

export function demoData() {
  const api = demoApi();
  const at = new Date(Date.now() - 90e3).toISOString();
  const { events, quotes } = E.normalize(api, at);
  const evMap = new Map();
  for (const e of events) evMap.set(e.id, e);
  // every quote "changed" a while ago at a random point, which is what the line history would show
  seed = 77;
  for (const q of quotes) q.changed_at = new Date(Date.now() - (2 + rnd() * 40) * 60e3).toISOString();
  return { events: evMap, quotes };
}

// Fake fair-line history: everything flat, except one pick where the sharp books moved and the soft book didn't.
export function demoHistory(picks) {
  const hist = new Map();
  const target = picks.find(p => p.market === 'h2h' && Date.parse(p.commence_time) > Date.now());
  if (target) {
    target.changed = new Date(Date.now() - 26 * 60e3).toISOString();
    hist.set(target.id, [
      { fair: target.fair_all - 0.024, at: new Date(Date.now() - 50 * 60e3).toISOString() },
      { fair: target.fair_all - 0.011, at: new Date(Date.now() - 14 * 60e3).toISOString() },
      { fair: target.fair_all, at: new Date(Date.now() - 4 * 60e3).toISOString() },
    ]);
  }
  return hist;
}

// 150 settled sample bets with closing line value, to show how the tracker reads.
export function demoBets() {
  seed = 99;
  const A = [-125, -115, -110, -105, 100, 105, 110, 120, 135, 150, 165];
  const out = [];
  for (let i = 0; i < 150; i++) {
    const price = E.toDec(A[Math.floor(rnd() * A.length)]);
    const fair_p = Math.min(0.95, (1 / price) * (1.02 + rnd() * 0.035));
    const clv = 0.012 + gs() * 0.035; // typical: small positive average, wide spread bet to bet
    out.push({ id: 'sample' + i, sample: true, created_at: new Date(Date.now() - (150 - i) * 864e5 / 3).toISOString(), pick: 'Sample bet', book: 'fanduel', price, fair_p, stake: 20 + Math.round(rnd() * 4) * 5, kind: 'normal', status: rnd() < fair_p ? 'won' : 'lost', closing_fair: (1 + clv) / price, clv, auto_settled: true });
  }
  return out;
}
