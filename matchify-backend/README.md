# Matchify API

Node.js + TypeScript (Express 5) backend for Matchify, running on the existing Supabase PostgreSQL database.

**Done so far:**
- **Phase 0:** database fixes, real sign-in, sessions and roles.
- **Phase 1a:** facilities, courts, slots and the schedule for ground owners.
- **Phase 1c:** admin approval of new facilities, and player discovery with real availability.
- **Phase 2:** bookings, payments and refunds, the wallet, and owner booking rules.
- **Phase 3:** attendance and no-shows, the reliability score and its penalty, facility reviews and moderation, notifications with live updates and preferences.
- **Phase 4:** matches and join requests, teams, tournaments and leagues, player profiles, player reviews, the sports a player plays.
- **Phase 5:** the map of venues.
- **Phase 6:** admin overview and user management, analytics and reports (CSV / PDF), peak pricing, front-desk staff.
- **Phase 7:** the AI features with the AI service (`matchify-ai`): no-show risk, demand forecasts, recommendations, slot suggestions and alternatives, injury-risk advice, player matching and invitations, rivals and rematch challenges, smart notifications, the chat assistant and support tickets.
- **Phase 8:** production readiness: real email over SMTP, serving the web app from the API (`WEB_DIST`), a Dockerfile, migrations and admin creation that run from the build (`dist/cli`), real platform numbers for the landing page, per-account sign-in protection, and concurrency fixes (a player's bookings made at once are handled one by one, so the wallet and the clash check can't be raced).

Deployment (Render or your own server with Docker) is described in `DEPLOYMENT.md` at the repository root.

## 1. Update the database (once)

The files in `db/migrations/` fix problems found in the schema review and add what the app needs. Run them **in order**, either way:

- **Supabase SQL Editor:** open each file, paste, Run, in number order.
- **Command line:** set `DATABASE_URL` in `.env` (step 2) and run `npm run migrate`. Check first with `npm run migrate -- --status`.

`npm run migrate` only runs files it hasn't applied yet. Every file is also safe to run more than once. If 002 reports overlapping slots, it stops without changing anything and lists them: delete or fix those slots, then run it again.

