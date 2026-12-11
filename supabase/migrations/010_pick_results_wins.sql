-- Win/loss for recommended bets, so the track record can show real win rates and calibration (not only closing-line value).
alter table public.pick_results add column if not exists sport_key text;
alter table public.pick_results add column if not exists outcome text;
alter table public.pick_results add column if not exists point numeric;
alter table public.pick_results add column if not exists result text;        -- won / lost / push
alter table public.pick_results add column if not exists settled_at timestamptz;
create index if not exists pick_results_open on public.pick_results (commence_time) where result is null;
