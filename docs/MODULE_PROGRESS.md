# Matchify module progress (14 Dec 2026)

**Matchify is 95% built: 95% on the website and 95% on Android.** 6 of the 14 proposal modules are fully done (43%).
The other 8 are built, and what is left on them is not app code: 3 wait for a supervisor decision and 5 wait for real
keys, real data or a check on the live site. No module is unstarted.

| | Modules | Count |
|---|---|---|
| Done | 6.4, 6.6, 6.10, 6.11, 6.12, 6.13 | 6 |
| Built, waiting for a supervisor decision | 6.3, 6.5, 6.8 | 3 |
| Built, waiting for real keys, data or a live check | 6.1, 6.2, 6.7, 6.9, 6.14 | 5 |
| Not started | none | 0 |

The chatbot is a separate module in the proposal. It is built too, and waits for a key and a language review.

**What "done" means here.** The rule comes from `docs/MODULE_CHECKLISTS.md`: every line of the module is marked Done on
the platforms it names, and its sign-off checks (if it lists any) have been run. The six done modules list no sign-off
checks. Nothing has been proven on a live site, because deployment is cancelled for now.

## Progress by module

The percentage is the share of checklist lines marked Done, out of those that apply to that platform. "Overall" counts
both platforms together. At 100% every line is built, but a check or a decision may still be open: see Status.

| Module | Website | Android | Overall | Status | What is left |
|---|---|---|---|---|---|
| 6.1 Authentication and roles | 91% (10 of 11) | 90% (9 of 10) | **90%** | Keys | Google sign-in is built on both. It needs a `GOOGLE_CLIENT_ID`, and an Android client in Google Cloud. Real emails not checked |
| 6.2 Facility management | 100% (7 of 7) | 100% (7 of 7) | **100%** | Live check | Add a real venue on the live site and approve it. Needs migration 022 |
| 6.3 Ground listing and location | 100% (7 of 7) | 100% (5 of 5) | **100%** | Decision | Is OpenStreetMap acceptable? The proposal says Google Maps. Try the map on a slow connection |
| 6.4 Slots and bookings | 100% (13 of 13) | 100% (13 of 13) | **100%** | **Done** | Nothing. Check-in codes need migration 021 |
| 6.5 Smart player matching | 88% (7 of 8) | 88% (7 of 8) | **88%** | Decision | Should the wrong skill level stop a player joining? Are the scoring weights final? |
| 6.6 Tournaments and leagues | 100% (11 of 11) | 100% (11 of 11) | **100%** | **Done** | Nothing |
| 6.7 Payments and billing | 87% (13 of 15) | 85% (11 of 13) | **86%** | Real money | Withdrawals are simulated on both: no payment provider is connected. Commission is undecided |
| 6.8 No-show and attendance | 88% (7 of 8) | 86% (6 of 7) | **87%** | Decision | Penalty values, and whether to flag no-shows automatically (off by default) |
| 6.9 Notifications | 86% (6 of 7) | 86% (6 of 7) | **86%** | Keys | Real emails (SMTP) and real phone push (Firebase) have not been checked |
| 6.10 Admin dashboard and analytics | 100% (7 of 7) | 100% (7 of 7) | **100%** | **Done** | Nothing |
| 6.11 Pricing and ground management | 100% (6 of 6) | 100% (6 of 6) | **100%** | **Done** | Nothing |
| 6.12 Ratings and reviews | 100% (6 of 6) | 100% (6 of 6) | **100%** | **Done** | Nothing |
| 6.13 Reports | 100% (6 of 6) | not planned | **100%** | **Done** | Nothing. Reports are web only by design |
| 6.14 AI recommendations | 100% (9 of 9) | 100% (8 of 8) | **100%** | Real data | Retrain the models on real bookings once there are users |
| Chatbot | 86% (6 of 7) | 100% (5 of 5) | **92%** | Keys | Needs a `GROQ_API_KEY` check, and a native speaker to review the Urdu replies |
| **Total** | **95%** (121 of 128) | **95%** (107 of 113) | **95%** |  |  |

## Built on 14 Dec

1. **Facility fields (6.2):** lighting, parking and equipment are proper fields in the database, website and app.
2. **Check-in codes in the app (6.4):** the player sees the code and the booking's progress; the venue enters the code.
3. **Map in the app (6.3):** venues on a map, with search in the visible area.
4. **Google sign-in in the app (6.1):** the button appears when the API has a client ID.
5. **Withdrawals in the app (6.7):** simulated, the same as on the website.
6. **Rivals (6.14):** captains send, answer and score rematch challenges in the app, and can block a team on both.
7. **Balanced teams (6.14):** swap players and save the teams in the app.
8. **Critical injury warning (6.14):** the app now asks the player to accept it before booking.
9. **Setup fix:** the API starts with the empty `SMTP_SECURE=` line from `.env.example`.

## What to do next

1. **Apply migrations 020, 021 and 022** to Supabase (`npm run migrate`, after a backup) if they are not there yet.
   Without them the new version of the API reports that a migration is needed.
2. **Ask the supervisor** about Google Maps (6.3), matching rules (6.5), penalties (6.8) and commission (6.7).
3. **Add the keys and check by hand:** Google, SMTP, Firebase and Groq (6.1, 6.9, chatbot).
4. **Try the new app screens on a phone.** They have automated tests only so far.
5. **Run the live sign-off checks** when deployment is back on (6.1, 6.2, 6.7).

## How this was checked

Code: `main` at commit `255ad9b`. The lines were counted from the checklist. Not every Done line was retried by hand.

| Part | Tests |
|---|---|
| API | 890 passed |
| Website | 792 passed; build OK |
| Android app | 221 passed, 7 skipped; type check and lint OK; debug app and release bundle build OK |
| AI service | 53 passed, 8 skipped (not changed since that run) |

On a real phone (Samsung A16, an earlier build), the player's main screens worked. The screens built
on 14 Dec, the team, tournament, owner and admin screens, and push notifications have not been tried on a phone.

`STATUS_2026-12-12.md` and `ENGINEERING_TRACKER_2026-12-13.md` are older than this page. They say the mobile app (0%) and
the Android AI and chatbot screens are not built; those exist now.
