# New features (14 Dec 2026)

Website and API only. The Android screens come next and will use the same API. Booking scorers were left out on purpose.

**Database:** one new migration, `matchify-backend/db/migrations/024_profiles_events_adverts.sql`. It adds two tables
(`media_images`, `adverts`) and one column (`users.bio`), and changes nothing that exists. Back up Supabase, then run
`npm run migrate` once for the team. Until then the new API version reports "migration needed", like 020 to 023.

| Feature | What it does | Where (website) | API |
|---|---|---|---|
| Profile photo and bio | Any photo up to 15 MB is cropped to a square and shrunk in the browser. The server stores at most 512 KB and checks the real file contents. | Settings → Profile, player profile, header, match and team lists | `PUT/DELETE /users/me/photo`, `GET /media/:id`, `bio` on `PATCH /users/me` |
| Player card | The profile as a card, with a link to share | Player profile → Player card | – |
| Players by sport | People who chose their sports in Settings, by sport, level and name. No email, phone or reliability score. | Players | `GET /players` |
| Upcoming events | Tournaments and open matches together, soonest first | Events, player dashboard | `GET /events/upcoming` |
| Tournament notices | The whole team is told, not only the captain. New tournaments are announced to people who play the sport (at most 3 a day, and "Smart suggestions" switches them off). | Notifications | `events/announce.ts`, `notifications/bulk.ts` |
| Reminders | Tournament games within 24 hours (again if moved) and matches within 3 hours, once each | Notifications | `eventReminderSweep` in `ai/jobs.ts`; needs `AI_JOBS=on` on one computer |
| Adverts | Owners write them, an admin approves, players see them on the dashboard and Discover, always labelled "Advert". An edit needs approval again. | Adverts (owner), Adverts (admin) | `/adverts`, `/admin/adverts` |
| History | Matches, tournaments (with results) and past bookings | History | `GET /players/:id/tournaments` |
| How the AI works | Each AI feature in three steps, with three calculators that use the API's own numbers | How the AI works | – |
| Booking checks | A clash, a pause after no-shows or a taken slot shows as soon as a time is picked. A changed price is shown, and nobody is charged a price they didn't see. | Booking page | `GET /bookings/check`, `expected_amount` on `POST /bookings` |
| Confirmations | Asked before a wallet withdrawal, a final match result, declining a team invitation, removing a photo, withdrawing an advert and discarding an unsaved one | – | – |
| Animations | Lists and cards arrive in order, dialogs and drawers slide in, and cards lift under the pointer. All of it is off for people who ask their device for less motion. | `src/index.css` | – |

The calculators in `matchify-web/src/utils/aiExplain.ts` repeat numbers from `matchify-backend/src/ai`
(`matchingConfig.ts`, `matching.ts`, `injury.ts`, `predictions.ts`). If you change one, change the other.

## Checks

| Part | Result |
|---|---|
| Website | Type check, lint and build pass. New tests in `src/test/newFeatures.test.tsx`; the new pages are in the accessibility tests. |
| API | Type check, build and the chatbot knowledge check pass. New tests in `tests/eventsAdvertsProfiles.test.ts` have **not been run yet**: GitHub runs them after a push. |
| Android | Not changed |

One older website test, "tells reliable and unreliable players apart" in `profile.service.test.ts`, also fails on the
code from before these changes: its demo data depends on today's date.
