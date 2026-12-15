# Matchify module scores against the project proposal (15 Dec 2026)

Each module of the approved proposal ("Project Proposal main-2.docx", section 6) is scored out of 100% by checking every
feature the proposal lists for it against what is built **and working on the live system** (website
https://matchify-fyp.vercel.app, API on Render, AI service on Vercel, database on Supabase). A feature the proposal names
that is missing, switched off, or not working live loses its share of the module.

**Overall: 93% against the proposal.** 10 of the 15 modules are at 100%. One module is far behind (6.7 Payments: the
proposal's in-app wallet was removed on 15 Dec). The mobile app has about 85% of the website's screens.

## Scores

| Module | Score | What the proposal asks for | What is missing or not working |
|---|---|---|---|
| 6.1 Authentication and roles | **95%** | Registration, login, role-based access, profile, password reset, verification; Player, Captain, Owner, Admin | Everything works, including real verification and reset emails (Gmail API, live). The extra "Sign in with Google" button fails on the live site: its Google client does not list matchify-fyp.vercel.app. |
| 6.2 Facility management | **100%** | Facility details, court capacity, lighting, parking, equipment | Nothing |
| 6.3 Ground listing and geo-location | **90%** | Map search, bounding-box search, 5/10 km radius, nearby recommendations, **Google Maps** | Built on OpenStreetMap instead of Google Maps (free, no key). Everything else works. |
| 6.4 Slots and bookings | **100%** | Owners create slots, slot length, real-time availability, booking and cancellation, history | Nothing |
| 6.5 Smart player matching | **95%** | Detect slots needing players, suggest to nearby users, join requests, notifications, scoring by skill, availability, distance, reliability | All built with the proposal's weights. Open: whether a wrong skill level blocks joining (supervisor decision). |
| 6.6 Tournaments and leagues | **100%** | Tournaments, leagues, registration, scheduling, brackets, leaderboards | Nothing |
| 6.7 Payments and billing | **40%** | **In-app wallet**: create, top up (simulated), pay bookings from it, refunds to it, owner wallet credit, transaction history, secure logging | The wallet was removed on 15 Dec: players now pay the owner by bank transfer and the owner approves it. Payment logging, owner approval and refunds outside the app work. Wallet, top-up, wallet payments and owner credit are missing (the API still has them behind `WALLET_PAYMENTS`, off). |
| 6.8 No-show and attendance | **100%** | No-show detection, penalties, cancellation policies, reliability score | Nothing (penalty values await a supervisor decision, but every feature is built) |
| 6.9 Notifications | **85%** | Booking confirmations, reminders, matching alerts, tournament updates, **email and push** | Email works live since 15 Dec. Push notifications to phones do not: the server has no Firebase key. |
| 6.10 Admin dashboard and analytics | **100%** | Peak hours, ground usage, revenue, user activity | Nothing |
| 6.11 Pricing and ground management | **100%** | Update prices, peak-hour pricing, availability, staff | Nothing |
| 6.12 Ratings and reviews | **100%** | Ground ratings, player reviews, feedback, reputation | Nothing |
| 6.13 Reports | **100%** | Booking, revenue, tournament and user reports; PDF and CSV export | Nothing on the website (the app has no reports: see parity) |
| 6.14 AI recommendations and predictions | **95%** | Ground recommendations, demand and no-show prediction, slot suggestions, player scoring, alternatives, behaviour analysis, reliability flags, smart notifications, injury risk, rivals and rematches | All built and running on the live AI service. Smart notifications reach phones only as in-app alerts until push works (6.9). |
| Chatbot | **95%** | Scripted flows plus an LLM fallback, booking and owner help, complaints and tickets, AI explanations, English and Urdu, on web and mobile | All built; the Groq model is live. The Urdu replies have not been reviewed by a native speaker. |
| **Overall** | **93%** | | |

## Website and mobile app

The proposal asks for "a web and mobile-based" platform. These website features have no screen in the Android app yet:

| Website feature | In the app |
|---|---|
| Reports with PDF and CSV export (6.13) | No |
| Events and adverts (owners post them, admins approve them) | No |
| Explore: sports places found on public map data | No |
| Scorers: ask someone to keep a game's score, record results | No |
| Support tickets page (raise, follow and answer tickets) | Only from the chat |
| Admin: AI model status and retraining, admin accounts, platform policies | No |
| "How the AI works" explainer | No |

The app also points its "Matchify on the web" link and email links at `https://matchify.vercel.app`, which is not this
project's site. It must be `https://matchify-fyp.vercel.app`.

## Decisions taken on 15 Dec 2026

- **Payments (6.7):** keep bank transfers approved by the owner; the wallet stays removed. 6.7 stays below 100% against
  the proposal's wording; explain the change to the supervisor (no real money moves through Matchify).
- **Maps (6.3):** keep OpenStreetMap; present it as the free equivalent of Google Maps.
- **Push notifications (6.9):** not now; notifications are in-app and by email.

So the work now is: app parity with the website, the website link in the app, a full check of the live website and the
app, and the final APK.

## Done on 15 Dec 2026 (after scoring)

**App parity.** The Android app now has every website feature in the table above: Events, Players, History, Scoring
(ask a scorer, answer, record a score), Explore, Support tickets, How the AI works, owner Adverts and Reports (PDF and CSV
through the phone's share sheet), and admin Adverts, AI, Policies and Admins; the player home shows adverts and coming
events. Its website link is https://matchify-fyp.vercel.app. App version 1.1.0 (build 2).

**Checks run**

| Check | Result |
|---|---|
| Website lint and unit tests | Clean; 847 of 847 pass |
| App type check, lint and tests | Clean; 220 pass, 7 skipped (one slow test passes when run alone) |
| Live site, signed in as a player: 41 pages and detail pages | Every API request 200, no error shown |
| Live site form validation (profile: empty name, bad phone) | Refused with clear messages |
| Every page of every role (player, captain, owner, staff, admin), local copy of the same code: `qa/e2e_smoke.cjs` | 73 of 73 pass |
| Flows: owner setup, people and reviews, teams and tournaments, discovery | 14/14, 10/10, 16/16, 11/11 |
| Flow: sign-up and account | 15 of 16 (the miss: the script expects a Linux machine name) |
| Flow: bookings (`qa/e2e_bookings.cjs`) | Not run: the script still tops up the removed wallet and needs rewriting for bank transfers |

## What brings every module to 100%

| Module | Work |
|---|---|
| 6.1 | Add https://matchify-fyp.vercel.app to the Google sign-in client (owned by the team's other Google account) |
| 6.3 | Google Maps needs a Google Maps API key with billing turned on; or the supervisor accepts OpenStreetMap |
| 6.5, 6.8 | Supervisor decisions only |
| 6.7 | Bring the wallet back next to bank transfers: balance, demo top-up, pay from wallet, refunds to wallet, owner credit, history |
| 6.9, 6.14 | Firebase for push: a Firebase project, its key on the server, and the app built with `google-services.json` |
| Chatbot | A native Urdu speaker reviews the replies |
| Parity | Done (see above) |
