# Backend requirements raised by the web frontend

The frontend never changes the database. Anything below that needs storage or an endpoint which does not
exist yet is **not implemented in the frontend beyond a typed mock service**. Each item names the file where
the mock lives, so swapping in the real API only touches that service.

## Settings (`src/services/settingsService.ts`)

| Feature | Needs | Notes |
|---|---|---|
| Profile (name, phone) | `GET/PATCH /users/me` | Uses existing `users` fields. Email is read-only in the UI. |
| Change password | `POST /auth/change-password` | Verify current password; enforce strength server-side (8+ chars, mixed case, number or symbol). |
| Sign-in sessions | `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others` | Needs a session store (device, location, last active). Not in the current schema. |
| Notification preferences | `GET/PUT /users/me/notification-preferences` | **New storage needed.** Per category x channel (email, in-app) + a promotions flag. System in-app must stay on. |
| Owner booking rules | `GET/PUT /owners/me/booking-settings` | **New storage needed.** auto-confirm, require advance payment, free-cancellation window (hours), advance-booking limit (days), default slot length. Must be *enforced by the backend* at booking time; the UI only edits them. |
| Deactivate account | `POST /users/me/deactivate` `{confirm_email}` | Owners must be refused while they have upcoming pending/confirmed bookings (the UI shows the server's message). |

## Bookings / Payments / Analytics

- Booking, payment and slot transition rules in `bookingService`, `paymentService`, `slotService` are mirrored in
  the mock for realism. The backend (and the database functions `confirm_booking`, `cancel_booking`,
  `process_payment`, `refund_payment`, `sync_slot_status`) are the source of truth.
- `analyticsService` documents the metric definitions to agree on (see the comment at the top of the file):
  revenue = paid payments by session date; utilization = booked / (booked + open) hours; cancelled bookings
  excluded from demand charts but included in totals and the cancellation rate.
- List endpoints (`/bookings`, `/payments`) are expected to filter, sort and paginate on the server and return
  per-status `counts` computed with every filter *except* status applied.

## Player discovery (`src/services/discoveryService.ts`)

| Feature | Needs | Notes |
|---|---|---|
| Facility search | `GET /facilities` with `search, sport_id, region, max_price, min_rating, has_open_slots, max_distance_km, sort, lat, lng, page, page_size` | Server-side filtering, sorting and pagination. Distance sort/filter uses the existing `grounds.latitude/longitude` (consider a spatial index). Only `active` grounds with at least one `active` court are returned. |
| Card aggregates | per facility: sports of *active* courts, count of active courts, cheapest active court price, open slots today, next open slot | Derived from courts + slots, not stored. |
| Facility detail | `GET /facilities/:id` (404 if missing/inactive) | Joins courts, ground_sports and recent `ground_reviews` with the reviewer's display name. |
| Availability | `GET /facilities/:id/availability?date=` | Slots with status `available` that have not started, grouped by court. This must be the same source the booking function checks, so players never see a slot they can't book. |
| **Amenities** | **New storage needed** | Not in the current schema (proposal 6.2 lists lighting, parking, equipment). Mocked in `data/facilityExtras.ts`. |
| **Opening hours** | **New storage needed** | Not in the current schema. Mocked as a single string. |
| Cover images | `grounds.cover_image_url` exists | Unused so far; the UI shows a generated placeholder. Needs image storage and upload for owners. |
| Player location | none | Kept in the browser only (`localStorage`). Never sent to the server except as `lat/lng` query params on a search. |

## Player booking flow (`src/services/bookingService.ts`, `createBooking` / `cancelByPlayer`)

| Rule | Where it must be enforced |
|---|---|
| Slot must be `available`, not started, on an active court of an active facility | `create_booking` + `check_slot_availability`, **atomically**: two players racing for one slot must produce exactly one booking and a 409 for the other. |
| Idempotency | Accept an `idempotency_key` per payment attempt; a repeat returns the original booking instead of creating another. |
| Owner rules (`autoConfirm`, `requireAdvancePayment`, `advanceBookingDays`, `freeCancellationHours`) | Read by the backend at booking/cancel time. The UI only displays them. `freeCancellationHours = 0` means no free cancellation. |
| Payment | Charged through the payment provider **before** a booking is created. A declined card creates nothing. The UI shows "Paid" only when the provider/backend confirms it. Card details must go to the provider (hosted fields/tokenisation); Matchify servers should never see or store a card number. |
| Outcomes | card paid -> `confirmed` if autoConfirm else `pending`; bank transfer -> `pending` + payment `pending`; cash at venue -> `confirmed` if autoConfirm else `pending`, payment `pending`. |
| Notifications | On create, confirm and cancel, create `notifications` rows for the owner and the player (`create_notification`). The frontend refreshes them on navigation; push/realtime is still to be decided. |
| **Bank transfer details** | **New storage needed:** the facility's account details / a payment reference scheme, so the player knows where to pay. The UI currently tells the player to quote the booking ID and says the facility confirms once verified. |
| Player cancellation | Only the booking's own player; status must be `pending`/`confirmed`; refund a paid payment (`refund_payment`) and free the slot (`sync_slot_status`). |

## Matches and join requests (`src/services/matchService.ts`)

Built on the existing `matches`, `match_players` and `join_requests` tables.

| Rule / need | Notes |
|---|---|
| Organizer | The player who owns the linked booking (`matches.booking_id` -> `bookings.player_id`). There is no separate organizer column. The organizer is also inserted into `match_players`. |
| Capacity | A match never holds more than `matches.max_players`; max is 2..court capacity. Accepting a request must check capacity **atomically** (two accepts racing for the last spot). |
| One request per player | At most one pending request per (match, player); the UI also blocks asking again after a decline. |
| **`join_requests.status`** | The schema has `pending \| accepted \| rejected`. The brief also lists *cancelled*. The UI treats "withdraw" as **deleting** the pending request. If you want withdrawn requests kept in history, add a `cancelled` value. |
| **Skill level, description** | **New columns needed** on `matches` (`skill_level`, `description`). Mocked. |
| Lifecycle | Not stored: `cancelled` if the booking is cancelled (or the organizer cancels the match), `completed` once the session has ended, otherwise `scheduled`. An organizer-cancelled match needs a flag (e.g. `matches.cancelled_at`). |
| Cascades | Cancelling a booking must cancel its match and notify the players (`create_notification`). |
| Notifications | New request -> organizer; accepted/declined -> requester; player left / match cancelled -> affected players. |

## Teams (`src/services/teamService.ts`)

Built on the existing `teams` (name, captain_id, created_at) and `team_members` (team_id, player_id) tables.

| Rule / need | Notes |
|---|---|
| Who may create | Only users with the **Team Captain** role. A captain is also inserted into `team_members`. |
| Name | Unique (case- and spacing-insensitive), 3-40 characters. Enforce with a unique index on `lower(name)`. |
| Member cap | 20 members. Capacity must be checked **atomically** when accepting a request or an invitation. |
| **Team sport** | **New column needed** (`teams.sport_id`). Mocked. |
| **Team record (played/won/lost/drawn)** | **Needs match results**, which are not stored yet (the tournaments batch will define them). Mocked. |
| **Join requests to a team** | **New storage needed.** `join_requests` only has `match_id`. Either add `team_id` (nullable, with a check that exactly one of match/team is set) or a separate table. Statuses used: pending, rejected (accepted = consumed). |
| **Captain invitations** | **New storage needed** (`team_invitations`: team_id, player_id, invited_by, created_at). |
| Uniqueness | One live request or invitation per (team, player); a declined request blocks asking again. |
| Captain changes | Not built: transferring captaincy also has to update the user's `team_captain` role; decide how. Captains currently disband instead of leaving. |
| Notifications | New request -> captain; accepted/declined -> requester; invitation -> invitee; accepted/declined -> captain; removed/left/disbanded -> affected players. |

## Player profiles, attendance and reliability (`profileService.ts`, `matchService.setAttendance`)

| Rule / need | Notes |
|---|---|
| Attendance | Uses the existing `attendance` table (match_id, player_id, attended). **No row = not marked yet.** Only the match organizer (the booking's player) may write it, and only after the match has been played. Booking status and attendance are separate. |
| **Reliability score** | **Not stored in the schema.** The frontend computes a placeholder (see `utils/reliability.ts`): `round(100 x (attended + 4) / (attended + 2 x noShows + 5)) + review adjustment (-8..+8)`, clamped to 0-100, so a new player starts at 80. The real definition belongs to the backend / AI team; either store a column updated by triggers on attendance and reviews, or compute it in a view. Expose it for any player id: `GET /players/reliability?ids=`. |
| Owner warning | Bookings from players below **40** are flagged to the facility owner (proposal threshold). Needs the score on `GET /bookings` or the batch endpoint above. |
| **Player reviews** | Existing `player_reviews` has no `match_id`, so the UI allows **one review per reviewer per player**, only between people who have played a match together, never self-review. If you want one review per match, add `match_id` and a unique key on (reviewer, player, match). |
| **Skill level per sport** | **New storage needed** (e.g. `player_sports(player_id, sport_id, level)`). Mocked. |
| Public profile | Name, member-since, skills, teams, recent played matches with attendance, reliability and reviews. Email and phone are never shown. |

## Tournaments (`src/services/tournamentService.ts`, `src/utils/bracket.ts`)

Built on the existing `tournaments` table (ground_id, name, sport_id, start_date, end_date, created_at). **Everything else below is new storage.**

| Need | Notes |
|---|---|
| **Capacity** | `max_teams` (4, 8 or 16). |
| **Registrations** | `tournament_teams(tournament_id, team_id, registered_at)`, unique on (tournament, team). Seeding = registration order. A team's sport must match the tournament's sport; only the team's captain may register or withdraw, and only before the bracket exists. Capacity must be checked **atomically**. |
| **Bracket and results** | `tournament_matches(tournament_id, round, slot, team_a_id, team_b_id, score_a, score_b, winner_id, is_bye)`. Single elimination. The bracket logic (seeding with byes, advancing winners) is pure code in `utils/bracket.ts` and can be ported to the backend or run there. A knockout game must have a winner; a result cannot be changed once saved. |
| **Status** | Derived: `completed` once the final has a winner, `in_progress` once the bracket is drawn, otherwise `registration` (open until the start date or until the owner draws the bracket). |
| Who may do what | Only the owner of the hosting ground creates a tournament, draws the bracket (4+ teams) and enters results. |
| **Team records** | Results are the source for a team's played/won/lost (currently mocked on the team). |
| Notifications | Team registered / withdrew -> owner; bracket published, each result, and the champion -> the captains involved (`tournament` category). |

## Admin (`src/services/adminService.ts`, `src/data/moderation.ts`)

All `/admin/*` endpoints must be restricted to the admin role **on the server**; the frontend only hides them.

| Need | Notes |
|---|---|
| Overview | `GET /admin/overview`: user count, facility count, this month's non-cancelled bookings and paid payments, open matches, tournaments in registration/progress, newest users, the oldest applications awaiting approval. |
| **Account suspension** | **New storage needed** (`users.suspended_at`, `suspension_reason`, `suspended_by`). Sign-in, token refresh and every API call must reject a suspended user. Admin accounts can't be suspended, and nobody can suspend themselves. A reason (5+ characters) is required. |
| **Facility approval** | **New storage needed** (`grounds.approval_status` pending/approved/rejected, `approval_reason`, `decided_at`, `decided_by`). A new facility starts as `pending` and must be **invisible and unbookable** to players (search, detail, availability, `create_booking`, tournament creation) until approved. Rejecting requires a reason shown to the owner; a rejection is final. |
| Admin close/reopen | Setting an approved ground to `inactive` / `active`, with a notification to the owner. |
| Review moderation | `DELETE /admin/ground-reviews/:id` and `/admin/player-reviews/:id`. The facility's average rating and review count (and a player's reliability) must be recalculated from the remaining reviews. |
| Users list | Name, email, role, joined date, status, and (players) reliability. Search, role and status filters, pagination. |
