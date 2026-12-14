# Matchify team guide (14 Dec 2026)

**Matchify is 95% built: 95% on the website and 95% on Android.** The features are in place. What is left is mostly
setup, checking on real phones and real accounts, and four supervisor decisions.

Read "Start here" before you run anything. The percentage for each module is in section 3.

## 1. Start here

1. **Get the latest code:** everything is on the `main` branch on GitHub.
2. **Update the database once, for everyone.** We share one Supabase database, so one person does this and tells the
   others. Back it up first, then run these in `matchify-backend`. The first only shows what is missing.

```
npm run migrate -- --status
npm run migrate
```

The newest migrations are 020, 021 and 022. Until they are applied, the API reports that a migration is needed and some
features fail.

3. **Run it on your computer.** Deployment is cancelled for now, so each of us runs it locally (section 5).

## 2. What I have done (Muhammad Ali Khan)

**12 Dec: the Android app, from zero**

- Set up the app in `matchify-mobile`, with the same colours and fonts as the website, in light and dark.
- Sign-up, sign-in, password reset and email confirmation, on the same API, accounts and database as the website.
- Home, Discover, Matches, Bookings, Profile, Wallet and Notifications screens.
- Push notifications through Firebase, in the app and in the API.
- Automated tests for the app. GitHub runs them on every push.

**14 Dec: the missing features**

| Feature | Website | Android |
|---|---|---|
| Lighting, parking and equipment as proper venue fields | Added | Added |
| Block and unblock a rival team | Added | Added |
| Send, answer and score rival challenges | Already there | Added |
| Swap players and save balanced teams | Already there | Added |
| Booking tracker and check-in codes | Already there | Added |
| Owner withdrawals (demo money) | Already there | Added |
| Accept a critical injury warning before booking | Already there | Added |
| Venues on a map | Fixed a missed "Search this area" | Added |
| Google sign-in | Already there | Added (needs a key) |

I also fixed the API not starting when `SMTP_SECURE` is blank, updated the module checklist, and wrote the progress page
and this guide.

The rest of the team built the API, the website, the AI service and the chatbot, and in the app the owner and admin
screens, teams, tournaments, bank transfers, AI features and chat.

## 3. Progress by module

| Module | Website | Android | Overall | Still to do |
|---|---|---|---|---|
| 6.1 Authentication and roles | 91% | 90% | **90%** | Add the Google keys; check that real emails arrive |
| 6.2 Facility management | 100% | 100% | **100%** | Update the database; add and approve a real venue on the live site |
| 6.3 Ground listing and location | 100% | 100% | **100%** | Supervisor: is OpenStreetMap fine instead of Google Maps? |
| 6.4 Slots and bookings | 100% | 100% | **100%** | Nothing |
| 6.5 Smart player matching | 88% | 88% | **88%** | Supervisor: skill level rule and scoring weights |
| 6.6 Tournaments and leagues | 100% | 100% | **100%** | Nothing |
| 6.7 Payments and billing | 87% | 85% | **86%** | Supervisor: commission. Withdrawals use demo money; a live booking check is left |
| 6.8 No-show and attendance | 88% | 86% | **87%** | Supervisor: penalties and automatic no-shows |
| 6.9 Notifications | 86% | 86% | **86%** | Add the email and Firebase keys, then check both |
| 6.10 Admin dashboard and analytics | 100% | 100% | **100%** | Nothing |
| 6.11 Pricing and ground management | 100% | 100% | **100%** | Nothing |
| 6.12 Ratings and reviews | 100% | 100% | **100%** | Nothing |
| 6.13 Reports | 100% | not planned | **100%** | Nothing |
| 6.14 AI recommendations | 100% | 100% | **100%** | Retrain on real bookings |
| Chatbot | 86% | 100% | **92%** | Add the Groq key; a native speaker checks the Urdu |
| **Total** | **95%** | **95%** | **95%** |  |

The percentage is the share of checklist lines marked Done in `docs/MODULE_CHECKLISTS.md`. 100% means every line is
built. A module is finished only when its "Still to do" says Nothing. **6 of the 14 modules are finished:** 6.4, 6.6,
6.10, 6.11, 6.12 and 6.13.

## 4. What is next

Do these in order. Agree who takes each one.

