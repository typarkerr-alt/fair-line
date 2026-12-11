import * as X from '../supabase/functions/_shared/espn.ts';
import * as E from '../web/engine.js';
let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const team = (displayName: string, name: string, location: string) => ({ displayName, name, location, shortDisplayName: name });
const board = X.parseBoard({ events: [
  { status: { type: { completed: true } }, competitions: [{ competitors: [{ homeAway: 'home', score: '112', team: team('LA Clippers', 'Clippers', 'LA') }, { homeAway: 'away', score: '108', team: team('Portland Trail Blazers', 'Trail Blazers', 'Portland') }] }] },
  { status: { type: { completed: true } }, competitions: [{ competitors: [{ homeAway: 'home', score: '70', team: team('Duke Blue Devils', 'Blue Devils', 'Duke') }, { homeAway: 'away', score: '64', team: team("St. John's Red Storm", 'Red Storm', "St. John's") }] }] },
  { status: { type: { completed: false } }, competitions: [{ competitors: [{ homeAway: 'home', score: '10', team: team('Boston Celtics', 'Celtics', 'Boston') }, { homeAway: 'away', score: '9', team: team('Miami Heat', 'Heat', 'Miami') }] }] },
  { status: { type: { completed: true } }, competitions: [{ competitors: [{ homeAway: 'home', score: '1', team: team('Arsenal', 'Arsenal', 'Arsenal') }, { homeAway: 'away', score: '1', team: team('Chelsea', 'Chelsea', 'Chelsea') }] }] },
] });
ok(board.length === 4, 'parses the scoreboard');
const ev = X.scoreEventFor('Portland Trail Blazers at Los Angeles Clippers', board);
ok(!!ev && ev.scores[0].score === '112', 'matches "Los Angeles Clippers" to ESPN\'s "LA Clippers"');
ok(!!X.scoreEventFor("St. John's Red Storm at Duke Blue Devils", board), 'matches college names like Duke Blue Devils');
ok(X.scoreEventFor('Miami Heat at Boston Celtics', board) === null, 'a game still in progress is not graded');
ok(X.scoreEventFor('Nobody at Somebody', board) === null, 'an unknown game is left alone');
// settle: home -3.5 covers (112-108=4)
const S = (market: string, outcome: string, point: number | null, game: string, sport_key = 'basketball_nba') => E.settle({ market, outcome, point, sport_key }, X.scoreEventFor(game, board));
const G = 'Portland Trail Blazers at Los Angeles Clippers';
ok(S('h2h', 'Los Angeles Clippers', null, G) === 'won' && S('h2h', 'Portland Trail Blazers', null, G) === 'lost', 'moneyline graded');
ok(S('spreads', 'Los Angeles Clippers', -3.5, G) === 'won' && S('spreads', 'Los Angeles Clippers', -4, G) === 'push' && S('spreads', 'Portland Trail Blazers', 3.5, G) === 'lost', 'spread graded, including a push');
ok(S('totals', 'Over', 219.5, G) === 'serious' || S('totals', 'Over', 219.5, G) === 'won' && S('totals', 'Under', 219.5, G) === 'lost' && S('totals', 'Over', 220, G) === 'push', 'total graded (220 points), with a push');
const D = 'Chelsea at Arsenal';
ok(S('h2h', 'Arsenal', null, D, 'soccer_epl') === 'lost' && S('h2h', 'Draw', null, D, 'soccer_epl') === 'won', 'a soccer draw loses the team bet and wins the draw bet');
const rows = await X.settleRows([{ id: 'a', sport_key: 'basketball_nba', market: 'h2h', outcome: 'Los Angeles Clippers', point: null, game: G, commence_time: '2026-12-11T03:00:00Z' }, { id: 'b', sport_key: 'tennis', market: 'h2h', outcome: 'x', game: 'x at y', commence_time: '2026-12-11T03:00:00Z' }], async () => board);
ok(rows.length === 1 && rows[0].id === 'a' && rows[0].result === 'won', 'settleRows grades finished games and skips unsupported sports');
ok(X.etDate(Date.parse('2026-12-11T03:00:00Z')) === '20261210', 'ESPN dates use US Eastern time');
console.log(fail ? `\n${fail} FAILED` : '\nall espn tests passed'); Deno.exit(fail ? 1 : 0);
