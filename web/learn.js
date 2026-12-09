// Learn tab: short lessons plus a simulator that shows the law of large numbers.
import * as E from './engine.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = x => (x < 0 ? '−$' : '$') + Math.abs(Math.round(x)).toLocaleString('en-US');

export const LESSONS = [
  ['What is a “fair” line?', 'Every sportsbook builds a margin (the vig) into its prices, so the chances implied by a book add up to more than 100%. Remove that margin and you get the book’s honest opinion. Blend several books, giving the sharpest the most weight, and you get the fair line.'],
  ['What does +EV mean?', 'EV is expected value: what a bet earns on average if you could make it many times. A +2% bet earns about $2 per $100 staked on average. It does not mean this bet wins. It means the price is better than the true chance deserves.'],
  ['Why do sharp books matter?', 'Sharp books like Pinnacle, Circa and Novig welcome big, informed bets and keep thin margins, so their prices are the closest thing to the truth. Soft books chase casual bettors and are slower to update, which is where the edges come from.'],
  ['What is confidence?', 'Books never agree perfectly. Confidence is the chance that the fair price really beats the price you can get, given how much the books disagree. A big edge with disagreeing books can be less reliable than a small edge with books in tight agreement.'],
  ['Why bet small? (Kelly)', 'Even with an edge, betting too much risks ruin. The Kelly formula gives the growth-maximizing size, but full Kelly swings wildly. Fair Line suggests a quarter of it, capped as a share of your bankroll, which gives up little growth and cuts the swings a lot.'],
  ['Why does it take hundreds of bets?', 'With a 2% edge, the average bet earns a few cents on the dollar while a single result swings by a whole stake. Luck dominates short runs and skill (the edge) only shows through over many bets. Try the simulator below.'],
  ['How do I know it is working?', 'Compare the price you took with the closing line, the final price before the game. If you keep beating it (positive closing line value), your bets were good value even when some lose. The Bets tab tracks this for you.'],
  ['What Fair Line cannot do', 'It does not predict who wins, it cannot place bets for you, and prices change in minutes, so always confirm the price at the sportsbook. Sportsbooks may limit winning accounts. Bet only what you can afford to lose.'],
];

export const GLOSSARY = [
  ['Moneyline', 'A bet on who wins the game, with no point spread.'],
  ['Spread', 'The winner is judged after giving one team a head start in points. Betting −3.5 means your team must win by 4 or more.'],
  ['Total (over/under)', 'A bet on whether the two teams’ combined score finishes above or below a number.'],
  ['Prop', 'A bet on one player or event inside a game, like a player’s points total.'],
  ['American odds', '+150 means a $100 bet wins $150. −150 means you must bet $150 to win $100.'],
  ['Implied probability', 'The win chance an odds price needs to break even. −110 needs 52.4%.'],
  ['Vig / margin / hold', 'The sportsbook’s built-in cut. It is why two even sides each pay a little less than fair.'],
  ['Fair line', 'The odds with the margin removed, blended across books and weighted toward the sharpest.'],
  ['Sharp book', 'A sportsbook that takes big bets from winning players, so its prices are hard to beat and close to the truth.'],
  ['+EV (positive expected value)', 'A bet whose price beats its true chance, so it earns money on average over many bets.'],
  ['Kelly', 'A formula for how much to bet when you have an edge. Fair Line uses a quarter of it to stay safe.'],
  ['CLV (closing line value)', 'Whether you got a better price than the final one before the game. Beating it often is the best sign of a real edge.'],
  ['Arbitrage', 'Betting both sides at different books so you win a little no matter what. Rare, and books often limit people who do it.'],
  ['Middle', 'Two bets on different numbers that can both win if the result lands between them.'],
  ['Parlay', 'Several bets tied together. All must win to get paid. The margin stacks up, so parlays are usually poor value.'],
  ['Push', 'A tie with the number, where your stake is returned.'],
];
export function glossaryHTML() {
  return GLOSSARY.map(([t, b]) => `<div class="gl"><b>${esc(t)}</b><span>${esc(b)}</span></div>`).join('');
}

export function lessonsHTML() {
  return LESSONS.map(([t, b], i) => `<details class="card lesson"${i === 0 ? ' open' : ''}><summary>${esc(t)}</summary><p>${esc(b)}</p></details>`).join('');
}

// Monte Carlo: n bets at a given price and edge, many random runs.
export function simulate({ edge, price, n, stake }, runs = 500, show = 24) {
  const d = price, p = Math.min(0.99, (1 + edge) / d);
  const paths = [], finals = [];
  for (let r = 0; r < runs; r++) {
    let bank = 0; const path = r < show ? [0] : null;
    for (let i = 0; i < n; i++) { bank += Math.random() < p ? stake * (d - 1) : -stake; if (path) path.push(bank); }
    if (path) paths.push(path);
    finals.push(bank);
  }
  finals.sort((a, b) => a - b);
  const pos = finals.filter(f => f > 0).length / runs;
  return { paths, expected: n * stake * edge, median: finals[Math.floor(runs / 2)], lo: finals[Math.floor(runs * 0.1)], hi: finals[Math.floor(runs * 0.9)], pos, p };
}

export function drawSim(svg, s, n) {
  const W = svg.clientWidth || 340, H = svg.clientHeight || 220, ml = 8, mr = 8, mt = 10, mb = 20;
  const all = s.paths.flat().concat([s.expected, 0]);
  let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
  const x = i => ml + (W - ml - mr) * i / n, y = v => mt + (H - mt - mb) * (hi - v) / (hi - lo);
  const d = path => path.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1)).join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)" stroke-width="1.5"/>
    ${s.paths.map(p => `<path d="${d(p)}" fill="none" stroke="var(--mute)" stroke-opacity=".35" stroke-width="1.2"/>`).join('')}
    <line x1="${x(0)}" y1="${y(0)}" x2="${x(n)}" y2="${y(s.expected)}" stroke="var(--acc)" stroke-width="3"/>
    <text x="${ml}" y="${H - 5}" style="fill:var(--mute);font-size:11px">0 bets</text><text x="${W - mr}" y="${H - 5}" text-anchor="end" style="fill:var(--mute);font-size:11px">${n} bets</text>
    <text x="${W - mr - 4}" y="${Math.max(mt + 12, y(s.expected) - 8)}" text-anchor="end" style="fill:var(--acci);font-weight:700;font-size:12px">Expected ${usd(s.expected)}</text>`;
}

export function simSummary(s, n, stake) {
  const risk = Math.round((1 - s.pos) * 100);
  return `After ${n} bets of ${usd(stake)}: expected <b>${usd(s.expected)}</b>. Out of 500 simulated runs, <b>${Math.round(s.pos * 100)}%</b> finished ahead and ${risk}% finished behind. A typical run lands between ${usd(s.lo)} and ${usd(s.hi)}.`;
}

export function runSim(inputs) { return simulate({ edge: inputs.edge / 100, price: E.parseAm(inputs.odds) ? E.toDec(E.parseAm(inputs.odds)) : 2, n: inputs.n, stake: inputs.stake }); }
