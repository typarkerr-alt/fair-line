// In-memory stand-in for supabase-js, covering only the calls pull-odds makes.
// deno-lint-ignore-file no-explicit-any
type Row = Record<string, any>;
export const DB: Record<string, Row[]> = {};
const KEYS: Record<string, string[]> = {
  settings: ['id'], app_config: ['id'], user_settings: ['user_id'], admins: ['user_id'], linked_accounts: ['user_id', 'account_id'], events: ['id'], prices: ['event_id', 'market', 'outcome', 'book'], fair_latest: ['fkey'],
  picks: ['id'], pick_results: ['id'], book_limits: ['user_id', 'book'], alerts_sent: ['key'], bets: ['id'],
};
let seq = 1;
const DEFAULTS: Record<string, () => Row> = {
  price_history: () => ({ id: seq++ }), fair_history: () => ({ id: seq++ }), pull_log: () => ({ id: seq++ }),
  picks: () => ({ first_seen: new Date().toISOString(), active: true }),
  bets: () => ({ id: crypto.randomUUID(), status: 'open', clv_checked: false, auto_settled: false, kind: 'normal' }),
};
const cmp = (a: any, b: any) => {
  if (typeof a === 'string' && typeof b === 'string' && !isNaN(Date.parse(a)) && !isNaN(Date.parse(b)) && /\d{4}-\d\d-\d\dT/.test(a)) return Date.parse(a) - Date.parse(b);
  return a < b ? -1 : a > b ? 1 : 0;
};
const keyOf = (t: string, r: Row) => (KEYS[t] || ['id']).map(k => String(r[k])).join('\u0001');

class Q {
  t: string; f: ((r: Row) => boolean)[] = []; op = 'select'; payload: any = null; opts: any = {};
  ord: [string, boolean] | null = null; lim: number | null = null; rng: [number, number] | null = null; one = false; ret = false; conflict = '';
  constructor(t: string) { this.t = t; DB[t] = DB[t] || []; }
  select(_c = '*', o: any = {}) { if (this.op === 'select') this.opts = o; else this.ret = true; return this; }
  eq(k: string, v: any) { this.f.push(r => r[k] === v); return this; }
  neq(k: string, v: any) { this.f.push(r => r[k] !== v); return this; }
  gte(k: string, v: any) { this.f.push(r => r[k] != null && cmp(r[k], v) >= 0); return this; }
  in(k: string, vs: any[]) { const s = new Set(vs); this.f.push(r => s.has(r[k])); return this; }
  gt(k: string, v: any) { this.f.push(r => r[k] != null && cmp(r[k], v) > 0); return this; }
  lt(k: string, v: any) { this.f.push(r => r[k] != null && cmp(r[k], v) < 0); return this; }
  lte(k: string, v: any) { this.f.push(r => r[k] != null && cmp(r[k], v) <= 0); return this; }
  is(k: string, v: any) { this.f.push(r => (r[k] ?? null) === v); return this; }
  not(k: string, _op: string, _v: any) { this.f.push(r => r[k] != null); return this; }
  order(k: string, o: any = {}) { this.ord = [k, o.ascending !== false]; return this; }
  limit(n: number) { this.lim = n; return this; }
  range(a: number, b: number) { this.rng = [a, b]; return this; }
  single() { this.one = true; return this; }
  upsert(rows: any, o: any = {}) { this.op = 'upsert'; this.payload = [].concat(rows); this.conflict = o.onConflict; return this; }
  insert(rows: any) { this.op = 'insert'; this.payload = [].concat(rows); return this; }
  update(p: Row) { this.op = 'update'; this.payload = p; return this; }
  delete() { this.op = 'delete'; return this; }
  exec() {
    const T = DB[this.t];
    const match = (r: Row) => this.f.every(fn => fn(r));
    if (this.op === 'insert' || this.op === 'upsert') {
      const idx = new Map(T.map((r, i) => [keyOf(this.t, r), i]));
      const out: Row[] = [];
      for (const p of this.payload) {
        const row = JSON.parse(JSON.stringify(p));
        const k = keyOf(this.t, row);
        if (this.op === 'upsert' && idx.has(k)) { Object.assign(T[idx.get(k)!], row); out.push(T[idx.get(k)!]); }
        else { const full = { ...(DEFAULTS[this.t] ? DEFAULTS[this.t]() : {}), ...row }; T.push(full); idx.set(keyOf(this.t, full), T.length - 1); out.push(full); }
      }
      return { data: this.one ? out[0] : out, error: null };
    }
    if (this.op === 'update') { const rs = T.filter(match); for (const r of rs) Object.assign(r, this.payload); return { data: rs, error: null }; }
    if (this.op === 'delete') { DB[this.t] = T.filter(r => !match(r)); return { data: null, error: null }; }
    let rs = T.filter(match);
    if (this.opts.head) return { data: null, count: rs.length, error: null };
    if (this.ord) { const [k, asc] = this.ord; rs = rs.slice().sort((a, b) => (asc ? 1 : -1) * cmp(a[k], b[k])); }
    if (this.rng) rs = rs.slice(this.rng[0], this.rng[1] + 1);
    if (this.lim !== null) rs = rs.slice(0, this.lim);
    rs = JSON.parse(JSON.stringify(rs));
    if (this.one) return rs.length ? { data: rs[0], error: null } : { data: null, error: { message: 'no rows' } };
    return { data: rs, error: null };
  }
  then(res: any, rej: any) { try { return Promise.resolve(this.exec()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } }
}
export function createClient(_u: string, _k: string, _o?: any) {
  return { from: (t: string) => new Q(t), auth: { getUser: async (tok: string) => ({ data: { user: tok === 'good-user-token' ? { id: 'u1' } : tok === 'member-token' ? { id: 'u2' } : null } }) } };
}
