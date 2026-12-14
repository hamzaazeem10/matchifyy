# Matchify module progress (14 Dec 2026)

**6 of the 14 proposal modules are done.** 2 more are built and only wait for a supervisor decision. The other 6, and
the chatbot, are mostly built with a few named items left. No module is unstarted.

| | Modules | Count |
|---|---|---|
| Done | 6.4, 6.6, 6.10, 6.11, 6.12, 6.13 | 6 |
| Built, waiting for a supervisor decision | 6.5, 6.8 | 2 |
| Mostly built, items left | 6.1, 6.2, 6.3, 6.7, 6.9, 6.14 | 6 |
| Not started | none | 0 |

The chatbot is a separate module in the proposal. It is mostly built too.

**What "done" means here.** The rule comes from `docs/MODULE_CHECKLISTS.md`: every line of the module is marked Done on
the platforms it names, and its sign-off checks (if it lists any) have been run. The six done modules list no sign-off
checks. Nothing has been proven on a live site, because deployment is cancelled for now.

## Progress by module

"Lines" are the checklist lines marked Done, out of those that apply to that platform.

| Module | Web lines | Android lines | Status | What is left |
|---|---|---|---|---|
| 6.1 Authentication and roles | 10 of 11 | 9 of 10 | Items left | Google sign-in: needs a `GOOGLE_CLIENT_ID` on the web, not built on Android. Real emails not checked |
| 6.2 Facility management | 6 of 7 | 6 of 7 | Items left | Lighting, parking and equipment are names in a list, not proper fields |
| 6.3 Ground listing and location | 7 of 7 | 4 of 5 | Items left | No map view on Android. The web uses OpenStreetMap; the proposal says Google Maps |
| 6.4 Slots and bookings | 12 of 12 | 12 of 12 | **Done** | Nothing in the checklist (see the note on check-in below) |
| 6.5 Smart player matching | 7 of 8 | 7 of 8 | Decision | Should the wrong skill level stop a player joining? Are the scoring weights final? |
| 6.6 Tournaments and leagues | 11 of 11 | 11 of 11 | **Done** | Nothing |
| 6.7 Payments and billing | 13 of 15 | 11 of 13 | Items left | Owner withdrawals are simulated on the web and missing on Android. Commission is undecided |
| 6.8 No-show and attendance | 7 of 8 | 6 of 7 | Decision | Penalty values, and whether to flag no-shows automatically (off by default) |
| 6.9 Notifications | 6 of 7 | 6 of 7 | Items left | Built, but real emails (SMTP) and real phone push (Firebase) have not been checked |
| 6.10 Admin dashboard and analytics | 7 of 7 | 7 of 7 | **Done** | Nothing |
| 6.11 Pricing and ground management | 6 of 6 | 6 of 6 | **Done** | Nothing |
| 6.12 Ratings and reviews | 6 of 6 | 6 of 6 | **Done** | Nothing |
| 6.13 Reports | 6 of 6 | not planned | **Done** | Nothing. Reports are web only by design |
| 6.14 AI recommendations | 8 of 8 | 5 of 7 | Items left | Android can't send or answer rematch challenges, or save balanced teams. Models still need real booking data |
| Chatbot | 6 of 7 | 5 of 5 | Items left | Needs a `GROQ_API_KEY` check, and a native speaker to review the Urdu replies |
| **Total** | **118 of 126** | **101 of 111** | | |

## Found while checking the code

These are not in the checklist yet.

1. **A fresh setup does not start.** `.env.example` has an empty `SMTP_SECURE=` line and the API refuses an empty value.
   Until it is fixed, delete that line from your `.env` or set it to `false`.
2. **Check-in codes are web only.** The booking tracker and check-in by code were added on 14 Dec. The Android app does
   not show them, so a player using the app can't see their code. The venue can still mark attendance by hand.
3. **Critical injury warning on Android (6.14).** The proposal says the player must accept this warning before booking.
   The website asks for that; the app only shows the warning.
4. **Blocking a rival team (6.14).** The proposal asks for it and no code for it was found. Players can switch rivalries
   off completely.

## What to do next

1. **Ask the supervisor** about matching rules (6.5) and penalties (6.8). With no changes requested, this takes the count
   from 6 to 8 without new code. Ask about commission (6.7) and Google Maps (6.3) in the same meeting.
2. **Build what is missing:** facility fields (6.2), the Android map (6.3), Android Google sign-in (6.1), Android
   withdrawals (6.7), and rematch challenges and saved teams on Android (6.14).
3. **Add the keys and check by hand:** Google, SMTP, Firebase and Groq (6.1, 6.9, chatbot).
4. **Run the live sign-off checks** when deployment is back on. 6.1, 6.2 and 6.7 can't be fully signed off before that.

## How this was checked

Code: `main` at commit `959f2e6`. The lines were counted from the checklist, and the gaps were looked up in the code. Not
every Done line was retried by hand.

| Part | Tests |
|---|---|
| API | 883 passed, run without a local `.env` (local settings such as `WALLET_DEMO_MONEY=off` make some tests fail) |
| Website | 788 passed; build OK |
| Android app | 193 passed, 7 skipped; type check and lint OK |
| AI service | 53 passed, 8 skipped |
| GitHub checks | Passed on this commit |

On a real phone (Samsung A16, an earlier build), the player's main screens worked. Team, tournament, owner and admin
screens, and push notifications, have not been tried on a phone.

`STATUS_2026-12-12.md` and `ENGINEERING_TRACKER_2026-12-13.md` are older than this page. They say the mobile app (0%) and
the Android AI and chatbot screens are not built; those exist now.
