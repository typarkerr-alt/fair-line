-- Fair Line schema (multi-user). Run once in Supabase: SQL Editor → paste → Run.
-- Odds data is shared by everyone; settings, bets, limits and linked sportsbooks belong to each user.

/* ---------- app-wide config: one row, only admins can change it ---------- */
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists public.app_config (
  id int primary key default 1 check (id = 1),
  books text[] not null default '{draftkings,fanduel,betmgm,williamhill_us,fanatics,betrivers,espnbet,hardrockbet,ballybet,betparx}',
  sharp_books text[] not null default '{pinnacle,circasports,lowvig,betonlineag,novig}',
  sports text[] not null default '{basketball_nba,americanfootball_nfl,icehockey_nhl}',
  props_on boolean not null default true,
  props_window_hours numeric not null default 3,
  props_max_events int not null default 6,
  props_minutes int not null default 10,
  poll_minutes_near int not null default 5,
  poll_minutes_far int not null default 30,
  paused boolean not null default false,
  last_scores_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.app_config (id) values (1) on conflict do nothing;

/* ---------- per-user ---------- */
create table if not exists public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  bankroll numeric not null default 1000,
  kelly numeric not null default 0.25,
  cap numeric not null default 0.03,
  min_ev numeric not null default 0.01,
  min_conf numeric not null default 0.6,
  devig text not null default 'power' check (devig in ('power','mult','add')),
  weighting text not null default 'sharp' check (weighting in ('sharp','pin','equal')),
  my_books text[] not null default '{draftkings,fanduel,betmgm,williamhill_us,fanatics,betrivers,espnbet,hardrockbet}',
  alert_grade text not null default 'A' check (alert_grade in ('A','B','C','off')),
  alert_arbs boolean not null default true,
  alert_stale boolean not null default true,
  ntfy_topic text,
  updated_at timestamptz not null default now()
);
-- every new account gets a settings row
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table if not exists public.book_limits (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book text not null,
  status text not null default 'open' check (status in ('open','limited','closed')),
  max_stake numeric,
  updated_at timestamptz not null default now(),
  primary key (user_id, book)
);

create table if not exists public.bets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  source text not null default 'manual' check (source in ('manual','pick','sportsbook')),
  external_id text,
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
  pl numeric,               -- profit/loss reported by the sportsbook, when synced
  kind text not null default 'normal' check (kind in ('normal','free_bet','boost','parlay')),
  status text not null default 'open' check (status in ('open','won','lost','push')),
  settled_at timestamptz,
  auto_settled boolean not null default false,
  closing_fair numeric,
  closing_price numeric,
  clv numeric,
  clv_checked boolean not null default false,
  unique (user_id, external_id)
);
create index if not exists bets_open on public.bets (status, event_start);

-- Sportsbook accounts a user linked through SharpSports (we never see their passwords).
create table if not exists public.linked_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null,
  book text,
  book_name text,
  verified boolean,
  paused boolean,
  balance numeric,
  synced_at timestamptz,
  primary key (user_id, account_id)
);

/* ---------- shared odds data, written only by the backend ---------- */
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

create table if not exists public.prices (
  event_id text not null references public.events(id) on delete cascade,
  market text not null,
  outcome text not null,           -- outcome name, or "Player|Over" for props
  book text not null,
  point numeric,
  price numeric not null,          -- decimal odds
  link text,
  seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  primary key (event_id, market, outcome, book)
);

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

-- Market-wide picks (every book counted), used for stale-line flags in the app.
create table if not exists public.picks (
  id text primary key,
  kind text not null default 'ev',
  event_id text, sport_key text, sport_title text, market text, outcome text, point numeric,
  label text, game text, commence_time timestamptz, book text, price numeric, link text, changed timestamptz,
  fair_p numeric, fair_all numeric, se numeric, ev numeric, conf numeric, grade text, stake numeric, books int,
  stale boolean default false, move numeric default 0, score numeric, profit numeric, legs jsonb,
  active boolean not null default true,
  first_seen timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists picks_active on public.picks (active, score desc);

create table if not exists public.alerts_sent (key text primary key, sent_at timestamptz not null default now());

create table if not exists public.pull_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  credits_used int, credits_remaining int, events int, picks int, arbs int, alerts int, note text
);

/* ---------- security ---------- */
do $$
declare t text;
begin
  foreach t in array array['admins','app_config','user_settings','book_limits','bets','linked_accounts','events','prices','price_history','fair_latest','fair_history','picks','alerts_sent','pull_log'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- shared odds: any signed-in user can read; only the backend (service key) writes
  foreach t in array array['events','prices','price_history','fair_latest','fair_history','picks','pull_log','app_config'] loop
    execute format('drop policy if exists "read" on public.%I', t);
    execute format('create policy "read" on public.%I for select to authenticated using (true)', t);
  end loop;
  -- per-user rows: each user sees and changes only their own
  foreach t in array array['user_settings','book_limits','bets'] loop
    execute format('drop policy if exists "own" on public.%I', t);
    execute format('create policy "own" on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
drop policy if exists "own read" on public.linked_accounts;
create policy "own read" on public.linked_accounts for select to authenticated using (user_id = auth.uid());
drop policy if exists "self" on public.admins;
create policy "self" on public.admins for select to authenticated using (user_id = auth.uid());
drop policy if exists "admin update" on public.app_config;
create policy "admin update" on public.app_config for update to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid()))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid()));
-- alerts_sent: no policies, so only the backend can touch it.

-- live updates in the app
do $$
begin
  begin alter publication supabase_realtime add table public.pull_log; exception when others then null; end;
  begin alter publication supabase_realtime add table public.bets; exception when others then null; end;
  begin alter publication supabase_realtime add table public.linked_accounts; exception when others then null; end;
end $$;
