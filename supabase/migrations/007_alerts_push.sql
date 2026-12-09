-- Web push subscriptions, price alerts, and the server's push keys.
alter table public.app_config add column if not exists vapid_public text;

create table if not exists public.vapid (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_key text not null
);
alter table public.vapid enable row level security;   -- no policies: only the server (service role) can read it

create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "own push" on public.push_subs;
create policy "own push" on public.push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.price_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_id text not null,
  market text not null,
  outcome text not null,
  label text not null,
  game text,
  commence_time timestamptz,
  target numeric not null,          -- decimal odds the user wants to see
  active boolean not null default true,
  fired_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists price_alerts_active on public.price_alerts (active) where active;
alter table public.price_alerts enable row level security;
drop policy if exists "own alerts" on public.price_alerts;
create policy "own alerts" on public.price_alerts for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