| # | Task | How | Finished when |
|---|---|---|---|
| 1 | Update the database | Section 1, step 2 | `http://localhost:4000/api/health` reports no missing migration |
| 2 | Ask the supervisor | The four questions below | We have four answers in writing |
| 3 | Try the new app screens on a phone | The phone checklist below | Every line is ticked, or has a bug reported |
| 4 | Real emails | Set the `SMTP_` values and `MAIL_MODE=smtp` in the API's `.env`. Test with `npm run mail:test -- --to you@gmail.com` | A sign-up email and a reset email arrive |
| 5 | Google sign-in | `GOOGLE_CLIENT_ID` in the API's `.env`, and an Android client in the same Google project | A real Google account signs in on both |
| 6 | Push notifications | Firebase steps in `matchify-mobile/README.md` | A booking shows a notification on a phone |
| 7 | Chatbot | `GROQ_API_KEY` in the API's `.env`. Then a native speaker reads the Urdu and Roman Urdu replies | It answers a free question, and the wording is approved |
| 8 | Live checks | Only when deployment is back on. See `DEPLOYMENT.md` | One booking works from start to end on the live site |
| 9 | Retrain the AI | Admin → AI → Retrain, once there are real bookings | The new scores are noted for the report |

**Questions for the supervisor**

1. **Maps (6.3):** the proposal names Google Maps. We use OpenStreetMap, which is free and needs no key. Is that accepted?
2. **Matching (6.5):** should a player with the wrong skill level be stopped from joining? Are the scoring weights final?
3. **Payments (6.7):** does Matchify take a commission on bookings? If yes, how much?
4. **No-shows (6.8):** are the penalties right (a warning first, then a 7, 14 or 30 day pause after 3 in 30 days)?
   Should unmarked sessions count as no-shows automatically?

**Phone checklist**

- **Player:** open the map in Discover, move it and search that area. Book a slot and find the check-in code.
- **Match organizer:** split the players into two teams, swap two of them and save.
- **Captain:** challenge a rival, answer from the other captain's account, enter a score, then block and unblock.
- **Owner:** add lighting, parking and equipment to a venue. Enter a player's check-in code. Withdraw demo money.
- **Admin:** approve a new venue, and look up a user.

## 5. Run it on your computer

You need Node 22 and Python 3.13. For Android you also need Android Studio and JDK 17 or 21.

| Part | Folder | First time | Every time |
|---|---|---|---|
| API | `matchify-backend` | `npm install`, then copy `.env.example` to `.env` and fill it in | `npm run dev` |
| Website | `matchify-web` | `npm install`, then create `.env.local` with `VITE_LIVE_MODULES=all` | `npm run dev` |
| Android | `matchify-mobile` | `npm install`, then copy `.env.example` to `.env`, then `npm run android` | `npm start` |
| AI (optional) | `matchify-ai` | See `matchify-ai/README.md` | See the same file |

- **Start the API first.** The website is then at `http://localhost:5173`.
- **The API's `.env` needs** `DATABASE_URL` (the Supabase address) and `JWT_SECRET`. Every other key is optional.
- **Using a phone:** put it on the same Wi-Fi as your computer. In the app's `.env`, set
  `EXPO_PUBLIC_API_URL=http://YOUR-COMPUTER-IP:4000/api`. On Windows, allow Node through the firewall.
- **An emulator** works with the address already in `.env.example`.
- **Admin account:** admins can't sign up. In `matchify-backend` run
  `npm run create-admin -- --email you@gmail.com --name "Your Name"`.
- **Background jobs:** we share one database, so keep `AI_JOBS=on` on one computer only. Everyone else sets `AI_JOBS=off`.

| Problem | Fix |
|---|---|
| The API says a migration is needed | Section 1, step 2 |
| The website shows demo data | Create `matchify-web/.env.local` with `VITE_LIVE_MODULES=all`, then restart it |
| The app can't reach the server | Check the IP address, the Wi-Fi and the firewall, and that the API is running |
| The app opens on a "Development Build" screen | Run `npm start` in `matchify-mobile`, then pick your computer |
| No Google button | `GOOGLE_CLIENT_ID` is empty in the API's `.env` |

## 6. Rules for working together

1. **Pull before you start**, and commit small pieces often.
2. **Never commit** `.env` files, keys or `google-services.json`. Share secrets privately, not on GitHub.
3. **Test before you push.** API: `npm run typecheck` and `npm test` (the tests need a local PostgreSQL). Website:
   `npm run lint`, `npm test` and `npm run build`. App: `npm run typecheck`, `npm run lint` and `npm test`.
4. **Check GitHub after you push.** All four checks (backend, web, mobile, ai) must be green.
5. **Database changes** go in a new numbered file in `matchify-backend/db/migrations`. Tell everyone before applying it.
6. **When you finish a feature,** update its line in `docs/MODULE_CHECKLISTS.md`.

## 7. Where to look

| File | What is in it |
|---|---|
| `docs/MODULE_CHECKLISTS.md` | Every feature, per role, with its status |
| `docs/MODULE_PROGRESS.md` | The percentages in detail, and the test results |
| `docs/BOOKING_TRACKING_API.md` | Booking tracker and check-in codes |
| `matchify-backend/README.md` | API setup, migrations and endpoints |
| `matchify-mobile/README.md` | App setup, Firebase, Google sign-in and releases |
| `DEPLOYMENT.md` | Hosting, for when deployment is back on |
