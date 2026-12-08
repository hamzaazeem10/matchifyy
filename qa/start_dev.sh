#!/bin/bash
# Starts the local stack used by the tests: Postgres (replica), AI service, backend, web dev server.
B=$(ls -d /usr/lib/postgresql/*/bin)
pg_isready -h /var/tmp -p 54329 -q || su postgres -c "$B/pg_ctl -D /var/tmp/matchify-pg -o '-p 54329 -k /var/tmp' -l /tmp/pg.log start" >/dev/null
for i in $(seq 1 20); do pg_isready -h /var/tmp -p 54329 -q && break; sleep 1; done
cd /home/claude/m/matchify-ai
curl -s localhost:8000/health >/dev/null || AI_DATABASE_URL=postgresql://matchify_ai:ai-pass-123@localhost:54329/mdev AI_DATABASE_SSL=false AI_API_KEY=devkey-devkey-devkey MATCHIFY_MODEL_DIR=/tmp/mf-models nohup python3 -m uvicorn app:app --port 8000 > /tmp/ai.log 2>&1 &
cd /home/claude/m/matchify-backend
curl -s localhost:4000/api/health >/dev/null || DATABASE_URL=postgresql://postgres@localhost:54329/mdev DATABASE_SSL=false JWT_SECRET=e2e-secret-e2e-secret-e2e-secret-e2e-secret RATE_LIMIT=off AI_JOBS=off AI_SERVICE_URL=http://localhost:8000 AI_API_KEY=devkey-devkey-devkey nohup npx tsx src/server.ts > /tmp/api.log 2>&1 &
cd /home/claude/m/matchify-web
curl -s -o /dev/null localhost:5173/ || VITE_LIVE_MODULES=auth,venues,bookings,people,community,reports,pricing,staff,ai nohup npx vite --port 5173 --strictPort > /tmp/web.log 2>&1 &
sleep 10
echo "db $(pg_isready -h /var/tmp -p 54329 -q && echo up) | ai $(curl -s localhost:8000/health | head -c 30) | api $(curl -s localhost:4000/api/health) | web $(curl -s -o /dev/null -w '%{http_code}' localhost:5173/)"
