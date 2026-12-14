# Browser checks (Playwright)

The real-browser runs used to verify each phase, against a running web app, API, AI service and a Postgres replica.

| Script | What it checks |
|---|---|
| `e2e_auth.cjs <base> <apiLog> <shots>` | Register, profile, devices, revoked sessions, password reset, refresh cookie, sign-out |
| `e2e_owner.cjs`, `e2e_discovery.cjs`, `e2e_bookings.cjs`, `e2e_people.cjs`, `e2e_community.cjs`, `e2e_map.cjs`, `e2e_phase6.cjs`, `e2e_phase7.cjs` `<base> <shots> <apiLog>` | Each phase's flows end to end |
| `e2e_smoke.cjs <base> <shots> <apiLog>` | Every page of every role, failing on any refused request, error message or page error |
| `e2e_mission.cjs <base> <shots> [apiLog]` | Booking tracker, check-in codes, cash payment and its history, notification emails, staff and adversarial checks, and the venue page's Getting there (first run `node fake_routing.cjs`, stand-in OSRM and Valhalla servers, and start the API with `OSRM_URL=http://localhost:5599 VALHALLA_URL=http://localhost:5599/valhalla`) |
| `qa_devices.cjs <base> <shots>` | Phone, small phone, tablet and desktop: sideways scrolling, cut-off content, tap-target size, axe (with colour contrast) |
| `qa_keyboard.cjs <base>` | Keyboard only: focus visible, dialogs keep and return focus |

They need Node.js with `playwright` installed (`npm i playwright && npx playwright install chromium`), `psql` on the
path, and a local Postgres replica (`E2E_DB` picks the database, default `mdev`; the scripts connect over the socket in
`/var/tmp`, port 54329, as in `start_dev.sh`; change those for your machine). They create their own test accounts.
