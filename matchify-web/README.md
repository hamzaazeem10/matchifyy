# Matchify Web

Web frontend for **Matchify**, a city-based indoor sports platform: discover and book courts, find and organise
matches, run teams and tournaments, and manage facilities. Launch market: Islamabad and Rawalpindi.

**Stack:** Vite, React 19, TypeScript, Tailwind CSS v4, React Router v7, Recharts, Lucide. Tests: Vitest, jsdom and
Testing Library, plus axe-core for accessibility.

> **Status:** every screen is built. Modules are switched from demo data to the real backend (`matchify-backend`)
> one at a time with `VITE_LIVE_MODULES`; without it the whole app runs as an offline demo on in-memory data.

## Connected to the backend

Set `VITE_LIVE_MODULES` in `.env.local` (see `.env.example`). Each module can be switched on by itself:

| Module | What becomes real |
|---|---|
| `auth` | Sign in, register, password reset, profile, sessions |
| `venues` | Facilities, courts, slots, schedule, player discovery, admin facility approval |
| `bookings` | Booking flow, my bookings, owner bookings (confirm, decline, cancel, mark cash/transfer as received, record attendance), payments and refunds, the wallet, booking rules |
| `people` | Notifications with live updates, notification settings, reliability scores (owner warnings, the no-show penalty), facility reviews, admin review moderation |
| `community` | Matches (create from a booking, join requests, attendance), teams (requests, invitations), tournaments and leagues (registration, fixtures, results, table), player profiles, player reviews, the sports a player plays |
| `reports` | Owner dashboard, Analytics (owners; admins see the whole platform and user activity), Reports with CSV and PDF downloads, admin overview, admin Users (suspend / reinstate) |
| `pricing` | Peak and off-peak pricing rules, their effect on new slots, re-pricing open slots |
| `staff` | The owner's Staff page and front-desk staff accounts |
| `ai` | Suggested times and recommendations on the player dashboard, alternatives when a slot is taken, injury-risk advice before booking, no-show risk in the owner's booking drawer, the demand forecast on Analytics, suggested players and invitations on matches, Rivals, the chat assistant, Support tickets, the admin AI page |

**AI.** Everything goes through the backend, which calls the AI service (`matchify-ai`) and answers with simpler
rule-based results when it's down, so no screen ever waits on it or breaks without it. Players get *Suggested times*
(open slots at the days, times and places they usually play), recommended facilities with the reason for each, other
times when the one they wanted is taken, and their weekly *training load*: High or Critical shows rest advice before
booking (Critical asks them to tick that they've read it; it never blocks). Organizers see the best-matched free players
for their match (distance, skill, usual times, reliability) and invite them. Captains see *Rivals*: head-to-head
records and rematch challenges at a place and time that suits both. Owners see each booking's no-show risk with the
reasons, and a 7-day demand forecast with a day-by-hour heat map and busy-day warnings. The chat button opens the
assistant: it answers from the user's own data in English or Roman Urdu and passes anything it can't handle to the
support team with the conversation attached. Admins see each model's real-data share, test scores and history,
retrain on demand, and label the questions the assistant wasn't sure about.

**Peak pricing.** Owners add rules on *Pricing*: some weekdays and hours, a whole facility or one court, and either a
percentage change or a price per hour (optionally between two dates, e.g. for Ramadan). New slots that start in those
hours get the rule's price; the slot form shows it before saving. *Apply to open slots* re-prices slots created before.
Booked slots never change.

**Front-desk staff.** On *Staff* an owner adds people by name, work email and mobile number and picks their
facilities. They get an email to choose a password, then see Schedule and Bookings for those facilities: they can
confirm, cancel, take cash or transfers, record attendance and block slots, but never see revenue, payments, the
wallet, analytics, pricing or settings. Removing someone takes effect immediately.

**Reports.** Owners and admins download bookings, revenue, tournament statistics and an analytics summary (admins also
user activity) for any period up to a year, as CSV (opens in Excel) or PDF. Analytics has the same export.

**Tournaments** come in two formats. *Knockout*: 4, 8 or 16 teams, winners move on, a game needs a winner.
*League*: 4 to 10 teams, everyone plays everyone once, 3 points a win and 1 a draw, top of the table wins. A player
can't play for two teams in the same tournament, and the host can cancel a tournament that hasn't finished.

**No-shows.** After a session starts, the owner records *present* or *no-show* in the booking drawer (and can correct
it for 7 days). A no-show lowers the player's reliability score and tells them. Players below 40 can't choose
"pay at the venue"; they must pay up front until their score recovers.

**Payments in live mode.** Players pay from their **Matchify wallet** (instant), by **bank transfer** (slot held until
the facility marks it received) or **at the venue** in cash. Wallet top-ups and owner withdrawals are simulated: no
real money moves. Card payments need a payment provider and are offered only in the demo. When a session is
completed, what the player paid by wallet is credited to the owner's wallet.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # the whole suite (about 3 minutes)
npm run build      # typecheck + production build
npm run lint       # oxlint
npm run docs:api   # regenerate docs/API_CONTRACT.md from the code
```

**Production.** `npm run build` gives static files in `dist/`. Serve them either from the API (`WEB_DIST` in the
backend, one address for the whole site) or with the included nginx image: `docker build -t matchify-web .`, run with
`API_UPSTREAM=http://<api>:4000`. `deploy/nginx.conf.template` forwards `/api` (including the live notification
stream), sends every app route to `index.html`, caches hashed files for a year and sets security headers, including a
Content Security Policy (scripts only from the site; map tiles over https). Fonts are bundled, so the app makes no
third-party requests apart from map tiles. See `DEPLOYMENT.md` at the repository root.

