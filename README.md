# Fair Line

Fair Line finds sports bets priced better than they should be, across the sportsbooks you use. It ranks them, tells you how much to bet, pings your phone when a good one shows up, and then checks whether your edge is real.

- **Picks:** every +EV bet at your books, graded A–C, with the top pick on top. Tap to open the sportsbook (straight to the bet slip when the feed gives a link).
- **Odds:** each game's best price, real win chance and EV, plus every book's price.
- **Props:** player points, rebounds, assists, yards and more for games starting soon.
- **Stale lines:** flags a book that hasn't moved after the sharp books did. These are usually the best bets, and they don't last.
- **Sure profit (arbitrage):** bets where covering every side at different books guarantees a profit, with exact stakes.
- **Alerts:** push notifications to your phone through the free ntfy app.
- **Tracker:** profit against expected profit, closing line value (CLV), and auto-settling of moneyline, spread and total bets from final scores.
- **Tools:** bet sizer, free-bet converter (turns a free bet into the most guaranteed cash), and profit-boost checker.
- **Book limits:** mark a book limited (with its max bet) or closed. Stakes stay under the limit, and closed books stop getting picks.

## Try it first (2 minutes)

The app runs on demo data until you connect Supabase.

```bash
cd web
python3 -m http.server 8080
# open http://localhost:8080
```

## How it fits together

```
pg_cron (every 2 min) ──► Edge Function "pull-odds" ──► The Odds API
                               │  stores prices, line history, fair lines,
                               │  picks, CLV, settles bets
                               ├──► ntfy.sh ──► your phone
                               ▼
                         Supabase Postgres ◄── web app (your phone / browser)
```

The function only spends API credits when a pull is due: every 5 minutes from 3 hours before a game until it ends (set it as low as 1–2 to catch stale lines faster, at more cost), every 30 minutes otherwise. Every run that isn't due exits without calling the API.

## Costs

- **Supabase:** the free plan is enough.
- **The Odds API:** this is the real cost. Pulling every few minutes needs a paid plan. The Setup tab shows a monthly credit estimate for your settings. With the defaults (NBA, NFL and NHL; 14 books; props for games starting within 3 hours) it comes to about 75K credits a month, which fits the 100K plan. Ways to cut it:
  - fewer sports
  - 10 books or fewer (every 10 books cost one more "region" per call)
  - props off, or a shorter props window
  - longer refresh times

  The free 500 credits are only enough to test.
- **ntfy:** free.

## Setup (about 20 minutes)

### 1. Supabase project
1. Create a project at supabase.com.
2. **SQL Editor →** paste `supabase/migrations/001_fairline.sql` → **Run**.
3. **Authentication → Users → Add user**: your email and a password, with "Auto confirm" on.
4. **Authentication → Sign In / Providers**: turn off **Allow new users to sign up**, so you're the only account.

### 2. Keys and phone alerts
1. Get an API key at https://the-odds-api.com.
2. Install the **ntfy** app (iOS or Android) and subscribe to a topic name nobody could guess, such as `fairline-tyler-7k2p9q`. ntfy topics are public to anyone who knows the name.
3. Make up a long random string for `CRON_SECRET`, for example with `openssl rand -hex 24`.

### 3. Deploy the function (from this folder)
```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase secrets set ODDS_API_KEY=xxx CRON_SECRET=xxx NTFY_TOPIC=fairline-tyler-7k2p9q APP_URL=https://your-app-url/
npx supabase functions deploy pull-odds --no-verify-jwt
```
`--no-verify-jwt` is needed because the cron job authenticates with `CRON_SECRET`. The function checks that secret, or a signed-in user's token, itself.

### 4. Schedule it
Open `supabase/migrations/002_schedule.sql` and replace `YOUR_PROJECT_REF` and `YOUR_CRON_SECRET`. Then paste it into the SQL Editor and run it.

### 5. Put the app online
1. In `web/config.js`, fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY` (**Project Settings → API**; the anon or publishable key is safe to ship).
2. Host the `web` folder anywhere static. The quickest is **Netlify Drop** (app.netlify.com/drop): drag the folder in and you get a URL. Put that URL in the `APP_URL` secret so alerts open the app.
3. On your iPhone, open the URL in Safari → **Share → Add to Home Screen**. It runs full-screen like an app.

### 6. First run
Sign in. Then on the **Setup** tab:
1. Tick the books you actually have accounts at.
2. Set your bankroll.
3. Tap **Send test alert**, then **Pull now**.

## The math

| Step | What it does |
|---|---|
| Remove the vig | Power method: solves Σ qᵢᵏ = 1, which puts more of the book's margin on longshots, the way books actually price. Multiplicative and additive are options. |
| Fair line | Weighted average of every book's no-vig chance. Pinnacle counts 4×, Circa and Novig 3×, ProphetX, LowVig and BetOnline 2×. **The book you'd bet at is always left out**, so a book's own mistake can't vouch for itself. |
| EV | fair chance × decimal odds − 1 |
| Confidence | Φ(EV ÷ (odds × σ)). σ combines how much the books disagree with a floor of 1.5 points (2.5 for props), because even sharp lines miss. It's the chance the fair price really beats yours. |
| Grade | A: EV ≥ 3% and confidence ≥ 80%. B: EV ≥ 1.5% and ≥ 65%. C: clears your minimums. |
| Stake | Fractional Kelly (quarter by default), capped by your max % and the book's max bet |
| Stale line | The fair line moved 1.2+ points your way after the book last changed its price, at least 5 minutes ago. Ranked 25% higher and alerted. |
| Arbitrage | Σ 1/best price < 1 across your books. Stakes are split so every outcome pays the same. Anything over 12% is ignored as a bad feed price. |
| Free bet | Locks in F × (dA−1)(dB−1)/dB, where dA is the free-bet side and dB is the hedge |
| CLV | your price × closing fair chance − 1. It's recorded automatically when the game starts. Positive average CLV over 50+ bets is the strongest evidence you have a real edge, long before profit is. |

## Files

```
supabase/migrations/001_fairline.sql   tables, security, live updates
supabase/migrations/002_schedule.sql   cron schedule + nightly cleanup
supabase/functions/pull-odds/index.ts  the backend job
supabase/functions/_shared/engine.js   all the math (web/engine.js is an identical copy; keep them the same)
web/                                   the app (static files, no build step)
tests/                                 end-to-end backend test with a fake database and odds feed
```

Run the tests with Deno: `cd tests && deno run -A --config deno.json run_test.ts`

## Troubleshooting

- **Nothing updates:** Setup shows the last pull time and its note. Also check **Edge Functions → pull-odds → Logs** in Supabase, and **Database → Cron Jobs**.
- **401 from the function:** `CRON_SECRET` in the function secrets doesn't match the one in the vault (step 4).
- **A book is missing:** Caesars and Fanatics need a paid Odds API plan. Pinnacle often doesn't post props through the feed, so props use the other books.
- **Stop all spending:** tap **Pause auto-refresh** in Setup, or run `select cron.unschedule('fairline-pull');`

---
Sportsbooks often limit accounts that win consistently. Bet only money you can afford to lose. Gambling problem? Call 1-800-GAMBLER.
