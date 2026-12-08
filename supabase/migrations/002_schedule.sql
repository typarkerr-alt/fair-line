-- Runs the pull-odds function every 2 minutes. The function decides whether a pull is due
-- (every few minutes near game time, every 30 minutes otherwise), so most runs cost nothing.
--
-- Before running, replace:
--   YOUR_PROJECT_REF  → from your project URL, https://YOUR_PROJECT_REF.supabase.co
--   YOUR_CRON_SECRET  → the same random string you set as the CRON_SECRET function secret

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret('YOUR_CRON_SECRET', 'fairline_cron_secret');

select cron.schedule(
  'fairline-pull',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/pull-odds',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'fairline_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Keep history small: delete line history older than 3 days, nightly.
select cron.schedule(
  'fairline-cleanup',
  '17 10 * * *',
  $$
  delete from public.events where commence_time < now() - interval '2 days';
  delete from public.alerts_sent where sent_at < now() - interval '3 days';
  delete from public.pull_log where at < now() - interval '14 days';
  update public.picks set active = false where active and updated_at < now() - interval '2 hours';
  delete from public.picks where not active and updated_at < now() - interval '3 days';
  $$
);

-- To stop everything:  select cron.unschedule('fairline-pull');