| File | What it does |
|---|---|
| `001_lock_down_public_api.sql` | Turns on row-level security for every table and removes the public `anon`/`authenticated` access, so nothing is reachable through Supabase's public REST API with the anon key. The backend (table owner) is unaffected. |
| `002_booking_integrity.sql` | No overlapping slots per court; `create_booking` rejects past slots and inactive courts/grounds; `bookings.payment_status` stays in step with payments; paid bookings can only be cancelled with a refund; removes the duplicate `get_user_notifications` that made one-argument calls fail. |
| `003_auth_sessions_and_reference_data.sql` | `user_sessions` table (one row per signed-in device); inserts the four roles and six sports if they are missing. |
| `004_facility_and_court_details.sql` | Facilities get an operating status (open / temporarily closed / inactive), an approval status (existing ones are approved; new ones wait for an admin) and a contact email; coordinates become optional. Courts get a status (active / maintenance / inactive), a court type and indoor/outdoor. `is_active` stays in step with the new statuses automatically. |
| `005_facility_approval_details.sql` | Records why a facility was rejected and when an admin decided. |
| `006_bookings_and_wallet.sql` | Bookings record when they were confirmed and completed, who cancelled, and a request key so a retried request never books twice; at most one live payment per booking; owner booking rules (`owner_booking_settings`); the wallet ledger function `wallet_post` (locks the account, never below zero, a repeated key moves money once); `settle_due_bookings`, which completes finished sessions (crediting the owner for wallet payments) and expires requests nobody confirmed before the start (refunding wallet payments). |
| `007_trust_reviews_notifications.sql` | `reliability_breakdown` / `refresh_reliability` (the score from attendance and player reviews, stored in `users.reliability_score`); `refresh_ground_rating` (keeps `grounds.rating` and `total_reviews` right); one review per player per facility; `notification_preferences`; a trigger that signals new notifications (`pg_notify`) for live updates. |
| `008_matches_teams_tournaments.sql` | One live match per booking and why one was cancelled; `penalty_log.match_id`; `team_requests` and `team_invitations`; tournament games keep their round, position and byes, and the tournament its champion; `validate_tournament_match` accepts byes and league draws; `player_sports`; `settle_due_matches` (matches are completed when their session ends and cancelled with their booking, and players are told). |
| `009_admin_pricing_staff.sql` | Account suspension (`suspended_at`, reason, by whom); `pricing_rules` with `pricing_rule_for` and `price_for_slot`; `slots.base_price` and `pricing_rule_id`; the `Facility Staff` role, `facility_staff` and `manages_ground`. |
| `010_ai_features.sql` | No-show score on each booking (risk, reasons, when, reminder and owner-alert times); `notifications.link`; `ai_notification_log` (each smart notification once) and `ai_events` (were suggestions shown, opened, booked); `match_invitations`; `team_challenges` (rematches); `assistant_conversations` and `assistant_messages` (with intent, confidence, route, feedback and admin labels); `support_tickets.conversation_id`. |
| `011_ai_noshow_source.sql` | Whether a stored no-show score came from the model or the rule-based estimate. |
| `012_assistant_support.sql` | Chat assistant: the conversation's current topic (`last_topic`, for follow-up questions) and `cleared_at` ("Clear conversation"); `support_tickets.escalated_at` (waiting for a person). Additive only. |
| `018_google_signin_card_payments_email.sql` | `users.google_sub` (Sign in with Google); `card_checkouts` (Stripe card top-ups, credited once); `notifications.emailed_at` (email copies; existing rows count as sent); the 6.8 cancellation-policy columns that used to be the hand-run `docs/attendance_schema_change.sql`. Additive only. |
| `018_push_devices.sql` | Push notifications to the Android app: `push_devices` (each phone's Firebase token, tied to its sign-in) and `push_outbox` (messages waiting to be sent, filled by a trigger on `notifications`). Additive only. |
| `022_facility_details.sql` | Lighting, parking and equipment as proper fields: `grounds.lighting`, `parking_available`, `parking_spaces` and the `facility_equipment` table. Additive only; existing venues get their fields from the amenities they already list. |
| `023_proposal_scope_fixes.sql` | Gaps found against the FYP proposal. `platform_settings` (admin Policies: no-show penalty ladder and AI alert thresholds; empty = today's defaults) and a reliability score that also counts late cancellations, unpaid bank-transfer holds and on-time payments (`reliability_factors()`, a trigger on `payment_events`). Additive only; players with none of those events keep the same score. |
| `021_booking_check_in.sql` | One-time check-in codes: `booking_check_ins` and the triggers that issue them. Additive only. |
| `020_manual_payments.sql` | Manual owner-to-player payments: `owner_payment_accounts` (bank title, bank, account number or IBAN, instructions, QR image, advance %); on `payments` the hold, the payee copy, the player's submission (amount, reference, receipt image), the owner's review and the balance; the `Submitted` payment status; `payment_events` (audit trail); `expire_payment_holds()`. Additive only. |
| `019_partial_refunds.sql` | `payments.refunded_amount` (what a refund actually gave back) and `payment_kept()`, so the share a venue keeps from a late cancellation counts as revenue. Additive only; fills in older wallet refunds from the ledger. |

`db/tests/migrations_001_003.test.sql` checks all of the above on a **throwaway copy** of the database (it rolls everything back).

`db/baseline/000_supabase_schema_snapshot.sql` is a copy of the live schema rebuilt from the export. It is used to create test databases. **Do not run it against Supabase.**

## 2. Configure

```bash
cp .env.example .env
```

Fill in `DATABASE_URL` (Supabase → Project Settings → Database → connection string) and `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

`.env` is server-only and git-ignored. Never put these values in the web app.

For full TLS verification, download Supabase's CA certificate (Project Settings → Database → SSL) and set `DATABASE_CA_CERT` to its path.

**AI service (optional but recommended).** Run `matchify-ai` (see its README) and set `AI_SERVICE_URL` and the same `AI_API_KEY` in both. Without it every AI feature still works with simpler rule-based answers. `AI_JOBS=on` runs the smart notifications and no-show scoring every 5 minutes and asks the AI service to retrain weekly (`AI_RETRAIN_DAY`, 0 = Sunday, at `AI_RETRAIN_HOUR`, Pakistan time). Run the API as a single instance, or turn `AI_JOBS` off on all but one.

**Chat assistant language model (optional).** Set `AI_PROVIDER=groq` with `GROQ_API_KEY`, or `AI_PROVIDER=gemini` with `GEMINI_API_KEY`; `LLM_FALLBACK_PROVIDER` names a backup tried when the first one fails. The keys stay on the server. Without a key the assistant still answers its scripted topics, from the user's own data, and offers "did you mean" choices for the rest.

**Push notifications to the Android app (optional).** Set `FIREBASE_SERVICE_ACCOUNT` to the service account key of the Firebase project (JSON on one line, or base64). Steps in `matchify-mobile/README.md`. Without it nothing is sent.

## 3. Run

```bash
npm install
npm run dev                 # http://localhost:4000/api, reloads on change
npm run build && npm start  # production
npm run migrate:prod        # migrations from the build (no dev tools needed), for deploys
```

With `WEB_DIST=../matchify-web/dist` the server also serves the built web app (one address for the whole site, with
its own security headers and caching). Docker: `docker build -t matchify-api .`; run migrations with
`docker run --env-file .env matchify-api node dist/cli/migrate.js`.

Create an admin account (admins cannot sign up on the website):

```bash
npm run create-admin -- --email admin@matchify.pk --name "Talha Admin"
```

## 4. Connect the web app

In `matchify-web/.env.local`:

```
VITE_LIVE_MODULES=auth,venues,bookings,people,community,reports,pricing,staff,ai
```

`auth` connects sign-in and accounts. `venues` connects Facilities, Courts, Slots, Schedule, the player Discover and facility pages, and the admin's facility approvals. `bookings` connects the booking flow, My bookings, the owner's Bookings and Payments pages, the Wallet and the owner's booking rules. `people` connects notifications (with live updates), notification settings, reliability scores, facility reviews and the admin's review moderation. `community` connects matches, teams, tournaments and leagues, player profiles and reviews, and Settings → Sports. `reports` connects the owner dashboard, Analytics (owners and admins), Reports (CSV and PDF downloads), the admin overview and the admin's Users page (suspend and reinstate). `pricing` connects peak / off-peak pricing rules. `staff` connects the owner's Staff page and the front-desk staff accounts. `ai` connects suggestions and recommendations, alternatives when a slot is taken, injury-risk advice, no-show risk and the demand heat map for owners, suggested players and invitations, Rivals, the chat assistant, Support tickets and the admin AI page.

Run the backend (`npm run dev`) and the web app (`npm run dev`). The web app forwards `/api` to `http://localhost:4000`. Sign-in, registration, password reset, profile and sessions now use the real database.

While `auth` is live, the built-in demo logins are hidden. The player dashboard is built from the connected modules.

## 5. Test

The tests need a local PostgreSQL. They create and delete their own `matchify_test` database. That database runs on UTC like Supabase, and its clock (`app_now()`) is set to read about midday whenever the tests run, so tests that move a session to "a few hours ago" never cross midnight.

```bash
TEST_PG_ADMIN_URL=postgresql://postgres:postgres@localhost:5432/postgres npm test
npm run typecheck
```

## Endpoints

Every endpoint lives under `/api`. Errors are JSON: `{ "message": "...", "errors": { "field": "..." } }`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | – | Database reachable |
| POST | `/auth/register` | – | `full_name, email, phone, password, role` (player / team_captain / ground_owner) |
| POST | `/auth/login` | – | `email, password, remember?` |
| POST | `/auth/refresh` | cookie | New access token; rotates the refresh cookie |
| POST | `/auth/logout` | cookie | Revokes this session |
| GET | `/auth/me` | token | Current user |
| POST | `/auth/forgot-password` | – | Same reply whether or not the email exists |
| POST | `/auth/reset-password` | – | `token, newPassword`; signs out every device |
| POST | `/auth/change-password` | token | `current_password, new_password`; signs out other devices |
| GET | `/auth/sessions` | token | Signed-in devices |
| DELETE | `/auth/sessions/:id` | token | Sign out one other device |
| POST | `/auth/sessions/revoke-others` | token | Sign out all other devices |
| GET | `/auth/providers` | – | `{ google: { clientId } \| null }`: which sign-in buttons to show |
| POST | `/auth/google` | – | `credential` (Google ID token), and for a new account `role, phone, full_name?`. Existing account with the same Google id: signs in. Same email, not yet linked: links Google only for Gmail or a Google Workspace address (`hd` claim), otherwise 409 (sign in with the password). New account without role/phone: `{ needsSignup, email, full_name }`. Needs `GOOGLE_CLIENT_ID` |
| GET / PATCH | `/users/me` | token | Profile (`full_name, phone`) |
| POST | `/users/me/deactivate` | token | `confirm_email`; owners with upcoming bookings are refused |
| GET | `/sports` | – | The six sports, with the ids the web app uses (`sport_futsal` ...) |
| GET | `/stats/public` | – | Real platform numbers for the landing page: approved facilities, players, games played, open matches (cached 10 minutes) |
| GET / POST | `/grounds` | owner (admin: read all) | Facilities with sports, court count, starting price, today's bookings |
| GET / PUT / DELETE | `/grounds/:id` | owner | Delete is refused once the facility has booking history |
| PATCH | `/grounds/:id/status` | owner | `active`, `temporarily_closed`, `inactive` |
| GET / POST | `/courts` | owner (admin: read all) | A court's sport is added to its facility automatically |
| PUT / DELETE | `/courts/:id` | owner | Facility and sport can't change once the court has slots |
| PATCH | `/courts/:id/status` | owner | `active`, `maintenance`, `inactive` |
| GET | `/slots?date=YYYY-MM-DD` | owner (admin: read all) | That day's slots across the owner's courts |
| POST | `/slots` | owner | `court_id, date, start_time, end_time, price` |
| PUT / DELETE | `/slots/:id` | owner | Booked slots are locked; slots with booking history can only be blocked |
| PATCH | `/slots/:id/status` | owner | `available` or `blocked` |
| GET | `/facilities` | – | Player discovery: `search, sport_id, region, max_price, min_rating, has_open_slots, lat, lng, max_distance_km, sort, page, page_size` |
| GET | `/facilities/map` | – | Map of every facility matching the same filters as `/facilities` (no paging, up to 500 pins): `{ pins: [{ id, name, area, region, lat, lng, sports, startingPricePerHour, rating, reviewsCount, distanceKm?, nextSlot? }], withoutLocation }` |
| GET | `/facilities/:id` | optional | Facility page: courts, reviews, hours (from the coming week's slots), and whether the signed-in player may review |
| GET | `/facilities/:id/availability?date=` | – | Bookable slots per court for one day |
| GET | `/admin/facilities` | admin | `search, approval, page, pageSize`; pending applications first, with `pendingCount` |
| PATCH | `/admin/facilities/:id/review` | admin | `decision: approved / rejected, reason` (10+ characters to reject); notifies the owner |
| PATCH | `/admin/facilities/:id/status` | admin | Close or reopen an approved facility; notifies the owner |
| POST | `/slots/bulk` | owner | Back-to-back slots over up to 62 days (max 500); overlapping windows are skipped and counted |
| POST | `/bookings` | player, captain | `slot_id, payment_method (wallet / bank_transfer / cash), idempotency_key`. Returns `{ booking, outcome }`: `confirmed`, `awaiting_owner` or `awaiting_payment`. 409 slot taken, 402 wallet short, 422 rule broken |
| GET | `/bookings/mine` | token | The player's own bookings |
| GET | `/bookings` | owner (admin: all) | `search, status, payment_status, ground_id, court_id, sport_id, from, to, sort, page, page_size`, with tab `counts` |
| GET | `/bookings/by-slot?slot_id=` | owner | The booking on a slot |
| GET | `/bookings/:id` | player, owner, admin | One booking with payment and timeline |
| PATCH | `/bookings/:id/confirm` | owner | Pending → confirmed, until the slot starts |
| PATCH | `/bookings/:id/cancel` | player, owner | `reason?`. Owner: rejects a request or cancels a booking. Player: inside the free-cancellation window only. Paid by wallet → refunded to the wallet |
| POST | `/bookings/:id/mark-paid` | owner, staff | `reference?`. Records a cash payment as received (bank transfers go through the review below) |
| GET | `/bookings/:id/payment` | the player, the venue, admin | A bank transfer: payee details shown at booking, advance due, hold end, submission, review, balance, history, `canSubmit`, `canReview` |
| GET | `/bookings/:id/payment/qr`, `/payment/receipt` | the player, the venue, admin | The venue's QR code; the uploaded receipt (`no-store`, checked image types only) |
| POST | `/bookings/:id/payment/submission` | the booking's player | `amount` (advance to total), `reference` (4–100, not used for another booking at this owner), `receiptImage?` (data URL, PNG/JPEG/WebP ≤ 1 MB). Payment → Submitted; the venue is told. Never confirms anything |
| POST | `/bookings/:id/payment/review` | owner, staff | `decision: approve` (booking Confirmed, payment Paid) or `reject` with `note` (5+ chars; the player gets a new 60-minute hold to resubmit). One decision wins under concurrency |
| POST | `/bookings/:id/payment/balance` | owner, staff | The rest of a part-paid booking, collected at the venue |
| GET / PUT / DELETE | `/owners/me/payment-account` | owner | `accountTitle, bankName, accountNumber (digits or IBAN), instructions?, advancePercent (10–100), qrImage? (data URL ≤ 512 KB; null removes)`. Without it, bank transfer isn't offered for the owner's venues |
| GET | `/owners/me/payment-account/qr` | owner | Their QR image |
| GET | `/payments` | owner (admin: all) | `search, status, method, from, to, sort, page, page_size`, with `counts` |
| GET | `/payments/summary` | owner | Revenue today / this week / this month (by session date), pending, refunded |
| GET | `/payments/revenue?range=past7\|next7` | owner | Paid revenue per day |
| GET | `/payments/:id` | owner | One payment |
| POST | `/payments/:id/refund` | owner | Paid payments of cancelled or completed bookings. Completed wallet bookings take the earning back from the owner's wallet first |
| GET / PUT | `/owners/me/booking-settings` | owner | `autoConfirm, requireAdvancePayment, freeCancellationHours (0–168), advanceBookingDays (1–365), defaultSlotMinutes (15–480)` |
| PUT | `/bookings/:id/attendance` | owner | `status: present / absent`. From the session's start until 7 days after; a no-show lowers the player's score (logged in `penalty_log`) and notifies them |
| GET | `/players/reliability?ids=1,2` | token | Score (0–100), tier, attended, no-shows, review average |
| POST | `/grounds/:id/reviews` | player, captain | `rating 1–5, comment ≤ 300`. Only after a completed booking there, once per facility. Returns the newest reviews |
| GET | `/admin/reviews` | admin | `search, kind (facility / player), maxRating, page, pageSize` |
| DELETE | `/admin/ground-reviews/:id`, `/admin/player-reviews/:id` | admin | Ratings and reliability are recalculated |
| GET | `/notifications` | token | Newest 100, minus categories switched off in the app; each with `category` and where it leads |
| PATCH | `/notifications/:id/read`, `/notifications/read-all` | token | |
| PUT | `/notifications/devices` | token (app) | `token`: send push notifications to this phone, as long as it stays signed in |
| DELETE | `/notifications/devices/current` | token (app) | Stop them |
| GET | `/notifications/stream` | token | Server-Sent Events: `notification` whenever the user's list changes |
| GET / PUT | `/users/me/notification-preferences` | token | Per category `{ email, inApp }`; system messages always show in the app |
| GET | `/matches` | token | `scope (find / mine), search, sportId, skillLevel, region, onlyWithSpots, page, pageSize` |
| GET | `/matches/:id`, `/matches/requests/mine`, `/matches/eligible-bookings`, `/matches/by-booking?booking_ids=` | token | |
| POST | `/matches` | player, captain | `bookingId, title, skillLevel, maxPlayers (2 to the court's capacity), description`. From the player's own upcoming booking; one live match per booking |
| POST | `/matches/:id/requests` | player, captain | Ask to join. Refused if full, already asked, declined before, or already playing elsewhere at that time |
| PATCH / DELETE | `/matches/requests/:id` | organizer / requester | `status: accepted / rejected` (never past the size) / withdraw |
| DELETE | `/matches/:id/players/me` | player | Leave (the organizer cancels instead) |
| PATCH | `/matches/:id/cancel` | organizer | Cancels the match, keeps the court booking |
| PUT | `/matches/:id/attendance/:playerId`, POST `/matches/:id/attendance/mark-all-present` | organizer | `attended: true / false / null`, after the match and up to 7 days; a no-show lowers the score and is logged |
| GET / POST / PATCH / DELETE | `/teams`, `/teams/:id` | token / captain | List (`scope mine / find`), detail, create (captains only, unique names), edit, disband |
| POST / PATCH / DELETE | `/teams/:id/requests`, `/teams/requests/:id` | player / captain | Ask to join, answer, withdraw |
| GET | `/teams/:id/player-search?q=` | captain | By name, or an exact email; a masked email tells apart people with the same name |
| POST / PATCH / DELETE | `/teams/:id/invitations`, `/teams/invitations/:id` | captain / invitee | Invite, accept or decline, cancel |
| DELETE | `/teams/:id/members/:playerId`, `/teams/:id/members/me` | captain / member | Remove, leave. 20 members at most |
| GET / POST | `/tournaments`, `/tournaments/:id` | token / owner | `format: knockout (4, 8, 16) / league (4, 6, 8, 10)`, at the owner's own approved venue with a court for the sport |
| POST / DELETE | `/tournaments/:id/teams`, `/tournaments/:id/teams/:teamId` | captain | Register (sport must match; nobody in two teams of one tournament) / withdraw, until the fixtures are drawn |
| POST | `/tournaments/:id/bracket` | host | Draws the knockout bracket (seeded, with byes) or the league fixtures (round robin) |
| PUT | `/tournaments/:id/fixtures/:gameId` | host | `score_a, score_b` (0–99). Knockout needs a winner; league allows draws; results are final; the champion is set automatically |
| PATCH | `/tournaments/:id/cancel` | host | Before it finishes; captains are told |
| GET | `/players/:id`, `/players/:id/matches`, `/players/:id/teams` | token | Profile: sports, stats, reliability, teams, recent matches, reviews, whether the viewer may review |
| POST | `/players/:id/reviews` | player, captain | `rating 1–5, comment ≤ 300`, once per player, after a match played together |
| GET / PUT | `/users/me/sports` | token | `[{ sportId, level: Beginner / Intermediate / Advanced }]` |
| GET | `/wallet` | token | Balance and the last 10 transactions |
| GET | `/wallet/transactions` | token | `page, page_size` |
| POST | `/wallet/topup` | player, captain, owner | `amount (100–50,000), idempotency_key`. Simulated |
| POST | `/wallet/payout` | owner | `amount, idempotency_key`. Simulated withdrawal |
| POST | `/wallet/card-checkout`, `/wallet/card-checkout/confirm`, `/payments/stripe/webhook` | — | Retired: 410 with where to pay instead. Matchify takes no card payments |
| GET | `/owner/dashboard` | owner, staff | Today's figures, 7-day revenue, booking trend (7 days / 4 weeks / 3 months), today's sessions, recent activity. Staff get it without money |
| GET | `/analytics?from&to[&ground_id&court_id&sport_id]` | owner, admin | Up to 366 days. KPIs, status mix, daily trend, peak hours and days, courts, sports, new / returning players, top players. Admins see every facility plus `userActivity` (sign-ups, sign-ins) |
| GET | `/reports/:type?from&to[&ground_id…]&format=json\|csv\|pdf` | owner, admin | `bookings`, `revenue`, `tournaments`, `analytics`, and `users` (admins). CSV opens in Excel (UTF-8, formula-safe); PDF is A4 landscape. JSON (the on-screen preview) shows 200 rows per table |
| GET | `/admin/overview` | admin | Users, new this week, facilities, pending approvals, bookings and payments this month, open matches and tournaments, newest users, oldest pending applications |
| GET | `/admin/users` | admin | `search, role, status (active / suspended / deactivated), page, pageSize`; each with last activity, bookings, matches, reliability |
| PATCH | `/admin/users/:id/suspension` | admin | `suspended, reason (≥ 5 characters to suspend)`. Signs them out everywhere; sign-in then shows the reason; an owner's facilities leave Discover. Admins and yourself can't be suspended. Reinstating notifies them |
| GET / POST | `/pricing/rules` | owner | `facilityId, courtId?, name, days (1 = Mon … 7 = Sun), startTime, endTime ("24:00" = closing), adjustType (percent / fixed), adjustValue (−90…300 % or PKR per hour), validFrom?, validTo?, active?`. Up to 30 per facility |
| PUT / PATCH / DELETE | `/pricing/rules/:id`, `/pricing/rules/:id/status` | owner | Edit, switch on / off, remove |
| POST | `/pricing/apply` | owner | `facilityId`. Re-prices open upcoming slots from the current rules; booked and blocked slots never change |
| GET | `/pricing/preview?court_id&date&start_time&end_time&price` | owner | What a new slot would cost, and which rule |
| GET / POST | `/staff` | owner | List; add `fullName, email, phone, facilityIds`. A new person gets a staff account and an emailed link (7 days) to choose a password |
| PUT / DELETE | `/staff/:id` | owner | Change their facilities / remove them (signed out at once when they work nowhere else) |
| POST | `/staff/:id/resend-invite` | owner | A fresh link for someone who hasn't signed in yet |
| GET | `/ai/recommendations?lat&lng` | any | Up to 5 bookable facilities with reasons ("Players like you book here", "Has your sport", "Close to you") |
| GET | `/ai/slot-suggestions?lat&lng` | any | Up to 3 open slots that fit the player's routine (days, hours, places, sports, usual price), with reasons; `hasRoutine` |
| GET | `/ai/alternatives?slot_id` | any | When a slot is taken: same place at another time, another court, or a nearby facility |
| GET | `/ai/injury-risk[?slot_id]` | any | The player's own 7-day load: `score` 0–100, `level` (Low ≤ 30, Moderate ≤ 60, High ≤ 80, Critical), `signals`, `week`, `advice`. With `slot_id`: as it would be after booking it. Never shown to others, never blocks a booking |
| POST | `/ai/events` | any | `kind, action (opened / booked)`: was a suggestion used |
| GET | `/ai/no-show?booking_ids` | owner, staff, admin | Up to 200 of their bookings: `probability, level, reasons, source (model / estimate)` |
| GET | `/ai/demand?ground_id&days` | owner, staff, admin | Per facility: expected bookings per day, day × hour heat map, usual day, busy-tomorrow flag; `source` model or history |
| GET | `/ai/status` | admin | AI service reachable, each model's live version, data and scores, retraining state, smart notifications sent, suggestion use, assistant statistics, an anonymous behaviour summary |
| POST | `/ai/retrain` | admin | `models?`. Starts retraining in the AI service (409 while one is running) |
| GET | `/matches/:id/suggested-players` | organizer | Best-matched free players: score and its parts (location 0.25, skill 0.30, availability 0.25, reliability 0.20), reasons |
| POST | `/matches/:id/invitations` | organizer | `userId` (one of the suggested players). At most 2 waiting invitations per open spot |
| GET | `/matches/invitations/mine` | player | Invitations waiting for me, with the match |
| PATCH / DELETE | `/matches/invitations/:id` | invitee / organizer | `status: accepted / declined` (accepting joins the match if there's a spot) / withdraw |
| GET | `/rivals` | any | My teams' rivals (tier, head-to-head, last played, a suggested rematch time and place for captains) and challenges |
| GET | `/rivals/leaderboard?facility_id` | any | The 10 most active rivalries |
| PUT | `/rivals/opt-in` | any | `optIn`. Off: your teams don't appear as rivals and can't be challenged |
| POST | `/rivals/challenges` | captain | `teamId, rivalTeamId, slotIds (1–3 open slots), message?`. Only teams you've played |
| PATCH | `/rivals/challenges/:id` | captains | `action`: `accept {slotId}`, `decline`, `counter {slotIds}`, `cancel`, `result {myScore, rivalScore}` (after the game, court booked by a captain), `confirm` / `dispute` (the other captain) |
| GET | `/assistant/conversation` | any | The latest conversation (last 7 days) to reopen the chat |
| POST | `/assistant/messages` | any | `message (≤ 500), conversationId?` → the question and the answer (`text`, `actions`: links, quick replies, or a support hand-over), `intent`, `route` (script / llm / clarify / fallback), `language` (en / ur / ur-roman), `classification` (intent, confidence, source, entities, whether it needs sign-in or live data). 30 messages per 5 minutes |
| POST | `/assistant/guest/messages` | none | Visitors: `message, history? (≤ 6 turns), language?, topic?` → the same answer shape plus `language` and `topic` to send back next time. General questions only (account questions ask them to sign in); nothing is stored; 20 messages per 10 minutes per IP |
| DELETE | `/assistant/conversation` | any | Clears the user's conversation: it isn't shown or used for answers again (kept only for support tickets' transcripts) |
| PATCH | `/assistant/messages/:id/feedback` | owner of the chat | `helpful` |
| POST | `/assistant/handoff` | owner of the chat | `conversationId, category (booking / payment / account / owner / player / technical / safety / other), details?, escalate?` → a support ticket with the transcript, once stored: `id, category, priority (low / medium / high / critical), escalated`. Priority comes from the words (a hacked account or a serious safety incident is critical; critical and safety tickets go straight to a person). One open ticket per conversation (409 otherwise). Admins are notified |
| POST | `/assistant/escalate` | owner of the chat | "Talk to a person": escalates the conversation's open ticket (200) or opens one waiting for a person (201) |
| GET | `/support/tickets[?status]`, `/support/tickets/:id` | own, admin | Tickets (admins: all; critical, then high…, escalated first) and the chat transcript |
| POST | `/support/tickets` | any | From the Support page: `category?, subject (≥ 5), description (≥ 10), bookingId?` (attached only if it's the user's own). The same problem isn't filed twice in a day |
| PATCH | `/support/tickets/:id` | admin | `status (open / in_progress / resolved), note, priority?` (a reply is required to resolve). The user is notified |
| GET / PATCH | `/admin/assistant/questions[/:id]` | admin | Questions the assistant wasn't sure about; label one with a topic (or `ignore`) and it becomes training data |

Players only see facilities that an admin has approved, that are open, and that have at least one active court, and only slots that are free and haven't started. Editing a rejected facility sends it back for review.

Owners only ever see and change their own venues; someone else's facility, court or slot answers "not found". Slots can't overlap on a court, can't be in the past, and can only be created on an active court in an open facility. The database enforces the overlap rule itself, so it holds even if two requests arrive at once.

## How bookings and money work

- **Booking:** one database transaction checks the slot (approved and open facility, active court, not started, within the owner's advance-booking limit), refuses a player who already has a booking at that time, books the slot (`create_booking` locks it, so two players can never both win), takes payment and notifies both sides. The same `idempotency_key` always returns the first result, so a double-click or a retry never books or charges twice.
- **Outcome:** a bank transfer waits for the owner to mark it received; otherwise the owner's *auto-confirm* rule decides between confirmed and awaiting the owner.
- **Wallet:** every change is one row in `wallet_transactions` written by `wallet_post`, which keeps `users.wallet_balance` in step and refuses to go below zero. Top-ups and payouts are simulated; no payment provider is connected. Card payments are refused until one is.
- **Cancelling:** the player can cancel inside the facility's free-cancellation window; the owner can always decline or cancel. Wallet payments go straight back to the wallet; cash and transfer payments are marked refunded (the facility returns the money); unpaid ones are voided.
- **Settlement:** every minute, and before booking and payment lists, `settle_due_bookings()` marks finished confirmed sessions *Completed* and credits the owner's wallet for wallet payments, and expires requests that were never confirmed before the session started.

## Reliability, no-shows and notifications

- **Reliability score:** `round(100 × (attended + 4) / (attended + 2 × no-shows + 5) + (average player rating − 3) × 4)`, between 0 and 100. A new player starts at 80; a no-show counts double. Attendance from bookings (Phase 3) and matches (Phase 4) both count. The database computes it (`reliability_breakdown`), and keeps `users.reliability_score` up to date for the AI service.
- **Penalty:** players below 40 can't pay at the venue; they must pay from the wallet or by bank transfer. Owners see a warning on their bookings.
- **Live notifications:** every new notification fires `pg_notify`; the API holds one `LISTEN` connection and tells the user's open tabs over Server-Sent Events, and the web app then reloads the list. If the stream drops, the app reconnects and catches up. On Supabase this needs the **session** connection (port 5432, as in the setup above), not the transaction pooler (6543).

## Peak pricing, staff and reports

- **Peak pricing:** a rule covers some weekdays and hours (optionally between two dates) at a whole facility or one court, and either changes the normal price by a percentage or sets a price per hour. A new slot (single or bulk) that starts inside a rule's hours gets the rule's price; the normal price and the rule are kept on the slot (`base_price`, `pricing_rule_id`). A court's own rule beats a facility-wide one, then the newest wins. Send `apply_pricing: false` to keep a typed price; editing a slot's price by hand makes it final. Changed rules reach existing slots only through `POST /pricing/apply`, and booked slots never change.
- **Staff:** the `Facility Staff` role. Staff see their facilities' courts, schedule and bookings, can block and unblock slots, confirm, cancel, mark cash or transfers received and record attendance, and are told about new bookings and cancellations. They can't see payments, revenue, the wallet, analytics, pricing or settings, or create, edit or delete slots. Access is checked on every request (`manages_ground`), so removing someone works immediately. A staff login is its own account; an email that already belongs to a player or owner can't be reused.
- **Reports:** the same definitions as Analytics. Revenue is paid payments by session date; "still to collect" is unpaid cash and transfers on live bookings.

## AI features

The AI service (`matchify-ai`) learns from Matchify's own bookings, attendance and chat questions, blended with synthetic data only while real data is thin, and only puts a retrained model live when it does at least as well on the newest real data. The backend is the only client: every call has a 2.5-second limit, and after three failures in a row it stops calling for 30 seconds (a circuit breaker). Every feature has a rule-based answer for that time, so a slow or stopped AI service never slows a page.

| Feature | With the AI service | Without it |
|---|---|---|
| No-show risk | Model probability and reasons | Estimate from reliability, prepayment and lead time |
| Demand forecast | Model, per slot | Each day and hour's booking rate over the last 8 weeks |
| Recommendations | Collaborative + content-based | Content-based (sport, distance, rating) |
| Chat assistant | Intent classifier combined with the backend's rules | The backend's rules alone (with a real confidence, not a fixed one) |
| Slot suggestions, alternatives, injury risk, player matching, rivals | Rule-based in the backend (explainable, from the player's own history) | Same |

### The chat assistant

Code in `src/assistant/` (one file per job) and `src/ai/llm/` (the language-model providers).

1. **Language** (`language.ts`): English, Urdu script or Roman Urdu, detected per message; a conversation keeps its language until the user clearly switches.
2. **Intent** (`intents.ts`, `service.ts`): 31 topics in 7 groups (platform, booking, account and payments, sports, AI features, owners, support). The AI service's classifier and the backend's weighted rules are combined; each result has a confidence, entities (sport, day, time, booking number, amount) and whether it needs sign-in or live data. Short follow-ups ("and for cricket?") keep the previous topic.
3. **Answer**: at confidence ≥ 0.65 a scripted answer (`handlers.ts`), built from the user's own data (`context.ts`: their bookings and why one was cancelled, payments, wallet, invitations, open tickets; owners: today's bookings and this month's figures for their own facilities). Nothing about another user is ever read. Below 0.65, or for open questions, the language model answers with only the relevant knowledge-base sections (`knowledge.ts`), checked sports facts (`sports.ts`) and the user's own facts, each fenced off as data (`prompt.ts`). A reply that claims an action the assistant can't take ("I've cancelled your booking"), or repeats its instructions, is replaced with a safe answer. Without a model, it offers "did you mean" choices.
4. **Complaints** (`complaints.ts`, `tickets.ts`): 8 categories and 4 priorities from the words. Critical: a hacked or taken-over account, or a serious safety incident (assault, a weapon, a serious injury, fire). High: other safety concerns (threats, harassment, injury), money taken without the booking, fraud, repeated failures. The assistant asks for details first, then confirms the ticket only after it's stored. Critical and safety tickets, and "talk to a person", are escalated: they go to the top of the admins' queue. Admins are notified of every new ticket. There is no live chat; a person replies to the ticket in the user's notifications.
5. **Providers** (`src/ai/llm/`): Groq (OpenAI-compatible API) and Gemini behind one interface. A failed provider (bad key, rate limit, down, too slow) rests for a while and the backup, if set, answers. Keys are sent only in request headers and never logged.

Tests: `tests/assistant.test.ts` (a fake Groq/Gemini server, so no real calls or credits) and `tests/ai.test.ts`.

**Smart notifications** (`AI_JOBS=on`, every 5 minutes; each sent once, the optional ones only when "Smart suggestions" is on in notification settings):

- **Booking reminder** 2 hours before when the no-show risk is 0.50 or more; the owner and staff are told once at 0.60 or more (also straight after booking).
- **A match near you needs players**: when a match with open spots is created, to its best-matched players (score ≥ 0.7, at most 5, at most 2 a day each).
- **Your usual slot is filling fast**: a player's usual day and hour at their places is over 70% booked today or tomorrow (hourly, 9 AM–8 PM).
- **Your usual time is open**: Monday 9 AM, for players with a routine and nothing booked this week.
- **Busy day ahead**: 6 PM, owners whose facility is forecast well above a usual day tomorrow.
- **Consider a rest day**: after a booking that takes a player's weekly load to High or Critical (once a week).
- **Rematch challenges**, accepted, declined and results, as they happen.

## How sign-in works

- **Access token:** a 15-minute JWT, sent as `Authorization: Bearer`. On every request the server also checks that the session is still active and the account is not suspended, and reads the role from the database. Signing out, suspending an account or changing a role therefore takes effect immediately.
- **Refresh token:** a random value in an `httpOnly` cookie, so JavaScript cannot read it. It lasts 30 days with "remember me" and 12 hours without. It is stored only as a SHA-256 hash and replaced on every use, so an old token is refused.
- **The Android app** sends `X-Matchify-Client: mobile` and gets the refresh token in the JSON answer instead of a cookie. If the answer to a refresh is lost on the way, the phone can repeat it for 10 minutes and gets the same token; a used token seen later than that ends the session.
- **Passwords:** hashed with bcrypt (cost 12). A failed login gives the same message whether or not the email exists.
- **Reset links:** expire after 30 minutes and work once.
- **Roles:** a user can hold several roles in `user_roles`. The web app gets the most privileged one: admin, then ground owner, then facility staff, then team captain, then player. Registering as a captain also grants the player role. Staff accounts are only created by owners.
- **Suspension:** an admin suspension sets `is_active = false` with `suspended_at` and a reason; a self-closed account has no `suspended_at`.
- **Rate limit:** sign-in, registration and reset endpoints allow 20 attempts per 15 minutes per IP, and each account pauses after 10 wrong passwords in 15 minutes (whatever the IP).

## Known limits

- **Payments** are simulated: wallet top-ups and owner payouts move no real money, and card payments need a provider (for example a local gateway) before they can be offered.
- **Emails** (password reset, staff invitations) go through any SMTP provider with `MAIL_MODE=smtp`. In development they are printed to the console (`MAIL_MODE=log`); in production the server warns if it is still on `log`.
- **Email verification** columns exist in the database but are not used yet.
- **AI on thin data:** until there are a few hundred finished sessions with attendance, the no-show and demand models lean on synthetic data. The admin AI page shows each model's real-data share and test scores.
- **Smart notifications** run inside the API process: run one instance (or `AI_JOBS=off` on the others).
- **Timestamps:** the schema mixes `timestamp` and `timestamptz` columns. The API reads `timestamp` columns as UTC, which is Supabase's default, and treats slot dates and times as Pakistan local time (`app_now()`).
