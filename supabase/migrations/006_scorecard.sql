-- Fair Line's own track record: each recommended bet, graded against the closing fair line once the game starts.
create table if not exists public.pick_results (
  id text primary key,
  event_id text, sport_title text, market text, label text, game text, grade text, book text,
  price numeric, fair_p numeric, ev numeric,
  commence_time timestamptz,
  closing_fair numeric, clv numeric, beat boolean,
  recorded_at timestamptz not null default now()
);
create index if not exists pick_results_time on public.pick_results (commence_time desc);
alter table public.pick_results enable row level security;
drop policy if exists "read" on public.pick_results;
create policy "read" on public.pick_results for select to authenticated using (true);
