// Evidence and plain-English explanations for a pick. Pure functions: no network, no DOM lookups.
import * as E from './engine.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = (x, n = 0) => (x * 100).toFixed(n) + '%';
const usd0 = x => (x < 0 ? '−$' : '$') + Math.abs(Math.round(x)).toLocaleString('en-US');

export function findGroup(groups, p) {
  for (const g of groups) {
    if (g.event.id !== p.event_id || g.market !== p.market) continue;
    for (let i = 0; i < g.outcomes.length; i++) if (E.fairKey(g.event.id, g.market, g.outcomes[i].key) === p.id) return { g, i };
  }
  return null;
}

// How much to trust this pick, from how many books agree and how many of them are sharp.
export function quality(n, sharpN, se) {
  if (n >= 5 && sharpN >= 2 && se <= 0.02) return { key: 'strong', label: 'Strong evidence', note: 'Many books, including sharp ones, agree on the fair price.' };
  if (n >= 4 && sharpN >= 1 && se <= 0.03) return { key: 'ok', label: 'Decent evidence', note: 'Enough books to trust, though only a little sharp-book support.' };
  return { key: 'thin', label: 'Thin evidence', note: 'Few books or no sharp book. Treat this as a lead and double-check the price.' };
}

export function evidence(p, groups, cfg) {
  const f = findGroup(groups, p);
  if (!f) return null;
  const a = E.analyze(f.g, cfg), o = a.outs[f.i];
  const rows = a.books.map(b => ({ b, prob: a.dv[b][f.i], price: f.g.L[b][f.i], sharp: !!E.SHARP_W[b], self: b === p.book }));
  const others = rows.filter(r => !r.self);
  if (!others.length) return null;
  const probs = others.map(r => r.prob);
  const sharpN = others.filter(r => r.sharp).length;
  const se = o.se ?? p.se ?? 0.03;
  return { rows, lo: Math.min(...probs), hi: Math.max(...probs), n: others.length, sharpN, se, q: quality(others.length, sharpN, se) };
}

// Dollars, not just percentages: what a run of 100 identical bets looks like.
export function hundredBets(p) {
  const d = p.price, s = p.stake, fp = p.fair_p;
  const exp = s * p.ev * 100;
  const sd = 10 * s * d * Math.sqrt(fp * (1 - fp));
  return { exp, lo: exp - sd, hi: exp + sd };
}

export function steps(p, e) {
  const name = E.bookName(p.book);
  const h = hundredBets(p);
  const items = [
    'We removed each sportsbook’s built-in profit margin, so every number below is a true chance.',
    e ? `The other ${e.n} books put this at ${pc(e.lo, 1)} to ${pc(e.hi, 1)}. Counting the sharpest books most, the fair chance is <b>${pc(p.fair_p, 1)}</b>.` : `Other books put the fair chance at <b>${pc(p.fair_p, 1)}</b>.`,
    `${esc(name)} pays ${E.fAm(p.price)}, which only needs ${pc(1 / p.price, 1)} to break even. That gap is your edge: <b>${(p.ev >= 0 ? '+' : '−') + Math.abs(p.ev * 100).toFixed(1)}%</b>.`,
  ];
  const money = `Make this exact bet 100 times at ${usd0(p.stake)} and you’d expect about <b>${usd0(h.exp)}</b> profit (a normal range is ${usd0(h.lo)} to ${usd0(h.hi)}). One bet can lose. The edge shows up over many bets.`;
  return { items, money };
}

// A row of dots on a shared probability line: where each book thinks the true chance is.
export function evidenceHTML(e, p, pullAt) {
  const all = [...e.rows.map(r => r.prob), p.fair_p, 1 / p.price];
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = Math.max(0.01, (hi - lo) * 0.15); lo -= pad; hi += pad;
  const x = v => (((v - lo) / (hi - lo)) * 100).toFixed(1);
  const sorted = e.rows.slice().sort((a, b) => (b.self - a.self) || (b.sharp - a.sharp) || b.prob - a.prob);
  const age = pullAt ? Math.round((Date.now() - Date.parse(pullAt)) / 6e4) : null;
  const stale = age !== null && age > 90;
  const line = (v, cls) => `<i class="ml ${cls}" style="left:${x(v)}%"></i>`;
  return `<div class="ev2">
    <div class="evh"><span class="pill q-${e.q.key}">${esc(e.q.label)}</span><span class="mute">${e.n} books · ${e.sharpN} sharp</span></div>
    <p class="note" style="margin:0">${esc(e.q.note)}</p>
    <div class="dots" role="img" aria-label="Each book’s no-margin chance that ${esc(p.label)} wins">
      ${sorted.map(r => `<div class="dr${r.self ? ' me' : ''}"><span class="dn">${esc(E.bookAbbr(r.b))}${r.sharp ? '<sup>sharp</sup>' : ''}</span><span class="dt">${line(p.fair_p, 'fl')}${line(1 / p.price, 'im')}<i class="dd${r.sharp ? ' sh' : ''}${r.self ? ' me' : ''}" style="left:${x(r.prob)}%"></i></span><span class="dv num">${pc(r.prob, 1)}</span></div>`).join('')}
      <div class="dl"><span><i class="ml fl"></i>Fair ${pc(p.fair_p, 1)}</span><span><i class="ml im"></i>Price needs ${pc(1 / p.price, 1)}</span></div>
    </div>
    ${stale ? `<p class="warn">Prices were last checked ${age >= 120 ? Math.round(age / 60) + ' hours' : age + ' minutes'} ago and lines move. Confirm the price at the sportsbook before you bet.</p>` : ''}
  </div>`;
}

export function whyHTML(p, e) {
  const s = steps(p, e);
  return `<ol class="steps">${s.items.map(t => `<li>${t}</li>`).join('')}</ol><p class="money">${s.money}</p>`;
}

export function shareText(p) {
  return `${p.label} ${E.fAm(p.price)} at ${E.bookName(p.book)}: ${(p.ev * 100).toFixed(1)}% edge, fair chance ${pc(p.fair_p, 1)} (${p.game}). Found with Fair Line.`;
}
