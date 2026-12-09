-- Schedules the backend (ready to run as is).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- the scheduler's shared secret is generated here and never leaves the database
select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'fairline_cron_secret')
where not exists (select 1 from vault.decrypted_secrets where name = 'fairline_cron_secret');
create or replace function public.check_cron_secret(s text) returns boolean
language sql stable security definer set search_path = public, vault as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'fairline_cron_secret' and decrypted_secret = s);
$$;
revoke all on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;

-- Odds: every 2 minutes the function decides whether a pull is due (most runs cost nothing).
select cron.schedule('fairline-pull', '*/2 * * * *', $$
  select net.http_post(
    url := 'https://qyvlyalbmjvvvbgijxjj.supabase.co/functions/v1/pull-odds',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'fairline_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$$);

-- Linked sportsbooks: pull everyone's new bets every 30 minutes (does nothing until SharpSports keys are set).
select cron.schedule('fairline-sync-books', '7,37 * * * *', $$
  select net.http_post(
    url := 'https://qyvlyalbmjvvvbgijxjj.supabase.co/functions/v1/sportsbooks?action=sync-all',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'fairline_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$$);

-- Nightly cleanup keeps the database small.
select cron.schedule('fairline-cleanup', '17 10 * * *', $$
  delete from public.events where commence_time < now() - interval '2 days';
  delete from public.alerts_sent where sent_at < now() - interval '3 days';
  delete from public.pull_log where at < now() - interval '14 days';
  update public.picks set active = false where active and updated_at < now() - interval '2 hours';
  delete from public.picks where not active and updated_at < now() - interval '3 days';
$$);

-- To stop everything:  select cron.unschedule('fairline-pull'); select cron.unschedule('fairline-sync-books');
