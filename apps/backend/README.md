# Backend (`@wisecall/backend`)

The WiseCall API server (Node + Express), served at `api.wisecall.co` and run by pm2 on port 3000.

## What it does
- Serves the REST API the frontend uses (`/api/v1/...`).
- Serves phone provisioning configs to Yealink, Adtran and AudioCodes devices (`/provision/<mac>.cfg`).
- Manages Asterisk servers: sets up new ones, places tenants on them, pushes config over SSH and reads live status over AMI.
- Runs AI call analysis through OpenAI.

## Layout
- `src/core/` – accounts, users, devices, provisioning, integrations
- `src/pbx/asterisk/` – everything Asterisk: extensions, trunks, routing, tenants, servers
- `src/routes/`, `src/middleware/` – API routes, auth and permission checks
- SQL migrations live in [`packages/db`](../../packages/db)

## Notes
- Secrets live in `.env` (never committed). `WISECALL_CRED_SECRET` must never be removed or changed; it decrypts stored SIP credentials.
- Restart (from the repo root): `pm2 startOrRestart ecosystem.config.js --only wisecall-backend --update-env`
