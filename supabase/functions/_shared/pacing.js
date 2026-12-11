// Fair Line — odds pacing.
// The Odds API gives a fixed number of credits per month. Spreading pulls evenly wastes them overnight, so instead
// every hour of the month gets a weight (nights ~0, evenings high, the three hours before kickoff higher still, more
// when several games start together). Pulls are spaced evenly in that weighted time: the budget is spent exactly,
// but the pulls land when people are actually looking at lines.
export const STEP = 15 * 60e3;
const HOUR = 36e5;

// Weight by hour of day in US Eastern time (hour 0-23).
const PROFILE = [0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.4, 0.8, 0.8, 0.8, 1, 1, 1, 1, 1, 1.6, 1.6, 1.6, 1.6, 1.6, 1.6, 1.6];
const hourCache = new Map();
export function hourET(ms) {
  const k = Math.floor(ms / HOUR);
  let h = hourCache.get(k);
  if (h === undefined) {
    h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(k * HOUR)) % 24;
    if (hourCache.size > 5000) hourCache.clear();
    hourCache.set(k, h);
  }
  return h;
}

// starts: sorted array of known game start times (ms). Beyond the last known game, evenings get a typical bump.
export function makeWeight(starts, now) {
  const known = starts.length ? starts[starts.length - 1] : now;
  const count = (a, b) => { // starts in (a, b]
    let lo = 0, hi = starts.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] <= a) lo = m + 1; else hi = m; }
    const i = lo; hi = starts.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] <= b) lo = m + 1; else hi = m; }
    return lo - i;
  };
  return t => {
    let w = PROFILE[hourET(t)];
    const n = count(t, t + 3 * HOUR);
    if (n) w *= 1 + 2 * Math.min(1, n / 4);
    else if (t > known && hourET(t) >= 17) w *= 1.5;
    return w;
  };
}

// Weighted hours between a and b.
export function integral(w, a, b) {
  if (b <= a) return 0;
  let s = 0;
  for (let t = a; t < b; t += STEP) { const dt = Math.min(STEP, b - t); s += w(t + dt / 2) * (dt / HOUR); }
  return s;
}

export const resetAfter = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
export const resetBefore = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };

// o: { now, last (ms of last pull or 0), remaining (credits), cost (credits per pull), reserve, starts (sorted ms), minGapMin }
// returns { due, exhausted, pullsLeft, perDay, nextAt (ms), resetAt }
export function plan(o) {
  const { now, last = 0, remaining, cost, reserve = 15, starts = [] } = o;
  const minGap = Math.max(1, o.minGapMin ?? 45) * 60e3;
  const resetAt = resetAfter(now);
  const pullsLeft = Math.floor((remaining - reserve) / Math.max(1, cost));
  const daysLeft = Math.max(0.05, (resetAt - now) / 864e5);
  if (pullsLeft < 1) return { due: false, exhausted: true, pullsLeft: 0, perDay: 0, nextAt: resetAt, resetAt };
  const w = makeWeight(starts, now);
  const interval = integral(w, now, resetAt) / pullsLeft;      // weighted hours that should pass between pulls
  const elapsed = last ? integral(w, last, now) : Infinity;    // weighted hours since the last one
  const gapOk = !last || now - last >= minGap;
  const perDay = pullsLeft / daysLeft;
  // a quiet-night safety net: if the budget allows a pull a day, never go more than 14 hours with game lines this stale
  const stale = perDay >= 1 && last && now - last > 14 * HOUR && starts.some(s => s > now && s < now + 12 * HOUR);
  const due = gapOk && (elapsed >= interval || !!stale);
  let nextAt = now;
  if (!due) {
    let need = interval - (Number.isFinite(elapsed) ? elapsed : 0), t = now;
    const earliest = last ? last + minGap : now;
    while (need > 0 && t < resetAt) { const dt = Math.min(STEP, resetAt - t); need -= w(t + dt / 2) * (dt / HOUR); t += dt; }
    nextAt = Math.max(t, earliest, now);
    if (need > 0) nextAt = resetAt;
  }
  return { due, exhausted: false, pullsLeft, perDay, nextAt, resetAt };
}
