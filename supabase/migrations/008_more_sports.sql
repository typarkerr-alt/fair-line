-- More sports, refreshed in rotation so credit use stays flat (see pull-odds step 1).
alter table public.app_config add column if not exists sport_pulled jsonb not null default '{}';
alter table public.app_config add column if not exists max_sports_per_pull int not null default 2;
update public.app_config set sports = '{americanfootball_nfl,basketball_nba,icehockey_nhl,americanfootball_ncaaf,basketball_ncaab,baseball_mlb,soccer_epl,soccer_usa_mls,soccer_uefa_champs_league,soccer_spain_la_liga}' where id = 1;
