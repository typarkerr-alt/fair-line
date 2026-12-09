-- Free-tier settings for The Odds API (500 credits/month): two sports, no props, a few pulls a day.
-- One pull costs (sports x markets) credits, so 2 sports x 3 markets = 6 credits; 4 hours near games, 8 far = about 3-4 pulls/day.
update public.app_config set
  sports = '{basketball_nba,americanfootball_nfl}',
  props_on = false,
  poll_minutes_near = 240,
  poll_minutes_far = 480
where id = 1;
