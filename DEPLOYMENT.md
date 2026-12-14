# Deploying Matchify

Production runs on three hosts:

```
   browser ──► Vercel: website (matchify-web)  ── /api/* forwarded ──►  Render: API (matchify-backend)
   Android app ─────────────────────────────────────────────────────►        │        │
                                                                             │        │ HTTPS + X-API-Key
                                                Supabase PostgreSQL ◄────────┘        ▼
                                                        ▲               Vercel: AI service (matchify-ai)
                                                        └──────── read-only user ─────┘
```

The browser only talks to the website's address: Vercel forwards `/api/*` to Render (`matchify-web/vercel.json`), so
sign-in cookies stay first-party and no CORS setup is needed. Only the API calls the AI service, with a shared key. If
the AI service is slow or down, every AI feature answers with simpler rules, so the site keeps working.

## Production: Vercel + Render + Supabase (current setup)

Order matters: the AI service and the API each need the other's address.

**0. Backup and secrets.** Take a Supabase backup first (Database → Backups, or `pg_dump`). Generate one long random
value for `AI_API_KEY` (`openssl rand -base64 36`); it goes on both the API and the AI service. Enter every secret
only in the hosting dashboards, never in the repository or a chat.

**1. AI service on Vercel.** Vercel → Add New → Project → this repository.
- Root Directory `matchify-ai`. Vercel finds the FastAPI `app` in `app.py`; `vercel.json` gives it 60 s,
  `.python-version` picks Python 3.13.
- Environment variables: `AI_API_KEY` (the value above), `AI_DATABASE_URL` (the read-only `matchify_ai` user, Session
  pooler URI; see `matchify-ai/readonly_user.sql`), `AI_DATABASE_SSL=true`. Optional `GROQ_API_KEY`.
- Deploy, then open `https://<ai-project>.vercel.app/health`. Note the address.
- How it behaves on Vercel: only `/tmp` is writable and it's emptied when an instance stops, so the models are trained
  again on each cold start (about 15 s; the first AI answers after a quiet spell use the rule-based fallback). A
  retraining run started by the API may stop when Vercel freezes the instance; the next cold start trains anyway.
  Turn off Deployment Protection for this project (Settings → Deployment Protection) or the API's calls get a login page.