**Quality checks done in Phase 8:** every page of every role on phone (390 and 360 px), tablet and desktop in a real
browser: no sideways scrolling, nothing cut off, tap targets at least 24 px (or spaced as WCAG 2.2 allows), axe
including colour contrast with no violations, keyboard-only use (visible focus, dialogs keep focus inside and return
it when closed), and Lighthouse 100 for accessibility on the public pages.

## Demo accounts

On the sign-in page, pick a role card, or sign in with the email below and the password `demo1234`. The profile menu
also switches role. Everything resets when the page is refreshed (it is all in memory).

| Role | Email | What to try |
|---|---|---|
| Ground owner | `owner@matchify.app` | Slots, bookings, payments, analytics, tournaments, booking rules, new-facility approval status |
| Player | `player@matchify.app` | Discover, book a court (test card `4242 4242 4242 4242`), matches, teams, profile |
| Team captain | `captain@matchify.app` | Create and run a team, register it in a tournament |
| Admin | `admin@matchify.app` | Live overview, users and suspension, facility approval, review moderation |

## What is built

**Everyone:** landing page, sign-in and registration, notifications, settings (profile, security and sessions,
notification preferences, account deactivation), global search (Ctrl/Cmd+K, role-aware).

**Facility owners:** live dashboard; facilities (placed on the map by clicking or with the device location), courts, slots (including bulk generation); bookings (confirm, cancel,
refund rules, marking cash and transfers as received); payments and refunds; a wallet with earnings and withdrawals; analytics; booking rules (auto-confirm, advance payment, cancellation window);
hosting knockout tournaments and round-robin leagues with fixtures, results and a table; low-reliability warnings on bookings.

**Players and captains:** discover facilities as a list or on a map, with distance and filters; facility pages with live availability and
reviews; the booking flow (choose, review, pay from the wallet, by bank transfer or at the venue, confirm); my bookings; a wallet; matches
(find, create from a booking, request to join, attendance); teams (create, invitations, requests, captain tools);
public profiles with reliability score and player reviews; tournaments (register a team, follow the bracket); a live
player dashboard; ground reviews.

**Admins:** live platform overview; user management with suspension; facility approval (new facilities stay hidden and
unbookable until approved); review moderation.

**AI:** see "AI" above and `docs/AI_INTEGRATION.md`. In demo mode the AI surfaces show small samples built from the demo data.

## How it is organised

```
src/
  pages/        one folder per area; thin, they compose components and call services
  components/   UI building blocks and feature components
  services/     one service per module: a mock branch and the real api.* call, side by side
  data/         mock seed data and mock-only stores
  types/        request/response and entity types (mirror the database schema)
  utils/        pure logic: time math, bracket engine, reliability score, formatting, validation
  context/      auth, toasts, notifications
  test/         unit, service and page tests, accessibility checks
docs/           integration guide, API contract, backend requirements, accessibility
```

Flow: `Page -> hook/context -> service -> api.ts -> backend`. Route guards are UX only; the backend must enforce all
authorization.

## Documentation

| File | For |
|---|---|
| `docs/INTEGRATION_GUIDE.md` | Connecting the real backend, step by step |
| `docs/API_CONTRACT.md` | Every endpoint the frontend calls (generated) |
| `docs/BACKEND_REQUIREMENTS.md` | Storage and rules the current schema can't support yet: decisions needed |
| `docs/ACCESSIBILITY.md` | What is verified automatically, and what still needs a person |
| `docs/AI_INTEGRATION.md` | How the AI features are wired (web → backend → AI service), and what each screen shows |

## Known limitations

- **Demo mode resets.** Without `VITE_LIVE_MODULES` everything runs on in-memory data and resets on refresh. With all
  nine modules switched on, everything is stored in the database.
- **Card payments are a demo stand-in.** Players pay from the wallet, by bank transfer or at the venue. A hosted card
  provider (and real wallet top-ups) needs a merchant account and is planned for deployment.
- **Map tiles.** The default tiles (CARTO on OpenStreetMap) suit development and small launches; set
  `VITE_MAP_TILE_URL` to a paid provider before heavy traffic. Facilities without a map location still appear in the list.
- **PDF reports need the server.** In demo mode reports download as CSV only.
- **Emails** (staff invitations, password resets) are sent once the backend has an SMTP provider (`MAIL_MODE=smtp`).
- **AI on thin data.** Until there are a few hundred finished sessions, the no-show and demand models lean on synthetic
  data; the admin AI page shows how much is real.
- **Still to come:** photo uploads.
