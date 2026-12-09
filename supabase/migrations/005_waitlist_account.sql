-- Live-data interest list. One row per user; a user can only see and change their own row.
create table if not exists public.live_waitlist (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);
alter table public.live_waitlist enable row level security;
drop policy if exists "own waitlist read" on public.live_waitlist;
drop policy if exists "own waitlist write" on public.live_waitlist;
drop policy if exists "own waitlist delete" on public.live_waitlist;
create policy "own waitlist read" on public.live_waitlist for select using (auth.uid() = user_id);
create policy "own waitlist write" on public.live_waitlist for insert with check (auth.uid() = user_id);
create policy "own waitlist delete" on public.live_waitlist for delete using (auth.uid() = user_id);
