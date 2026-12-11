# Deploying Matchify

Matchify is three programs and one database:

```
             your domain (HTTPS)
                    │
        ┌───────────┴────────────┐
        │  web app + API          │  matchify-web (built files) served by matchify-backend
        │  (Node.js)              │  or by nginx in front of it (Docker option)
        └───────┬─────────┬───────┘
                │         │ private network, X-Api-Key
                │   ┌─────┴──────────┐
                │   │ AI service      │  matchify-ai (Python), disk for its trained models
                │   └─────┬──────────┘
                │         │ read-only user
        ┌───────┴─────────┴───────┐
        │  Supabase PostgreSQL     │  (already exists)
        └──────────────────────────┘
```

The browser only ever talks to your domain. The AI service is not public. If it is down, every AI feature answers
with simpler rules, so the site keeps working.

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
3. **Database migrations.** Deploys run them automatically (`node dist/cli/migrate.js`); they only apply files not yet
   applied and never delete data. To run them by hand from your machine: `npm run migrate` in `matchify-backend`.
4. **Read-only user for the AI service.** In the Supabase SQL editor, open `matchify-ai/readonly_user.sql`, replace
   the password, run it. The AI service connects as `matchify_ai.<project-ref>` through the Session pooler.
5. **Email.** Any SMTP provider works (Brevo, SendGrid, Mailgun, Amazon SES; Gmail with an app password for testing).
   Verify your sending domain with the provider, then you'll need `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`,
   `SMTP_PASS` and `MAIL_FROM`. Password resets and staff invitations depend on this.
6. **Optional:** a Groq API key (`GROQ_API_KEY`) and/or a Gemini API key (`GEMINI_API_KEY`, its Google project needs
   billing) for the chat assistant's free-text answers, set on the **API**; a map tile provider for heavy
   traffic (`VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION`; the default CARTO tiles are for light use, check their terms).

## 2a. Option A: Render (managed, simplest)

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
