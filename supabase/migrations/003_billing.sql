-- Fair Line billing: $5/month with a 30-day free trial, handled by Stripe.
-- Members see the shared odds only while trialing/active. Admins always have access.

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  status text not null default 'none',       -- none, trialing, active, past_due, canceled, ...
  trial_end timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
drop policy if exists "own read" on public.subscriptions;
create policy "own read" on public.subscriptions for select to authenticated using (user_id = auth.uid());

create or replace function public.has_access() returns boolean
language sql stable security definer set search_path = public as $$
  select not coalesce((select require_subscription from public.app_config where id = 1), false)
      or exists (select 1 from public.admins where user_id = auth.uid())
      or exists (select 1 from public.subscriptions
                 where user_id = auth.uid() and status in ('trialing','active')
                   and (current_period_end is null or current_period_end > now() - interval '2 days'));
$$;
grant execute on function public.has_access() to authenticated;

alter table public.app_config add column if not exists require_subscription boolean not null default false;  -- billing is OFF until you set this true

-- shared odds now require access
do $$
declare t text;
begin
  foreach t in array array['events','prices','price_history','fair_latest','fair_history','picks'] loop
    execute format('drop policy if exists "read" on public.%I', t);
    execute format('create policy "read" on public.%I for select to authenticated using (public.has_access())', t);
  end loop;
end $$;
