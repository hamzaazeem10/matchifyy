# Matchify engineering tracker (13 Dec 2026)

Everything below is on `main` and was pushed with a normal push. Nothing was deployed, and no production database or
Render setting was touched.

## Commits in this round

| Commit | What |
|---|---|
| d4eadb2, 8bb5aa3 | Android: owner portal (PR 4), teams and tournaments (PR 5) |
| 1f94a20, b7e3cbe, 040e68d | Android: organizer tools, reviews and reliability; admin tools and analytics; near-me search |
| da66e34 | Backend: manual owner-to-player payments (migration 020); Stripe card payments retired |
| 99db815 | Web: payment details, transfer form, venue review; card UI removed |
| bf0f81e | Android: the same transfer flow and owner payment details |
| cacc3af | Auth: Google pre-account-hijack fix; payment guards scoped and rate limited |
| 09f22ed | Reports: revenue counts only money received for advance-only transfers |

## Test and build results (last run, this tree)

| Part | Result |
|---|---|
| Backend | typecheck, build, knowledge check OK; 854 / 854 tests (real Postgres, all migrations applied from scratch); `npm audit` 0 |
| Web | lint, `tsc -b`, build OK; 767 tests; `npm audit` 0 |
| Android | typecheck, lint OK; 182 tests (7 skipped); `expo export` OK |
| AI service | 53 passed, 8 skipped (unchanged code) |
| CI on GitHub | backend, web, mobile, ai and Supabase Preview green on da66e34, 99db815 and bf0f81e. cacc3af and 09f22ed were still running when this was written |

## Modules

| Module | Status | Notes |
|---|---|---|
| 6.1 Auth and roles | Complete in code | Google needs `GOOGLE_CLIENT_ID` (manual check). An unverified account that Google links now loses its old password and sessions |
| 6.2 to 6.6, 6.8, 6.11, 6.12 | Complete in code on web and Android | Open items are listed in `docs/MODULE_CHECKLISTS.md` (amenity fields, Android map view) |
| 6.7 Payments | Complete in code; waiting for production setup | Needs migration 020 on Supabase. Cash, wallet and bank transfer only; Matchify never moves money |
| 6.9 Notifications | Waiting for production setup | Email needs SMTP; push needs `FIREBASE_SERVICE_ACCOUNT` and a release build |
| 6.10 Admin, 6.13 Reports | Complete in code | Revenue now counts only money received |
| 6.14 AI, chatbot | Web complete; Android not built | AI logic was not changed. The assistant's revenue figure uses the same received-money rule as the dashboards |

## Supabase migrations

Apply in order, after a backup, any that production does not have yet. The new one is:

- `matchify-backend/db/migrations/020_manual_payments.sql`. It adds the owner payment accounts and payment events tables, the transfer columns on `payments`, the `Submitted` status and `expire_payment_holds()`. It changes nothing that already exists and can be run twice. It has **not** been applied to production.

With the deploy-time runner, set `MIGRATE_CONFIRM=020_manual_payments.sql` for that one deploy (see `DEPLOYMENT.md`), then remove it.

## Render environment

- Remove `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY` and `STRIPE_API_URL` if they are set; nothing reads them now. They are already gone from `render.yaml`.
- No new variables are needed for payments.
- These are still needed for their features: `GOOGLE_CLIENT_ID`, `SMTP_*` with `MAIL_FROM`, `FIREBASE_SERVICE_ACCOUNT`, `GROQ_API_KEY` or `GEMINI_API_KEY`, and `AI_*`.

## Remaining deployment steps (yours)

1. Back up the Supabase database, then apply migration 020.
2. Remove the Stripe variables on Render.
3. Deploy by hand. Auto-Deploy stays off.
4. On the live site, add an owner's payment details. Make one bank-transfer booking, then reject it once and approve it once.

## Known limitations

- Android cannot upload a receipt or a QR code; both are done on the website. Android shows the venue's QR code and
  tells the venue when a receipt exists.
- Refunds of bank transfers happen outside Matchify. The app records and announces them but moves no money.
- The demo (mock) web mode has no transfer flow, because a bank transfer needs the live server.
- `npm audit` lists 24 moderate issues in Expo's build tools (glob, minimatch, css-what). These are build-time packages
  and do not ship in the app. Upgrading them waits for Expo.
- Wallet payouts are still simulated (7.10), and platform commission (7.12) is still a supervisor decision.
