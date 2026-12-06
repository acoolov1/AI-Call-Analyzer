# WiseCall Project Structure

How the WiseCall repo is organized today, and which folders are planned as the platform grows.
Planned folders are **not created** until they're actually needed. When one is built, move it from the
roadmap into the current structure in this file.

---

## Current structure

```text
wisecall/
├── .cursor/rules/            AI project rules
├── apps/
│   ├── frontend/             dashboard · app.wisecall.co · pm2 :3001
│   ├── backend/              API, phone provisioning, Asterisk management · api.wisecall.co · pm2 :3000
│   └── marketing/            wisecall.co landing page
├── packages/
│   ├── types/                shared data shapes (Extension, SipDevice, Device, User…)
│   ├── db/                   all SQL migrations (core + asterisk)
│   └── config/               shared TypeScript settings
├── infra/
│   ├── nginx/                web server sites
│   ├── systemd/              system config (journald cap)
│   └── install.sh            installs infra config on a server (dry run by default)
├── scripts/
│   ├── fresh-asterisk-build.sh
│   └── install-firewall-reboot-grace.sh
├── docs/                     this folder
├── package.json  pnpm-workspace.yaml  turbo.json  ecosystem.config.js  .gitignore
```

### How a request flows
- Browser → nginx → `apps/frontend` (pages) → `apps/backend` (API) → PostgreSQL
- Desk phones → nginx → `apps/backend` (`/provision/<mac>.cfg`)
- `apps/backend` → Asterisk servers (config over SSH, live status over AMI)

### Outside the repo
- PostgreSQL data (`/var/lib/postgresql`)
- Live server config in `/etc` (master copies live in `infra/`)
- Published marketing page in `/var/www/wisecall.co` (source in `apps/marketing/`)
- Asterisk servers (set up and managed remotely by the backend)
- Secrets in `apps/backend/.env` and `apps/frontend/.env.local` (never committed)

---

## Roadmap — planned folders

| Folder | Purpose | Create it when |
|---|---|---|
| `apps/worker/` | Background jobs: transcription, CDRs, billing, emails, cleanup | Background work slows the API or needs retries |
| `apps/provisioning/` | Dedicated phone config server | Thousands of phones, or provisioning needs isolating |
| `apps/mobile/` | iOS / Android softphone | Mobile app is on the product plan |
| `apps/docs/` | Public help center + API docs | Customers or partners need public docs |
| `apps/portal/` | Separate customer site *(only if needed)* | End users need a very different, simpler experience |
| `apps/reseller/` | White-label partner site *(only if needed)* | Resellers need their own domain and branding |
| `packages/ui/` | Shared React components | A second web app exists |
| `packages/api-client/` | Typed API client / public SDK | Multiple apps call the API, or customers get API access |
| `packages/provisioning/` | Yealink / Adtran / AudioCodes templates | `apps/provisioning/` is created |
| `packages/billing/` | Pricing, usage metering, Stripe | Billing logic is used by backend + worker |
| `packages/pbx/` | Shared Asterisk config generators *(only if needed)* | A second app needs to generate Asterisk config |
| `packages/auth/` | Shared login + permission checks *(only if needed)* | A second app needs the same auth checks |
| `packages/i18n/` | Translations | Supporting more than one language |
| `infra/terraform/` or `infra/ansible/` | Servers as code | Creating servers by hand becomes repetitive |
| `infra/docker/` | Container setup | Moving to containers |
| `infra/monitoring/` | Alerts + dashboards | Need alerting beyond System Monitor |
| `.github/workflows/` | CI/CD: typecheck, test, build, deploy | First automated checks are set up |
| `tests/e2e/` | Browser tests (create ext → phone registers → call) | Core flows need regression protection |
| `scripts/deploy.sh` | One-command deploy | Deploys become frequent |
| `scripts/backup.sh` | Database backup / restore | Before onboarding paying clients |
| `scripts/onboard-tenant.sh` | Onboard a client onto an Asterisk server | Onboarding becomes repetitive |

---

## Rules for adding folders
- Programs that run on their own go in `apps/`. Code shared by several apps goes in `packages/`.
- Don't create a package until at least two apps need the same code.
- Every new app or package gets a short `README.md` explaining its purpose.
- Update this file when a roadmap folder is created.

## Known gaps
- The `core` schema has no baseline migration (only historical `add-*` files), so a fresh install
  can't create `core` from the repo yet.
- The backend is still JavaScript; it starts using `@wisecall/types` after its TypeScript conversion.
