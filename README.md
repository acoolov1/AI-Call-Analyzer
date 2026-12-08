# WiseCall

Multi-tenant VoIP platform built on Asterisk: a web app and API for managing extensions,
devices, trunks and routing across multiple Asterisk servers, with phone provisioning and AI call analysis.

pnpm + Turborepo monorepo. See [docs/STRUCTURE.md](docs/STRUCTURE.md) for the full layout, the frontend
route map and the roadmap.

| Folder | What it is |
|---|---|
| `apps/frontend` | Next.js web app (`app.wisecall.co`): the user app (`/home`, ...) and the operator console (`/console/...`) |
| `apps/backend` | Express API, phone provisioning, Asterisk management (`api.wisecall.co`) |
| `apps/marketing` | `wisecall.co` landing page |
| `packages/*` | Shared types, SQL migrations, TypeScript config |
| `infra/` | Server config (nginx, systemd) |
| `scripts/` | Ops and verification scripts |

## Common commands

```bash
pnpm install                    # install all workspaces
pnpm typecheck                  # type-check everything
pnpm build                      # type-check + build everything

# Deploy frontend changes
pnpm --filter @wisecall/frontend build && pm2 startOrRestart ecosystem.config.js --only wisecall-frontend --update-env

# Deploy backend changes
pm2 startOrRestart ecosystem.config.js --only wisecall-backend --update-env

# Re-apply Asterisk migrations (safe to re-run)
pnpm --filter @wisecall/backend setup-asterisk-db
```

pm2 runs both apps from [ecosystem.config.js](ecosystem.config.js). After changing app paths in it, run
`pm2 delete wisecall-backend wisecall-frontend && pm2 start ecosystem.config.js && pm2 save`.

## Verifying a change

```bash
node scripts/verify.mjs                     # live check: pm2, public URLs, API, server health, record counts
node scripts/asterisk-config-snapshot.mjs   # generated Asterisk config must match the saved baseline
```

Add `--save` to either one to record a new baseline after an intended change. Baselines are kept outside
the repo in `~/.wisecall-snapshots`.

Secrets live in `apps/backend/.env` and `apps/frontend/.env.local` and are never committed.
