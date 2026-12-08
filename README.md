# WiseCall

Multi-tenant VoIP platform built on Asterisk: a web dashboard and API for managing extensions,
devices, trunks and routing across multiple Asterisk servers, with phone provisioning and AI call analysis.

pnpm + Turborepo monorepo. See [docs/STRUCTURE.md](docs/STRUCTURE.md) for the full layout and roadmap.

| Folder | What it is |
|---|---|
| `apps/frontend` | Next.js dashboard (`app.wisecall.co`) |
| `apps/backend` | Express API, phone provisioning, Asterisk management (`api.wisecall.co`) |
| `apps/marketing` | `wisecall.co` landing page |
| `packages/*` | Shared types, SQL migrations, TypeScript config |
| `infra/` | Server config (nginx, systemd) |
| `scripts/` | Ops scripts |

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

Secrets live in `apps/backend/.env` and `apps/frontend/.env.local` and are never committed.
