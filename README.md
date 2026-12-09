# Fair Line

Fair Line finds sports bets priced better than they should be, across the sportsbooks each user has. It ranks them, says how much to bet, sends alerts to the user's phone, syncs their real bets from their sportsbooks, and checks whether their edge is real.

Anyone can sign up with an email. Users never see an API key or anything technical.

## What users get

- **Picks:** every bet that beats the fair line at the user's own books, graded A–C, with the top pick first. One tap opens the sportsbook, straight to the bet slip when the odds feed provides a link.
- **Odds:** every game's best price, real win chance and edge, with a full comparison across books. **Props** covers player points, rebounds, yards and more.
- **Stale lines:** flags a sportsbook that hasn't moved after the sharp books did.
- **Sure profit:** arbitrage, meaning bets where covering every side guarantees a profit, with exact stakes.
- **Bets:** profit vs expected profit, closing line value (CLV) and ROI. Game lines settle themselves from final scores.
- **Linked sportsbooks:** users connect their sportsbook accounts through SharpSports BetSync, and their bets sync in automatically. Users sign in on SharpSports' hosted page, so **Fair Line never sees or stores sportsbook passwords**.
- **Tools:** bet sizer, free-bet converter and boost checker.
- **Settings:** the user's books, account limits (limited or closed, with a max bet), bankroll, Kelly fraction and phone alerts through ntfy.

## How it fits together

```
                      ┌──── The Odds API (your one key) ──── odds for everyone
pg_cron ──► pull-odds ┤
                      └──── ntfy ──── each user's phone alerts
pg_cron ──► sportsbooks ──── SharpSports BetSync ──── users' real bets
                │
          Supabase Postgres (shared odds + per-user settings/bets, row-level security)
                │
          web app (phone home screen or browser)
```

## Costs

- **Supabase:** the free plan works to start.
- **The Odds API:** one subscription covers every user. The defaults use about 77K credits a month (Settings shows a live estimate to admins), which fits the 100K plan. The free 500 credits are only enough to test.
- **SharpSports:** a business account for account linking. This is optional; the app works without it and the Link button reads "coming soon."
- **ntfy:** free.

## Setup

### 1. Supabase
1. Create a project at supabase.com.
2. **SQL Editor:** paste `supabase/migrations/001_fairline.sql` and click **Run**.
3. Sign up in the app (step 5), then make yourself an admin. In the SQL Editor run: `insert into admins (user_id) select id from auth.users where email = 'you@example.com';`
4. **Authentication → URL Configuration:** set the Site URL to the app's address, so confirmation emails link back to it.

### 2. Keys
- **The Odds API** key from the-odds-api.com.
- **CRON_SECRET:** any long random string, for example from `openssl rand -hex 24`.
- *(optional)* **SharpSports** public and private keys from sharpsports.io.

### 3. Deploy the functions (from this folder)
```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase secrets set ODDS_API_KEY=xxx CRON_SECRET=xxx APP_URL=https://your-app-url/
npx supabase secrets set SHARPSPORTS_PUBLIC_KEY=xxx SHARPSPORTS_PRIVATE_KEY=xxx   # optional
npx supabase functions deploy pull-odds --no-verify-jwt
npx supabase functions deploy sportsbooks --no-verify-jwt
```
The functions check the cron secret or the user's sign-in themselves, which is why they're deployed with `--no-verify-jwt`.

### 4. Schedule
In `supabase/migrations/002_schedule.sql`, replace `YOUR_PROJECT_REF` and `YOUR_CRON_SECRET`, then run it in the SQL Editor.

### 5. Host the app
1. Put the Project URL and the anon (publishable) key in `web/config.js`. That key is safe to publish.
2. Host the `web` folder on GitHub Pages, Netlify or any other static host.
3. On a phone, open the site and choose **Share → Add to Home Screen**.

## The math

| Step | What it does |
|---|---|
| Remove the vig | Power method: solves Σ qᵢᵏ = 1, which puts more of the margin on longshots. |
| Fair line | Weighted average of every book's no-vig chance. Pinnacle counts 4×; Circa and Novig 3×; ProphetX, LowVig and BetOnline 2×. The book you'd bet at is always left out. |
| Edge (EV) | fair chance × decimal odds − 1 |
| Confidence | Φ(EV ÷ (odds × σ)), where σ is the disagreement between books plus a 1.5-point floor (2.5 for props) |
| Grade | A: 3%+ edge with 80%+ confidence. B: 1.5%+ with 65%+. C: clears the user's minimums. |
| Stake | Fractional Kelly, capped by the user's max % and each book's max bet |
| Stale line | The fair line moved 1.2+ points the user's way after the book last changed its price |
| Arbitrage | Σ 1/best price < 1 across the user's books |
| Free bet | Locks in F × (dA−1)(dB−1)/dB |
| CLV | your price × closing fair chance − 1. This is the fastest evidence of real skill. |

## Files

```
supabase/migrations/001_fairline.sql      tables, per-user security, live updates
supabase/migrations/002_schedule.sql      cron jobs + nightly cleanup
supabase/functions/pull-odds/index.ts     odds, picks, stale lines, alerts, CLV, auto-settle
supabase/functions/sportsbooks/index.ts   SharpSports account linking and bet sync
supabase/functions/_shared/engine.js      all the math (web/engine.js is an identical copy)
web/                                      the app: static files, no build step
tests/                                    end-to-end tests with a fake database, odds feed and SharpSports
```

Run the tests with:

```bash
cd tests
deno run -A --config deno.json run_test.ts
deno run -A --config deno.json sportsbooks_test.ts
```

Without `web/config.js` filled in, the app runs on demo data. In that mode you can also paste live odds from The Odds API by hand.

---
Sportsbooks often limit accounts that win consistently. Bet only money you can afford to lose. Gambling problem? Call 1-800-GAMBLER.

## Billing ($5/month, 30-day free trial)

1. In Stripe, create a product "Fair Line" with a recurring price of $5/month; copy the price id.
2. Add a webhook endpoint `https://<project-ref>.supabase.co/functions/v1/billing?action=webhook` for `checkout.session.completed` and `customer.subscription.*`; copy its signing secret.
3. `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_PRICE_ID=... STRIPE_WEBHOOK_SECRET=...` then `supabase functions deploy billing --no-verify-jwt`.
4. Run `supabase/migrations/003_billing.sql`. Members need a trial or active plan to read the odds; admins always have access.
