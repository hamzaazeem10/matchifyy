# Connecting the real backend

The frontend was built against mock data behind a service layer, so connecting Sibtain's API should be **mechanical, one
service at a time**. This guide says how, and what to watch for. Companion documents:

- `docs/API_CONTRACT.md`: every endpoint the frontend calls (generated from the code: `npm run docs:api`).
- `docs/BACKEND_REQUIREMENTS.md`: storage and rules the current database does **not** support yet (decisions needed).

## How the frontend is structured

```
Page -> hook / context -> service (src/services/*Service.ts) -> api.ts -> backend
```

Every service method has two branches:

```ts
if (USE_MOCK_DATA) { /* in-memory mock, with the same rules the backend must enforce */ }
return api.get<T>('/real/path');   // the real call, already written
```

The real branch **already exists** in every method. Types in `src/types/` are the contract for request and response
shapes; they mirror the database schema, and wherever the schema had no field the type says so in a comment.

## Steps

1. **Point at the API.** Set `VITE_API_BASE_URL` (default `/api`). For local development add a proxy to `vite.config.ts`.
2. **Flip the switch.** `USE_MOCK_DATA` in `src/services/api.ts` is one global constant. To migrate service by service
   instead, replace `USE_MOCK_DATA` in one service with its own constant (for example `const MOCK_BOOKINGS = true`).
3. **Check the first calls** (below), then work through `docs/API_CONTRACT.md` service by service.
4. **Delete the mock branch** of a service once its real branch is verified. Services that only exist for the mock
   (`eventBus.ts`, `people.ts`, `data/*`, and the helpers listed as *mock-only* in the contract) go with it.

## Conventions the client assumes

| Topic | Convention |
|---|---|
| Base URL | `VITE_API_BASE_URL`, default `/api` |
| Auth | `Authorization: Bearer <token>`; the token is stored by sign-in under `localStorage['matchify_token']` |
| Format | JSON requests and responses. `204 No Content` or an empty body is fine (the client returns `undefined`) |
| Errors | HTTP status plus `{ "message": "text to show the user" }`. The message is shown to the person **as is**, so write it for them |
| Lists | `{ data: T[], page, pageSize, total, totalPages }`. Filtering, sorting and paging happen on the **server** |
| Dates and times | Dates `YYYY-MM-DD`, times `HH:mm` (24-hour), timestamps ISO 8601 |
| Money | Whole PKR as integers |
| Ids | Strings |
| Booleans in queries | Sent as `true` / `false`; parameters with no value are omitted |

## What the client does **not** do yet (decide with the backend)

- **No 401 handling.** An expired token isn't refreshed and doesn't redirect to sign-in. Add this in `api.ts` once the
  auth flow (refresh tokens or not) is decided.
- **No request cancellation or retry.** Pages ignore stale responses, but nothing aborts them.
- **Notifications refresh on navigation**, not by push. Realtime (websocket, Supabase Realtime, or polling) is open.
- **Payments:** the card form is a demo stand-in. A real provider must collect card details in its own hosted fields so
  card numbers never reach Matchify's servers. The UI must show "Paid" only when the backend confirms it.
- **AI** goes through the backend like everything else (module `ai`); the backend calls the AI service. See `docs/AI_INTEGRATION.md`.
- **Images, maps and uploads:** facilities show a generated placeholder; there is no upload or map component yet.

## Authorization

Route guards (`ProtectedRoute`, `RoleRoute`) are **UX only**: they hide pages. **Every endpoint must enforce its own
authorization.** In particular: admin endpoints (`/admin/*`) admin-only; an owner sees only their facilities' data; a
player sees only their own bookings; only the booking's player organises its match; only a team's captain manages it.
The mock services contain these checks, and their tests are a good specification.

## Rules the mock enforces that the backend must enforce too

The mock services are the executable specification. The important ones (each is covered by tests in `src/test/`):

- **Bookings:** a slot can be booked once (atomically, with an idempotency key); declined payments book nothing; the
  owner's rules (auto-confirm, advance window, free-cancellation window) apply; unapproved facilities are unbookable.
- **Matches:** never more than `max_players`; one live request per player; only the organizer decides.
- **Teams and tournaments:** member and entrant caps are checked atomically; only captains register teams; a
  knockout game needs a winner and results are final.
- **Reviews:** only after a completed booking (facility) or a played match together (player); one per person.
- **Admin:** suspended users can't sign in; facility approval gates visibility; removing a review recalculates the
  rating or reliability score.

## First calls to verify

1. `POST /auth/login` returns `{ user: { id, full_name, email, role }, token }` (type `AuthSession`).
2. `GET /facilities?...` returns the paginated `DiscoverResult` and respects `sort`, `lat/lng` and `max_distance_km`.
3. `POST /bookings` returns `{ booking, outcome }` and returns **409** when the slot is taken (the UI relies on 409/404 to
   send the player back to choose again, and on 402 for a declined card).
4. `GET /bookings` returns `counts` per status computed with every filter **except** status applied.

## Keeping the tests useful

Keep the mock-based tests as the specification while migrating. For each service, add a contract test that runs the same
scenarios against the real API (a staging environment). `VITE_MOCK_DELAY_SCALE` shrinks the mock delays under test only.
