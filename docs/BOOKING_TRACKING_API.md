# Booking tracking and check-in codes: API contract

For any client (web, Android). The backend is the single source of truth: a client shows `lifecycle` and `checkIn`
exactly as sent and never works the stage out itself. Code: `matchify-backend/src/bookings/lifecycle.ts` (stages),
`checkIn.ts` (verification), `view.ts` (response), migration `db/migrations/021_booking_check_in.sql`.

## Where the fields appear

Every booking object returned by these endpoints carries `lifecycle` and `checkIn`:

| Endpoint | Who | `checkIn.code` included |
|---|---|---|
| `POST /api/bookings` (`{ booking, outcome }`) | player | yes, once confirmed (auto-confirm) |
| `GET /api/bookings/mine` | player | yes, once confirmed |
| `GET /api/bookings/:id` | the booking's player | yes, once confirmed |
| `GET /api/bookings/:id`, `GET /api/bookings`, `GET /api/bookings/by-slot` | owner, staff, admin | **never** |
| `PATCH /api/bookings/:id/confirm`, `/cancel`, `PUT /attendance`, `POST /mark-paid`, `POST /check-in` | as above | player only (cancel by the player) |

`status` (`pending | confirmed | completed | cancelled`) and `payment` are unchanged and stay separate from the
tracker. A check-in never changes the payment.

## `lifecycle`

```json
{
  "stage": "awaiting_check_in",
  "label": "Awaiting check-in",
  "detail": "Show your check-in code at the venue. Check-in opens at 6:00 PM.",
  "final": false,
  "waitingOn": null,
  "steps": [
    { "key": "placed", "label": "Booking placed", "state": "done", "at": "2026-12-14T10:00:00.000Z" },
    { "key": "confirmed", "label": "Booking confirmed", "state": "done", "at": "2026-12-14T10:05:00.000Z" },
    { "key": "awaiting_check_in", "label": "Awaiting check-in", "state": "current", "at": "2026-12-14T10:05:00.000Z" },
    { "key": "checked_in", "label": "Checked in", "state": "upcoming", "at": null },
    { "key": "completed", "label": "Booking completed", "state": "upcoming", "at": null }
  ],
  "exception": null
}
```

- `stage`: `placed | confirmed | awaiting_check_in | checked_in | completed | rejected | cancelled | expired | no_show`
  (`no_show` is shown as "Missed"). `confirmed` is passed straight through: a confirmed booking's stage is
  `awaiting_check_in`.
- `steps[].state`: `done | current | upcoming | skipped`. `at` is an ISO instant (UTC), or null.
- `detail`: one sentence, worded for whoever asked (the player is told what to do; the venue what it waits for).
- `waitingOn` (only while `placed`): `payment` (bank transfer not yet sent) or `venue`.
- `final`: true once nothing can change.
- `exception` (how a booking left the pipeline; draw it after the last `done` step):
  `{ key: rejected | cancelled | expired | no_show, label, at, by: player | owner | admin | system | null, reason }`.

| Stage | Comes from |
|---|---|
| placed | booking Pending |
| awaiting_check_in | booking Confirmed, not checked in |
| checked_in | the venue verified the code |
| completed | the session ended (Completed); without a code check the `checked_in` step is `skipped` |
| rejected | the venue declined a request |
| cancelled | cancelled by the player, venue or admin |
| expired | the system closed it: bank-transfer hold ran out, or never confirmed before the start |
| no_show | Completed, not checked in, attendance recorded as absent |

## `checkIn`

```json
{
  "state": "open",
  "opensAt": "2026-12-14T12:00:00.000Z",
  "closesAt": "2026-12-14T14:00:00.000Z",
  "verifiedAt": null,
  "verifiedBy": null,
  "code": "JP34-QH8X",
  "attemptsLeft": 5,
  "lockedUntil": null
}
```

- `state`: `awaiting_confirmation` (no code shown yet) · `not_open` · `open` · `verified` · `closed` (cancelled,
  rejected, expired or the session ended unverified).
- Window: opens 60 minutes before the start (`opensAt`), closes at the end of the session (`closesAt`).
- `code`: player only. 8 characters from `0-9 A-Z` without I, L, O, U, shown as `XXXX-XXXX`. Kept (marked used)
  after check-in.
- `attemptsLeft` / `lockedUntil`: venue only, while not verified.

## `POST /api/bookings/:id/check-in`

Who: the facility's owner, or staff currently assigned to it. Body: `{ "token": "JP34-QH8X" }` (case, spaces and
dashes are ignored; O is read as 0, I and L as 1). Success: `200` with the updated booking (`lifecycle.stage`
`checked_in`, `checkIn.state` `verified`, `attendance` `present`).

Errors are `{ "message": string, "errors": { "reason": string, ... } }`; show `message` as is.

| Status | `errors.reason` | When |
|---|---|---|
| 400 | (field errors) | missing or overlong `token`, extra fields |
| 401 | | not signed in |
| 403 | | a player (or admin): only the venue checks bookings in |
| 404 | | not this venue's booking (or no such booking) |
| 409 | `not_confirmed` | still pending |
| 409 | `cancelled` | cancelled, rejected or expired |
| 409 | `already_checked_in` | the code was already used |
| 409 | `expired` | the session has ended |
| 409 | `too_early` | before `opensAt` |
| 409 | `no_code` | an old booking without a code (use attendance instead) |
| 422 | `invalid_code` (+ `attemptsLeft`) | wrong code |
| 429 | `locked` | 5 wrong codes: locked for 15 minutes |

Also: a checked-in player can't cancel (`PATCH /cancel` → 409, reason `checked_in`), and the venue can't mark a
checked-in player as a no-show (`PUT /attendance` → 409; admins can).

## Notifications (in app, push and Gmail)

Titles a client may receive with `related_booking_id`: New booking received, Booking requested, Booking confirmed,
Booking request declined, Booking cancelled, Booking request expired, Booking hold expired, Checked in, Booking
completed, Payment received, Payment refunded. A client showing a booking should reload it when one of these arrives. Codes are never
sent in notifications or email: the player's "Booking confirmed" (and "Payment approved") notices end with check-in
instructions ("show the check-in code from this booking in Matchify; check-in opens 60 minutes before the start").
A notification email that fails to send is tried again on the next sweeps, up to 3 tries (migration 023).

## Payment history (`payment_events`)

Every change of a manual payment is recorded with who (`actor_id`, `actor_role`), when and how much: `created`,
`submitted`, `approved`, `rejected`, `expired`, `closed`, `cancelled`, `balance_received`, and since migration 023
`received` (cash marked received by the venue) and `refunded` (a refund recorded by the venue, or on cancelling a paid
cash or wallet booking). Booking status and payment status stay separate: recording a payment never changes `status`
or `lifecycle`.