**2. API on Render.** Render → New → Blueprint → this repository (reads `render.yaml`: one web service, `matchify`).
- Fill in: `DATABASE_URL` (Supabase → Connect → **Session pooler**, port 5432), `APP_URL` (the website's Vercel address,
  e.g. `https://matchify.vercel.app`; set it after step 3 if you don't know it yet), `AI_SERVICE_URL`
  (`https://<ai-project>.vercel.app`), `AI_API_KEY` (same value), `GOOGLE_CLIENT_ID`, `SMTP_HOST` / `SMTP_USER` /
  `SMTP_PASS` / `MAIL_FROM` (Gmail: `smtp.gmail.com` with an app password), `GROQ_API_KEY`, and `MIGRATE_CONFIRM`
  (see step 4). `JWT_SECRET` is generated.
- Note the service's address. If it isn't `https://matchify.onrender.com` (the name was taken), change the
  destination of the `/api/:path*` rewrite in `matchify-web/vercel.json` to it and push.

**3. Website on Vercel.** Vercel → Add New → Project → the same repository again.
- Root Directory `matchify-web`. Everything else comes from `matchify-web/vercel.json` (Vite build, every module on the
  real API: `VITE_LIVE_MODULES` defaults to `all`).
- Optional: `VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION`.
- Deploy. Put its address in the API's `APP_URL` on Render (links in emails, allowed origin), and add it to Google
  Cloud → Credentials → the web OAuth client → Authorized JavaScript origins, for Google sign-in.

**4. Database migrations.** Production refuses to migrate until you confirm a backup: set `MIGRATE_CONFIRM` on Render
to the newest pending file in `matchify-backend/db/migrations` (e.g. `025_payment_history_email_retry.sql`) and deploy.
The deploy log shows `[migrate] Applied ...`; then delete `MIGRATE_CONFIRM`. Details: "Database migrations" below.

**5. Android app.** GitHub → Actions → **Android APK** → Run workflow. It builds a release APK against the API's https
address (repository variables `MOBILE_API_URL`, `MOBILE_WEB_URL`; defaults `https://matchify.onrender.com/api` and
`https://matchify.vercel.app`) and attaches it to the run as an artifact to download and install. Optional secrets for
push notifications and a fixed release key are listed at the top of `.github/workflows/android-apk.yml`. For the
Google Play Store, upload an app bundle signed with that release key instead.

**6. Check.** `https://<website>/api/health` answers `{"status":"ok"}` (through Vercel); sign in, search venues, book;
the API log shows no `[ai]` errors after a minute.

The sections below describe the earlier single-host options (everything on Render, or Docker on one server); the
configuration reference and troubleshooting apply to every setup.
## 1. Before you deploy (once)

1. **Rotate the secrets that were shared in chat.** In Supabase: Project Settings → Database → Reset database
   password. Use a new `JWT_SECRET` too (`openssl rand -base64 48`). Never reuse the old ones.
2. **Put the three folders in one Git repository** (private), with the files from `matchify-deploy` at its root:
   ```
   matchify/                ← repository root
     render.yaml  docker-compose.yml  Caddyfile  .env.example  .gitignore  .github/workflows/ci.yml
     matchify-backend/  matchify-web/  matchify-ai/
   ```
   `.gitignore` keeps `.env` files out. Check with `git status` that no `.env` is listed before the first commit.
3. **Database migrations.** Every deploy runs the migration runner (`node dist/cli/migrate.js`). It applies only files
   not yet applied and never deletes data, but in production it **stops until you confirm a backup** by setting
   `MIGRATE_CONFIRM` to the newest pending file (see "Database migrations" in section 3). A brand-new, empty database
   first needs the baseline schema: see section 2c. `npm run migrate -- --status` shows what's pending without
   changing anything.
4. **Read-only user for the AI service.** In the Supabase SQL editor, open `matchify-ai/readonly_user.sql`, replace
   the password, run it. The AI service connects as `matchify_ai.<project-ref>` through the Session pooler.
5. **Email.** Any SMTP provider works (Brevo, SendGrid, Mailgun, Amazon SES; Gmail with an app password for testing).
   Verify your sending domain with the provider, then you'll need `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`,
   `SMTP_PASS` and `MAIL_FROM`. Password resets and staff invitations depend on this.
6. **Optional:** a Groq API key (`GROQ_API_KEY`) and/or a Gemini API key (`GEMINI_API_KEY`, its Google project needs
   billing) for the chat assistant's free-text answers, set on the **API**; a map tile provider for heavy
   traffic (`VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION`; the default OpenStreetMap tiles are free with attribution for light use, see their tile usage policy). Address search uses OpenStreetMap Nominatim through the API (`GEOCODER_URL`, `GEOCODER_COUNTRY`, `GEOCODER_CONTACT`). Road distance and travel time on the venue page come from OSRM (cars, `OSRM_URL`) and Valhalla's motorcycle profile (bikes, `VALHALLA_URL`), both on OpenStreetMap data with no API key; the defaults are public demo servers, so for production run your own (see `docs/ROUTING_AND_LOCATION.md`).

## 2a. Alternative: everything on Render

> `render.yaml` now describes only the API (the production setup above). For this option, also create the AI service
> by hand as in "Staging services" below, set `WEB_DIST=../matchify-web/dist` and build the website in the API's
> build command, as described there.

1. Push the repository to GitHub.
2. Render → **New → Blueprint** → pick the repository. Render reads `render.yaml` and creates:
   - `matchify`: the website and the API (Node), public, with a health check on `/api/health`;
   - `matchify-ai`: the AI service, private, with a 1 GB disk for its models.
   Both are in Singapore (closest region to Pakistan). Use paid instances (the smallest size is enough): free
   ones sleep when idle, so smart notifications would stop, and they can't run the pre-deploy migration step.
3. Fill in the values Render asks for: `DATABASE_URL`, `APP_URL` (e.g. `https://matchify.onrender.com`, later your
   domain), the `SMTP_*` values and `MAIL_FROM`, `AI_DATABASE_URL`, optionally `GROQ_API_KEY`, `GEMINI_API_KEY`
   and `VITE_MAP_TILE_URL`. To use Gemini as the backup when Groq fails, set `LLM_FALLBACK_PROVIDER=gemini`.
   `JWT_SECRET` and the shared `AI_API_KEY` are generated for you.
4. Deploy. The first build takes a few minutes; the AI service trains its models on first start (seconds).
5. **Custom domain:** `matchify` → Settings → Custom Domains. Add it, set the DNS record Render shows, then change
   `APP_URL` to `https://your-domain`.

Every push to the main branch redeploys what changed (the `buildFilter` skips a rebuild when only tests changed).

## 2b. Option B: your own server (Docker)

On any Linux server with Docker (2 GB RAM is enough) and a domain whose DNS points at it:

```bash
git clone <your repository> matchify && cd matchify
cp .env.example .env        # fill it in
docker compose build
docker compose run --rm migrate
docker compose up -d
```

Caddy gets and renews the HTTPS certificate on its own. Update: `git pull && docker compose build && docker compose
run --rm migrate && docker compose up -d`. Logs: `docker compose logs -f api` (or `web`, `ai`).

## 2c. Staging on Render (a separate copy, before production)

Staging is a full copy of Matchify on its **own** database, for testing before production. Never point a staging
service at the production Supabase project, and don't copy production data into it (it holds real people's details).

