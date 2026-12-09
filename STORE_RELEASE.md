# Fair Line: app store release checklist

Fair Line is a free web app (PWA) on GitHub Pages with a Supabase backend. To list it in the Apple App Store and Google Play it has to be wrapped as a native app. Items marked **YOU** need your accounts or decisions.

## Already done
- [x] Account deletion in the app (Settings, Account) and data download (Apple requires deletion for apps with sign-in)
- [x] Privacy policy and terms pages, linked in the app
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
