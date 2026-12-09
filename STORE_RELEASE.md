# Fair Line: app store release checklist

Fair Line is a free web app (PWA) on GitHub Pages with a Supabase backend. To list it in the Apple App Store and Google Play it has to be wrapped as a native app. Items marked **YOU** need your accounts or decisions.

## Already done
- [x] Account deletion in the app (Settings, Account) and data download (Apple requires deletion for apps with sign-in)
- [x] Privacy policy and terms of service pages, linked in the app (have a lawyer read them before launch)
- [x] 21+ age gate on first open (self-declared birthday, not stored), terms and privacy acceptance, responsible-betting section and helpline
- [x] State picker that flags states where betting is not legal
- [x] Responsible-betting tools: monthly limit, breaks, helpline, 21+ notice
- [x] Works offline (app shell) and as an installable PWA
- [x] Demo mode with sample odds for app reviewers

## Before you submit
1. **YOU**: Apple Developer Program ($99/year) and Google Play Console ($25 one time).
2. **YOU**: Sign in with Apple. Apple has asked apps with third-party logins like Google to offer an equivalent privacy-preserving option. Needs an Apple Developer account, a Services ID and a key, then enable the Apple provider in Supabase Auth. Ask Claude to wire it once you have the account.
3. **YOU**: Age rating. Answer **Yes** to the Gambling question in App Store Connect. Apple has required this for apps with betting tips, tools or information, even when the app takes no bets.
4. Give the reviewer a demo login (create a test user) or point them to demo mode, and say in the review notes that the app does not take bets or handle money, and links out to licensed sportsbooks.
5. Wrap the site as a native app with Capacitor (`npm i @capacitor/core @capacitor/cli`, `npx cap init`, point it at `web/`). Add native touches so Apple does not see a plain website (push notifications for alerts, share sheet, haptics, a native splash screen).
6. Store listing: name, subtitle, 6.7-inch and 6.5-inch screenshots (light and dark), description, keywords, support URL, privacy URL. Avoid the words "gambling", "win money" and "guaranteed" in metadata.
7. Region: US only for now, since sportsbook availability differs by state.
8. Google Play: complete the Data safety form and the gambling declaration. Real-money gambling policies apply to apps that facilitate betting, so describe Fair Line as an odds comparison and education tool.

## Data and pricing
- Free tier: Odds API free plan, a few refreshes a day.
- Live (paid, later): upgrade the Odds API plan (about $59/month) and charge users. Apple takes 15 to 30 percent of in-app subscriptions, so price accordingly. Billing code (Stripe) exists but is switched off.

## Legal and compliance notes
- **Age check:** the in-app gate is self-declared, which is what informational betting apps normally use. A real ID check (Veriff, Persona and similar) is only needed if you ever take bets, handle money, or join a sportsbook affiliate program that requires it.
- **Not a sportsbook:** Fair Line takes no bets and holds no money, so it should not need a gambling licence. Keep it that way. Do not add in-app betting, deposits or prize contests without a lawyer.
- **Affiliate links:** none today. If you add sportsbook affiliate links later, the sportsbooks' programs and state rules require extra disclosures and age and location gating.
- **Data rights:** prices come through The Odds API (check their commercial-use terms before charging users). The injury list is ESPN's public, unofficial feed, which ESPN has not licensed for apps. Plan to switch to a licensed source before a big launch.
- **Trademarks:** sportsbook and team names are used only to identify whose price is shown, with a non-affiliation notice in the terms.
- **Lawyer review:** the terms and privacy pages are plain-English drafts, not legal advice. A short review by a lawyer who knows gaming law is worth it before launch.