**Why not the same Blueprint:** `render.yaml` uses fixed service names (`matchify`, `matchify-ai`), so a staging copy
from it would clash with production later. Create the two staging services by hand instead and keep `render.yaml`
for production. Staging needs paid instances too: the private AI service, its disk and the pre-deploy step aren't
available on free ones.

### Staging database (Supabase)

1. Create a **new Supabase project** (e.g. `matchify-staging`) in Southeast Asia (Singapore), with its own strong
   database password (never the production one).
2. **Load the baseline schema first.** The migrations change tables that only the baseline creates, so on an empty
   database they fail without it. In the staging project's SQL Editor run
   `matchify-backend/db/baseline/000_supabase_schema_snapshot.sql` (or `psql "<staging URI>" -f` that file).
3. Connection string: Connect → **Session pooler** (port 5432). Not the Transaction pooler (the API keeps a listening
   connection for live notifications, which needs session mode) and not the direct connection (IPv6 only; Render
   connects over IPv4). This, with the staging password, is `DATABASE_URL`.
4. After the first deploy has applied the migrations, create the AI service's read-only user: edit the password in
   `matchify-ai/readonly_user.sql` (don't commit it) and run it in the staging SQL Editor. The AI service then uses
   `matchify_ai.<staging-project-ref>` through the Session pooler as `AI_DATABASE_URL`.

### Staging services (Render dashboard)

1. **AI service first:** New → **Private Service** → this repository, branch `main` (or a `staging` branch if
   staging shouldn't follow every push).
   - Name `matchify-ai-staging`, region Singapore, runtime Python, root directory `matchify-ai`.
   - Build `pip install -r requirements.txt`; start `uvicorn app:app --host 0.0.0.0 --port 8000 --workers 1`.
   - Disk: name `models`, mount path `/data/models`, 1 GB.
   - Environment: `PYTHON_VERSION=3.13.5`, `MATCHIFY_MODEL_DIR=/data/models`, `AI_DATABASE_SSL=true`,
     `AI_API_KEY` (a long random value, 24+ characters), and `AI_DATABASE_URL` once the read-only user exists.
2. **Website and API:** New → **Web Service** → same repository and branch.
   - Name `matchify-staging`, region Singapore, runtime Node, root directory empty.
   - Build: `cd matchify-web && npm ci --include=dev --no-audit --no-fund && npm run build && cd ../matchify-backend && npm ci --include=dev --no-audit --no-fund && npm run build`
   - Pre-deploy: `cd matchify-backend && node dist/cli/migrate.js`
   - Start: `cd matchify-backend && node dist/server.js`; health check path `/api/health`.
   - Environment (see section 4 for each):

     | Setting | Staging value |
     | --- | --- |
     | `NODE_ENV` | `production` (staging runs exactly like production) |
     | `NODE_VERSION` | `22` |
     | `WEB_DIST` | `../matchify-web/dist` |
     | `TRUST_PROXY` | `1` |
     | `VITE_LIVE_MODULES` | `auth,venues,bookings,people,community,reports,pricing,staff,ai` |
     | `APP_URL` | the staging address Render shows, `https://….onrender.com` |
     | `DATABASE_URL`, `DATABASE_SSL` | staging Session pooler URI; `true` |
     | `JWT_SECRET` | Render's "Generate" (its own value, not production's) |
     | `WALLET_DEMO_MONEY` | `on`, so testers can top up demo money (labelled "Demo money") |
     | `MAIL_MODE` | `log` until SMTP is ready (emails appear in the Render log), then `smtp` with `SMTP_*`, `MAIL_FROM` |
     | `AI_SERVICE_URL` | the AI service's internal `host:port` from its Render page |
     | `AI_API_KEY` | the **same** value as on the AI service |
     | `AI_JOBS` | `on` |
     | `AI_PROVIDER` | `none`, or `groq` / `gemini` with a key |
     | `MIGRATE_CONFIRM` | `016_auth_hardening.sql` for the first deploy only (the newest file in `db/migrations`); delete it after that deploy succeeds |

   The site and the API share one address, so `CORS_ORIGINS` isn't needed. Decide whether pushes should redeploy
   staging automatically (Settings → Auto-Deploy).

### First staging deploy, in order

1. Create the staging Supabase project and load the baseline (above).
2. Create the AI service and wait until it's live (it trains its first models on synthetic data in seconds).
3. Create the web service with `MIGRATE_CONFIRM` set and deploy. The deploy log lists migrations 001 to the newest as
   `running … done`, then the health check passes.
4. **Delete `MIGRATE_CONFIRM` once that first migration succeeded.** It's a one-time setting: leave it unset
   afterwards, and set it again only for the next migration, after taking a new backup (an old value never
   confirms a newer migration).
5. Run `readonly_user.sql` on staging, set `AI_DATABASE_URL` on the AI service and redeploy it.
6. In the web service's Shell: `cd matchify-backend && node dist/cli/create-admin.js --email <you> --name "<name>"`.
7. With SMTP set up, in the same Shell: `cd matchify-backend && npm run mail:test:prod -- --to <you>`.

### Staging smoke test

- `https://<staging>/api/health` returns `{"status":"ok"}`; the log has no configuration errors, and shows
  `[mail] SMTP ready` (or log mode).
- Admin signs in; Admin → AI shows the AI service connected.
- Register a player with a Gmail address (an unapproved domain is refused); the verification email arrives (or is in
  the log) and the reminder banner clears after confirming.
- An owner adds a facility, a court and slots; the admin approves; a player books; the owner confirms; a bank
  transfer can be approved.
- Wallet shows "Demo money"; a top-up, a wallet payment and its refund all work.
- Signed in on two tabs, both stay signed in after the access token refreshes; sign-out ends the session; password
  reset works.
- Matches (save balanced teams), tournaments, reviews, notifications and the assistant work; admin analytics and
  reports load.

## 3. After the first deploy

1. Create the admin account, from your machine with `DATABASE_URL` set to the live database:
   `npm run create-admin -- --email admin@matchify.pk --name "Talha Admin"` (prints a one-time password).
   On Render you can also run `cd matchify-backend && node dist/cli/create-admin.js --email … --name …` in the
   service's Shell.
2. Check: open the site, sign in, `https://your-domain/api/health` says `{"status":"ok"}`, Admin → AI shows "AI
   service connected", and Forgot password delivers an email.
3. Set up an uptime check on `https://your-domain/api/health` (Render, UptimeRobot or similar).
4. In Supabase (Database → Backups), check which backups your plan keeps, and take a manual export before big changes.
5. Email: in the Render Shell run `cd matchify-backend && npm run mail:test:prod -- --to you@gmail.com`. It checks the
   SMTP login and sends one message (only the host and port are printed). The deploy log also says
   `[mail] SMTP ready` or `[mail] SMTP check FAILED` at every start.

### Database migrations (every deploy that adds one)

The pre-deploy step (`node dist/cli/migrate.js`) applies new files in `db/migrations`, but in production it refuses
until you confirm a backup, so a deploy can never change the live database by surprise. When it refuses, the deploy
stops and the running version stays up.

**Free Render instances skip the pre-deploy step.** The server therefore runs the same migration runner itself when it
starts, under the same rule: only when `MIGRATE_CONFIRM` names the newest pending file. Without that, it changes
nothing, logs which migration is missing, and `/api/health` answers `503 {"status":"migration_needed"}`, so Render
keeps the previous version live instead of switching to one the database can't serve. After a successful start the log
says `[migrate] Applied ...`; then remove `MIGRATE_CONFIRM`.

1. See what's pending, from your machine with the live `DATABASE_URL`: `npm run migrate -- --status` (changes nothing).
2. Take a backup: Supabase → Database → Backups (or `pg_dump`). Ideally apply the migrations to a staging copy first.
3. On Render set `MIGRATE_CONFIRM` to the **newest pending file name**, e.g. `016_auth_hardening.sql`, and deploy.
4. Afterwards clear `MIGRATE_CONFIRM` (an old value never confirms a newer migration).

The runner also refuses in production when a migration was edited after it was applied, or when the database has
migrations the code doesn't (a rollback to an older version). Only one runner works at a time (a database lock).

## 4. Configuration reference

| Variable | Service | Notes |
|---|---|---|
| `DATABASE_URL`, `DATABASE_SSL` | API | Session pooler URI; `true` for Supabase |
| `JWT_SECRET` | API | 32+ random characters |
| `APP_URL` | API | `https://…` (sign-in cookies are Secure in production) |
| `WEB_DIST` | API | `../matchify-web/dist` to serve the web app from the API (Render) |
| `TRUST_PROXY` | API | Number of proxies in front: 1 on Render, 2 with Docker (Caddy + nginx) |
| `MAIL_MODE`, `SMTP_*`, `MAIL_FROM` | API | `smtp` in production |
| `EMAIL_DOMAIN_ALLOWLIST_EXTRA`, `EMAIL_DOMAIN_ALLOWLIST` | API | Email providers accepted for new accounts (see `src/auth/emailDomains.ts`); extra adds, the other replaces |
| `WALLET_DEMO_MONEY` | API | `on`: simulated top-ups and payouts (no payment provider). Default: on in development, **off in production** |
| `MIGRATE_CONFIRM` | API (pre-deploy) | Newest pending migration file, set after taking a backup; see "Database migrations" |
| `EMAIL_VERIFICATION_REQUIRED` | API | `on` to require a confirmed email for bookings, listings and wallet moves (default `off`) |
| `AI_SERVICE_URL`, `AI_API_KEY` | API | `host:port` or URL of the AI service; the same key as the AI service |
| `AI_JOBS` | API | `on` on exactly one API instance (smart notifications, no-show scoring, weekly retrain) |
| `AI_API_KEY`, `AI_DATABASE_URL`, `AI_DATABASE_SSL`, `MATCHIFY_MODEL_DIR` | AI | Model folder on a persistent disk |
| `AI_PROVIDER`, `LLM_FALLBACK_PROVIDER`, `LLM_TIMEOUT_MS` | API | Chat assistant model: `groq`, `gemini` or `none`; backup tried when the first fails; timeout (15000 ms) |
| `GROQ_API_KEY`, `GROQ_MODEL` | API | Optional; default model `openai/gpt-oss-120b` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | API | Optional; default model `gemini-flash-latest` |
| `VITE_LIVE_MODULES` | web build | `auth,venues,bookings,people,community,reports,pricing,staff,ai` |
| `VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION` | web build | Optional tile provider |

## 5. Troubleshooting

- **"Invalid configuration" at start-up**: the log lists each missing or wrong variable.
- **Sign-in works but you're signed out on refresh**: `APP_URL` doesn't match the address in the browser, or the site
  isn't on HTTPS.
- **Admin → AI says "not answering"**: check the AI service's logs and that both services have the same `AI_API_KEY`.
  The site keeps working meanwhile.
- **No emails**: the API log shows `[mail] … failed` with the provider's reason (wrong password, unverified sender).
- **Migration reports a changed file**: a migration file was edited after it ran. Don't edit applied migrations; add
  a new numbered one.
