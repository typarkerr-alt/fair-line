-- In-app problem reports and anonymous usage counts. Insert-only for the app; read them in the Supabase dashboard.
create table if not exists public.feedback (
  id bigserial primary key, created_at timestamptz not null default now(),
  message text not null check (char_length(message) between 3 and 2000),
  contact text check (contact is null or char_length(contact) <= 200),
  view text, ua text
);
create table if not exists public.usage_events (
  id bigserial primary key, created_at timestamptz not null default now(),
  name text not null check (name in ('open','view_picks','view_board','view_bets','view_tools','view_learn','view_setup','view_game','swipe','check_bet','parlay','share','install','signup','alert_set')),
  day date not null default current_date
);
alter table public.feedback enable row level security;
alter table public.usage_events enable row level security;
drop policy if exists feedback_insert on public.feedback;
create policy feedback_insert on public.feedback for insert to anon, authenticated with check (true);
drop policy if exists usage_events_insert on public.usage_events;
create policy usage_events_insert on public.usage_events for insert to anon, authenticated with check (true);
create or replace view public.event_counts as
  select day, name, count(*) as n from public.usage_events group by day, name order by day desc, n desc;
revoke all on public.event_counts from anon, authenticated;
