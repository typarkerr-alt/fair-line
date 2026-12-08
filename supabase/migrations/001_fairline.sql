-- Fair Line schema. Run once in Supabase: SQL Editor → paste → Run.

-- Settings: one row for the whole app.
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  bankroll numeric not null default 1000,
  kelly numeric not null default 0.25,
  cap numeric not null default 0.03,
  min_ev numeric not null default 0.01,
  min_conf numeric not null default 0.6,
  devig text not null default 'power' check (devig in ('power','mult','add')),
  weighting text not null default 'sharp' check (weighting in ('sharp','pin','equal')),
  my_books text[] not null default '{draftkings,fanduel,betmgm,williamhill_us,fanatics,betrivers,espnbet,hardrockbet,hardrockbet_az}',
  sharp_books text[] not null default '{pinnacle,circasports,lowvig,betonlineag,novig}',
  sports text[] not null default '{basketball_nba,americanfootball_nfl,icehockey_nhl}',
  props_on boolean not null default true,
  props_window_hours numeric not null default 3,
  props_max_events int not null default 6,
  props_minutes int not null default 10,
  poll_minutes_near int not null default 5,
  poll_minutes_far int not null default 30,
  paused boolean not null default false,
  alert_grade text not null default 'A' check (alert_grade in ('A','B','C','off')),
  alert_arbs boolean not null default true,
  alert_stale boolean not null default true,
  last_scores_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.events (
  id text primary key,
  sport_key text,
  sport_title text,
  home text,
  away text,
  commence_time timestamptz,
  props_pulled_at timestamptz,
  updated_at timestamptz default now()
);
create index if not exists events_commence on public.events (commence_time);

-- Current price at each book. outcome = outcome name, or "Player|Over" for props.
create table if not exists public.prices (
  event_id text not null references public.events(id) on delete cascade,
  market text not null,
  outcome text not null,
  book text not null,
  point numeric,
  price numeric not null,
  link text,
  seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  primary key (event_id, market, outcome, book)
);

-- Every price change, for line movement and closing prices.
create table if not exists public.price_history (
  id bigserial primary key,
  event_id text not null references public.events(id) on delete cascade,
  market text not null,
  outcome text not null,
  book text not null,
  point numeric,
  price numeric not null,
  at timestamptz not null default now()
);
create index if not exists price_history_key on public.price_history (event_id, market, outcome, book, at);

-- Fair (no-vig, sharp-weighted) chance over time. fkey = event|market|outcome.
create table if not exists public.fair_latest (
  fkey text primary key,
  event_id text not null references public.events(id) on delete cascade,
  fair numeric not null,
  at timestamptz not null default now()
);
create table if not exists public.fair_history (
  id bigserial primary key,
  fkey text not null,
  event_id text not null references public.events(id) on delete cascade,
  fair numeric not null,
  at timestamptz not null default now()
);
create index if not exists fair_history_key on public.fair_history (fkey, at);

-- Current picks (+EV bets) and arbitrage, rewritten on every pull.
create table if not exists public.picks (
  id text primary key,
  kind text not null default 'ev',
  event_id text,
  sport_key text,
  sport_title text,
  market text,
  outcome text,
  point numeric,
  label text,
  game text,
  commence_time timestamptz,
  book text,
  price numeric,
  link text,
  changed timestamptz,
  fair_p numeric,
  fair_all numeric,
  se numeric,
  ev numeric,
  conf numeric,
  grade text,
  stake numeric,
  books int,
  stale boolean default false,
  move numeric default 0,
  score numeric,
  profit numeric,
  legs jsonb,
  active boolean not null default true,
  first_seen timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists picks_active on public.picks (active, score desc);

create table if not exists public.bets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  event_id text,
  sport_key text,
  event_start timestamptz,
  market text,
  outcome text,
  point numeric,
  pick text not null,
  game text,
  book text,
  price numeric not null,
  fair_p numeric not null,
  stake numeric not null,
  kind text not null default 'normal' check (kind in ('normal','free_bet','boost')),
  status text not null default 'open' check (status in ('open','won','lost','push')),
  settled_at timestamptz,
  auto_settled boolean not null default false,
  closing_fair numeric,
  closing_price numeric,
  clv numeric,
  clv_checked boolean not null default false
);
create index if not exists bets_open on public.bets (status, event_start);

-- What each sportsbook lets you bet.
create table if not exists public.book_limits (
  book text primary key,
  status text not null default 'open' check (status in ('open','limited','closed')),
  max_stake numeric,
  notes text,
  updated_at timestamptz not null default now()
);

create table if not exists public.alerts_sent (
  key text primary key,
  sent_at timestamptz not null default now()
);

create table if not exists public.pull_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  credits_used int,
  credits_remaining int,
  events int,
  picks int,
  arbs int,
  alerts int,
  note text
);

-- Only signed-in users can read or change anything. The pull function uses the service key and skips these rules.
-- After you create your own account, turn off new sign-ups (see README) so you're the only user.
do $$
declare t text;
begin
  foreach t in array array['settings','events','prices','price_history','fair_latest','fair_history','picks','bets','book_limits','alerts_sent','pull_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "signed in" on public.%I', t);
    execute format('create policy "signed in" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Live updates in the app.
do $$
begin
  begin alter publication supabase_realtime add table public.pull_log; exception when others then null; end;
  begin alter publication supabase_realtime add table public.bets; exception when others then null; end;
end $$;
