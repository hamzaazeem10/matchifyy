# Matchify

City-based indoor sports platform (Final Year Project, Air University). Players discover facilities, book courts,
pay from a wallet, and find matches, teams, tournaments and leagues. Facility owners manage courts, slots, pricing,
staff and bookings. Admins approve facilities, moderate reviews and monitor the AI models.

| Folder | What it is | Tech | Local port |
|---|---|---|---|
| `matchify-backend` | REST API, the only part that talks to the database | Node 20+, Express 5, TypeScript, PostgreSQL | 4000 |
| `matchify-ai` | AI service: no-show risk, demand forecast, recommendations, chat intent | Python 3.11–3.13, FastAPI, scikit-learn | 8000 |
| `matchify-web` | Website | React 19, TypeScript, Vite, Tailwind v4 | 5173 |
| `matchify-mobile` | Android app | React Native, Expo, TypeScript | – |

Hosting files at the root: `render.yaml`, `docker-compose.yml`, `Caddyfile`, `.env.example`, `.github/workflows/ci.yml`
(see `DEPLOYMENT.md`). End-to-end QA scripts are in `qa/`.

## Run locally

Each folder needs its own `.env` (see each folder's `README.md`; `.env` files are never committed). Then:

```
cd matchify-backend && npm install && npm run dev
cd matchify-web && npm install && npm run dev
cd matchify-ai && python -m venv .venv && .venv\Scripts\python -m pip install -r requirements.txt && .venv\Scripts\python -m uvicorn app:app --port 8000
```

Open http://localhost:5173. For the Android app see `matchify-mobile/README.md`.

By default the web app runs on built-in demo data. To use the real backend and database everywhere, create
`matchify-web/.env.local` with `VITE_LIVE_MODULES=all`. Sign in with Google is
switched on in `matchify-backend/.env` with `GOOGLE_CLIENT_ID`. Payments are manual: players pay the venue owner by bank
transfer or QR and the owner verifies it in Matchify (no card payments). See `docs/STATUS_2026-12-12.md` for
what changed, the keys you need and the work left per module.

**New here? Start with `docs/TEAM_GUIDE.md`:** how to run everything, the progress of each module, and what is next.
