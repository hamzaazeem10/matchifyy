# Matchify module checklists: the definition of 100%

One checklist per module of the FYP proposal (6.1 to 6.14) plus the chatbot. Each line is one thing a tester can try,
for one role, on one platform. A module is at 100% when every line in its table is **Done** on the platforms it names
and the "Sign-off" checks at the bottom of the module have been run on the live site.

Written 12 Dec 2026, after PR 2 (late-cancellation revenue, tournament scheduling and leaderboard, Android booking and
role screens). Update a line's status in the same pull request that changes the feature.

**Status**

| Mark | Meaning |
|---|---|
| Done | Built, and covered by automated tests (backend, web or Android suite) |
| Manual | Built and working, but needs a person to check it (real keys, a real phone, real email) |
| Partial | Some of it works; what is missing is written next to it |
| Not built | Nothing yet |
| n/a | Not meant for this platform |

**Roles:** Player, Captain (team captain: a player who also runs teams), Owner (ground owner), Staff (an owner's
front-desk staff), Admin. **Platforms:** Web (website), Android (the mobile app).

---

## 6.1 Authentication and role management

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 1.1 | Anyone | Sign up as player, captain or ground owner, with a mobile number; weak passwords are refused | Done | Done |
| 1.2 | Anyone | Sign in and sign out; a wrong password gives a clear message | Done | Done |
| 1.3 | Anyone | Sign in with Google (new account picks a role; an existing account with the same Gmail/Workspace email is linked, and if it was unverified it loses its old password and sessions; other email providers are never linked by email alone) | Manual (needs `GOOGLE_CLIENT_ID`) | Manual (the same ID, plus an Android client with the app's SHA-1; see `matchify-mobile/README.md`) |
| 1.4 | Anyone | Verify the email address from the link; unverified accounts can't book or move money | Done | Done |
| 1.5 | Anyone | Forgot password: reset link by email, new password works, old sessions end | Done | Done |
| 1.6 | Anyone | Edit profile (name, phone); change password | Done | Done |
| 1.7 | Anyone | See and sign out other signed-in devices | Done | Done |
| 1.8 | Every role | Sees only its own navigation and pages; opening another role's page shows "not allowed" | Done | Done |
| 1.9 | Every role | The API refuses another role's actions (403), whatever the app shows | Done | Done |
| 1.10 | Admin | Suspend and restore an account; a suspended user is signed out at once | Done | Done |
| 1.11 | Admin | Admin accounts are created only from the command line (`npm run create-admin`), never by sign-up | Done | n/a |

Sign-off: verification and reset emails arrive through the real SMTP provider on the live site; Google sign-in with a
real Google account.

## 6.2 Facility management

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 2.1 | Owner | Add a facility (name, address, city/area, phone, email, sports, opening hours, map pin); it waits for approval | Done | Done |
| 2.2 | Owner | Edit a facility; a rejected one can be fixed and sent again | Done | Done |
| 2.3 | Owner | Add courts with sport, surface, indoor/outdoor, capacity and hourly price; deactivate a court | Done | Done |
| 2.4 | Owner | Facility details: lighting, parking, equipment and other amenities | Done (own fields; needs migration 022) | Done (needs migration 022) |
| 2.5 | Owner | Only their own facilities and courts are listed and editable | Done | Done |
| 2.6 | Admin | Approve a facility, or reject it with a reason the owner is sent | Done | Done |
| 2.7 | Admin | Hide or close a facility; it disappears from players' search | Done | Done |

Sign-off: create a facility with photos of real venues on the live site and take it through approval.

## 6.3 Ground listing and geo-location

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 3.1 | Anyone | Browse approved venues without an account (read-only) | Done | n/a (app needs sign-in) |
| 3.2 | Player | Search by name and filter by sport and area | Done | Done |
| 3.3 | Player | See venues on a map and search the visible map area (bounding box) | Done (OpenStreetMap, not Google Maps) | Done (Discover → Map, and a small map on the venue page) |
| 3.4 | Player | Search within 5 km or 10 km of their location | Done | Done |
| 3.5 | Player | "Near you" venue recommendations | Done | Done |
| 3.6 | Player | Venue page: courts, prices, reviews, directions, call | Done | Done |
| 3.7 | Anyone | Places found on public map data are shown apart and are never bookable | Done | n/a |

Sign-off: try the map on a phone browser and on a slow connection. Decide whether OpenStreetMap is acceptable in place
of Google Maps (proposal names Google Maps).

## 6.4 Slots and bookings

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 4.1 | Owner | Create one slot, or many at once (days, hours, slot length); overlapping slots are refused | Done | Done |
| 4.2 | Owner | Edit or block a free slot; a booked slot can't be changed | Done | Done (block, unblock, delete; times are changed by deleting and re-adding) |
| 4.3 | Player | See free times per court and day, within the venue's booking window | Done | Done |
| 4.4 | Player | Book a slot and pay the venue owner directly: send the money from your bank app, then send the details; the owner approves or rejects (no online payments, no wallet, 15 Dec 2026) | Done | Done |
| 4.5 | Player | Two players booking the same slot at once: exactly one gets it, the other is told | Done | Done |
| 4.6 | Player | Can't book two courts at overlapping times, or their own venue | Done | Done |
| 4.7 | Player | A double tap or a retry never books twice or charges twice | Done | Done |
| 4.8 | Owner, Staff | Confirm or decline a request; auto-confirm when the venue has it on | Done | Done |
| 4.9 | Owner | A request never confirmed before it starts is declined and refunded automatically | Done | Done (server) |
| 4.10 | Player | Booking history: upcoming and past, with status and payment | Done | Done |
| 4.11 | Owner, Staff | Day schedule of every court | Done | Done |
| 4.12 | Staff | Sees and acts on bookings of the venues they work at only | Done | Done |
| 4.13 | Player, Owner, Staff | Booking tracker, and check-in at the venue with the player's code (`docs/BOOKING_TRACKING_API.md`) | Done (needs migration 021) | Done (needs migration 021) |

## 6.5 Smart player matching

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 5.1 | Player | Open a match from their booking (players needed, skill level) | Done | Done |
| 5.2 | Player | Find open matches that need players, nearest and best fitting first | Done | Done (list) |
| 5.3 | Player | Ask to join; withdraw the request | Done | Done |
| 5.4 | Player (organizer) | Accept or decline requests; a full match takes no more | Done | Done |
| 5.5 | Player | Suggested players for a match, scored by skill, availability, distance and reliability | Done | Done |
| 5.6 | Player | Notified of matching open games and of answers to their requests | Done | Done (push) |
| 5.7 | Player (organizer) | Mark who turned up after the game | Done | Done |
| 5.8 | Supervisor decision | Whether a skill level outside the match's blocks joining; final scoring weights | Open | Open |

## 6.6 Tournaments and leagues

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 6.1 | Owner | Create a knockout (4, 8, 16 teams) or league (4 to 10 teams) at their venue, for a sport it has a court for | Done | Done |
| 6.2 | Owner | Their tournaments list holds only the tournaments they host | Done | Done |
| 6.3 | Captain | Create a team and invite players; players ask to join teams | Done | Done |
| 6.4 | Captain | Register a team of the right sport before the start; withdraw before the draw; nobody plays for two teams | Done | Done |
| 6.5 | Owner | Close registration and draw: seeded bracket with byes, or round-robin fixtures | Done | Done |
| 6.6 | Owner | Every game gets a date and time at the draw; move a game (inside the dates, never two at once); captains told | Done | Done |
| 6.7 | Owner | Enter results: a knockout game needs a winner, winners move on, results are final | Done | Done |
| 6.8 | Anyone signed in | League table (3 points a win, 1 a draw) and the champion when it ends | Done | Done |
| 6.9 | Player | Leaderboard across tournaments: titles, wins, goal difference | Done | Done |
| 6.10 | Owner | Cancel a tournament; every captain is told | Done | Done |
| 6.11 | Captain | Notified of registration, draw, game times and results | Done | Done (push) |

## 6.7 Payments and billing

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 7.1 | Player | Wallet balance and transaction history | Removed (15 Dec 2026: no wallet) | Removed |
| 7.2 | Player | Top up the wallet: demo money (when `WALLET_DEMO_MONEY=on`) | Removed | Removed |
| 7.3 | Player | Card payments (Stripe) | Retired 13 Dec 2026: Matchify takes no card payments; the old endpoints answer 410 | Retired |
| 7.4 | Player | Paying from the wallet or by card is refused with a clear message (older app versions) | Done | Done |
| 7.5 | Player | Cancelling: the owner returns the policy's share directly (wallet refunds only for bookings paid before 15 Dec 2026) | Done | Done |
| 7.6 | Owner | Earns paid bookings into their wallet when the session ends | Removed (money goes straight to the owner) | Removed |
| 7.7 | Owner, Staff | Record cash as received (bank transfers are approved under 7.14 instead) | Done | Done |
| 7.8 | Owner | Refund a finished booking's payment | Done | Done |
| 7.9 | Owner | Payments page: revenue today/week/month, pending and refunded amounts | Done | Done |
| 7.10 | Owner | Withdraw earnings (payout) | Removed (no wallet: players pay the owner directly) | Removed |
| 7.11 | Admin | Reconciliation: every wallet equals its ledger | Done | n/a |
| 7.12 | Supervisor decision | Platform commission on bookings | Open | Open |
| 7.13 | Owner | Payment details: account title, bank, account number or IBAN, instructions, share due up front, QR code | Done | Done |
| 7.14 | Player | Bank-transfer booking: slot held up to 60 minutes; send amount and bank reference (receipt optional); see a rejection's reason and resend | Done | Done |
| 7.15 | Owner, Staff | Verify a transfer: approve (confirms the booking) or reject with a reason; record the balance; full history | Done | Done |
| 7.16 | System | Holds that run out release the slot; unanswered transfers close at the session start with a "refund outside Matchify" notice; duplicate references refused | Done | n/a |

Sign-off: on the live site after migration 020 is applied, one bank-transfer booking end to end (owner details, player
submission, owner approval and rejection). Matchify never moves the money: players pay the venue's own account.

## 6.8 No-show and attendance

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 8.1 | Owner, Staff | Mark a booking as turned up or no-show from its start until 7 days after | Done | Done |
| 8.2 | Admin | Change attendance after the 7 days; the change is recorded | Done | Done |
| 8.3 | System | A session left unmarked 15 minutes after it ends is flagged as a no-show | Done | n/a |
| 8.4 | Player | Penalties: warning at the first no-show, booking paused 7/14/30 days at 3 in 30 days | Done | Done (the pause message shows when booking) |
| 8.5 | Player | Reliability score with its breakdown and tips; low scores can't pay at the venue | Done | Done |
| 8.6 | Owner | Set the venue's cancellation policy (free window and refund tiers); bookings keep the policy they were made under | Done | Done |
| 8.7 | Player | Before cancelling, see the refund the policy gives | Done | Done |
| 8.8 | Supervisor decision | Penalty values and automatic no-show flagging on the live site | Open | Open |

Sign-off: migrations 018 and 019 are applied on Supabase (Dec 2026).

## 6.9 Notifications and communication

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 9.1 | Every role | In-app notifications: list, unread count, mark read, mark all read | Done | Done |
| 9.2 | Player | Booking confirmations, declines, cancellations and refunds | Done | Done |
| 9.3 | Player | Slot reminders and "will you come?" attendance confirmations before a session | Done | Done (push) |
| 9.4 | Player | Matching alerts (open games, join answers) | Done | Done (push) |
| 9.5 | Captain | Tournament updates | Done | Done (push) |
| 9.6 | Every role | Choose email and in-app per kind of notification | Done | Done |
| 9.7 | Every role | Emails actually sent for the kinds switched on | Manual (needs SMTP) | n/a |
| 9.8 | Every role | Push notifications on the phone | n/a | Manual (needs `FIREBASE_SERVICE_ACCOUNT` on the server and a release build) |

## 6.10 Admin dashboard and analytics

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 10.1 | Admin | Overview: users, facilities, bookings and revenue this month, pending approvals | Done | Done |
| 10.2 | Admin | Peak hour and peak day analysis | Done | Done |
| 10.3 | Admin | Ground usage (utilisation per court and venue) | Done | Done |
| 10.4 | Admin | Revenue analytics, including what venues keep from late cancellations | Done | Done |
| 10.5 | Admin | User activity: sign-ups, sign-ins, active users, new users by role | Done | Done |
| 10.6 | Owner | The same analytics for their own venues only | Done | Done |
| 10.7 | Admin | User list with search, roles and status | Done | Done |

## 6.11 Pricing and ground management

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 11.1 | Owner | Set and change court hourly prices | Done | Done |
| 11.2 | Owner | Peak/off-peak rules by weekday and hours, for a court or a whole venue (percent or fixed) | Done | Done |
| 11.3 | Owner | New slots in a rule's window get its price; "apply" re-prices open future slots, never booked ones | Done | Done |
| 11.4 | Owner | Open, close or pause a court or a venue (availability) | Done | Done |
| 11.5 | Owner | Add and remove front-desk staff per venue | Done | Done |
| 11.6 | Staff | Sees only schedule and bookings of their venues; no money figures | Done | Done |

## 6.12 Ratings and reviews

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 12.1 | Player | Rate and review a venue only after a completed booking there, once | Done | Done |
| 12.2 | Player | Review another player only after playing a match with them, once | Done | Done |
| 12.3 | Anyone signed in | Venue rating and reviews on the venue page | Done | Done |
| 12.4 | Player | Reputation: player rating feeds the reliability score | Done | Done |
| 12.5 | Owner | Told about each new review of their venue | Done | Done (push) |
| 12.6 | Admin | Moderate (remove) venue and player reviews; ratings are recalculated | Done | Done |

## 6.13 Reporting and data management

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 13.1 | Owner, Admin | Booking report for a date range, venue, court and sport | Done | n/a |
| 13.2 | Owner, Admin | Revenue report: collected, refunded, still to collect; by day, venue and method | Done | n/a |
| 13.3 | Owner, Admin | Tournament statistics report | Done | n/a |
| 13.4 | Admin | User activity report (admins only) | Done | n/a |
| 13.5 | Owner, Admin | Export each report as PDF and CSV | Done | n/a |
| 13.6 | Owner | Reports hold their own venues only | Done | n/a |

## 6.14 AI recommendations and predictions

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| 14.1 | Player | Venue recommendations (collaborative plus content-based) on "For you" | Done | Done |
| 14.2 | Player | Suggested slots and alternatives when a time is taken | Done | Done |
| 14.3 | Owner, Staff | No-show risk per upcoming booking | Done | Done (on the booking screen) |
| 14.4 | Owner | Demand forecast (peak hours ahead) and revenue forecast | Done | Done (Analytics, per venue) |
| 14.5 | Player | Injury-risk advisory from recent activity; a Critical warning must be accepted before booking | Done | Done (when booking) |
| 14.6 | Player | Rival teams and rematch suggestions | Done | Done |
| 14.7 | Player | Balanced teams for a match | Done | Done |
| 14.8 | Admin | Model status and retraining | Done | n/a |
| 14.9 | Captain | Block a rival team, and unblock it: no rivalry shown and no challenges either way | Done | Done |

Sign-off: retrain on real bookings once there are users, and record the evaluation figures for the report.

## Chatbot (assistant)

| # | Role | What to check | Web | Android |
|---|---|---|---|---|
| C.1 | Anyone | Ask about Matchify (how to book, cancel, refunds, penalties) and get correct answers | Done | Done (signed in) |
| C.2 | Player | Live answers: my bookings, free slots at a venue, open matches | Done | Done (signed in) |
| C.3 | Owner | Live answers about their own venues (today's bookings, revenue) | Done | Done (signed in) |
| C.4 | Anyone | English, Urdu and Roman Urdu | Done | Done (signed in) |
| C.5 | Anyone | Raise a complaint or support ticket from the chat; admins answer it under Support | Done | Done (ticket from the chat; answers arrive in notifications) |
| C.6 | Admin | Knowledge file status and reload | Done | n/a |
| C.7 | Anyone | Works without a language model (scripted answers) and with Groq or Gemini | Manual (needs `GROQ_API_KEY`) | n/a |

Sign-off: a native speaker reviews the Urdu and Roman Urdu replies.

---

## Deployment (all modules)

| # | What to check | Status |
|---|---|---|
| D.1 | `render.yaml` holds every setting the API reads; secrets are `sync: false` (filled in on Render, never committed) | Done |
| D.2 | Migrations 001 to 019 applied to Supabase after a backup | Done |
| D.3 | The website and API deployed on Render; the AI service running privately | Not done |
| D.4 | The whole flow on the live site: owner signs up, admin approves, player books and pays, owner confirms, cancellation refunds | Not done |
| D.5 | Android release build pointed at the live API, with push notifications | Not done |
