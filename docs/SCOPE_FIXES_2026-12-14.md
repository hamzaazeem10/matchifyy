# Scope fixes (14 Dec 2026)

Seven gaps found when the code was checked line by line against the FYP proposal
(`docs/documents/Project Proposal main-2.docx`). Every change is additive: no existing screen, step or API answer
was removed or reordered, and with no new data everything behaves exactly as before.

**Database:** one new migration, `matchify-backend/db/migrations/023_proposal_scope_fixes.sql` (additive, safe to run
twice). Apply it to Supabase after a backup (`npm run migrate`). Until it is applied, the new API version reports
"migration needed" (src/schemaCheck.ts), like 020–022.

| # | Proposal says | What was added | Where |
|---|---|---|---|
| 1 | Reliability score goes down on late cancellations and incomplete payments, up on on-time payments (6.14, Reliability Risk Detection) | The score now also counts late cancellations (the ones already logged when a cancellation gets a partial refund), bank-transfer holds that ran out unpaid, and completed bookings paid before the session. Formula: 100 × (attended + 4 + 0.5 × on-time) ÷ (attended + 2 × no-shows + late + 2 × missed + 5 + 0.5 × on-time) + (avg review − 3) × 4. The stored score refreshes on payment approval/expiry (trigger) and on a late cancellation. The breakdown API adds `lateCancellations`, `missedPayments`, `onTimePayments`. | migration 023, `people/reliability.ts`, `attendance/penalties.ts`, `attendance/rules.ts`, AI `app.py` |
| 2 | Injury risk uses higher-risk thresholds for players over 35, if they give their age | Optional date of birth in Settings → Profile (players only), on the website and the app. `PATCH /users/me` accepts `date_of_birth` (YYYY-MM-DD, 10–100 years ago, `null` clears, left out = unchanged); `GET /users/me` returns `dateOfBirth`. | `users/routes.ts`, web `ProfileSection.tsx`, app `settings/profile.tsx` |
| 3 | Rivalry leaderboard visible on ground pages | "Rivalries here" on the venue page (signed-in users; hidden when there are none). | web `components/ai/VenueRivalries.tsx` on `FacilityDetail`, app `facility/[id].tsx` |
| 4 | Rivalries between teams or players; "both sides rated each other" is a rivalry signal | Team rivalries get `mutual` (players of the two teams reviewed each other): ranked higher, and 5+ games make it Top even without close scores. New `GET /rivals/players`: players met on opposite saved sides of completed pickup matches (Casual = once and mutual, Regular = 2–4, Top = 5+ and mutual). Read-only; respects rival opt-out. Shown as "Player rivals" on the Rivals page/screen. | `ai/rivals.ts`, web `PlayerRivals.tsx`, app `rivals.tsx` |
| 5 | Chatbot: contextual help on booking and payment screens; language from app settings; live agent handoff | Help prompts on Book, the payment step and Wallet open the assistant with a question filled in (not sent). A "Reply in" choice (Auto / English / اردو / Roman Urdu), kept on the device and sent as `preferredLanguage`; Auto = old behaviour. When support replies to a ticket that came from the chat, the reply also appears in that chat ("Support team (ticket #N): …"), and the web chat picks it up when reopened. | `assistant/routes.ts`, `assistant/service.ts`, web `ChatWidget.tsx`, `AskAssistant.tsx`, `assistantPrefs.ts`; app `assistant.tsx`, `AskAssistant.tsx`, `book.tsx`, `wallet.tsx` |
| 6 | Peak-hour heat map visible on the admin dashboard | The demand forecast heat map on Analytics now shows for admins too (all approved venues, up to 30 at once, or the venue picked in the filter). | web `pages/analytics/Analytics.tsx` |
| 7 | Administrators handle system-level controls and policies | Admin → Policies (website): the no-show penalty ladder (warning after, pause after N in D days, 3 pause lengths) and the AI no-show reminder / owner-alert thresholds. Validated, audited (who and when), reset to defaults. `GET/PUT/DELETE /admin/policies`. Defaults are exactly today's values. | `admin/policies.ts`, migration 023, web `pages/admin/AdminPolicies.tsx` |

Not changed on purpose: the low-reliability limit (40, pay up front) stays fixed, because the website and app show it
in several places; the Policies page and the app's admin screens can take it later if the supervisor wants it
adjustable. The Android app has no Policies screen (admin settings are on the website), and no demand heat map.

## Checks (this tree)

| Part | Result |
|---|---|
| Backend | type check OK; 904 / 904 tests (890 before + 14 new in `tests/scopeFixes.test.ts`), real PostgreSQL 16 with all migrations from scratch |
| Website | type check, lint, build OK; 801 / 801 tests (792 before + 9 new in `src/test/scopeFixes.test.tsx`) |
| Android app | type check, lint OK; 226 passed, 7 skipped (221 before + 5 new in `tests/scopeFixes.test.tsx`) |
| AI service | 54 passed, 8 skipped (1 new test for the formula) |
