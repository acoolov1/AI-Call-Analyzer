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

## Frontend routes
The frontend has two separate areas, each with its own layout and sidebar (`components/shell/`).

**User app** (`app/(app)/`, `AppShell`): for customers and their users. Platform staff who open
it are sent to `/console/accounts`; they see an account's home from its workspace instead.
- `/home`, `/call-history`, `/interactions`, `/voicemail`, `/settings/account` (profile, timezone, account,
  sites, users)
- `/webphone` opens in its own window from the sidebar's Webphone button.
- Customers who belong to several accounts switch accounts from the sidebar footer. The choice is
  kept per browser tab (`lib/active-account.ts`) and sent as `?accountId=` by `lib/api-client`, so
  two tabs can work in two accounts; switching also makes it the default for the next login.

**Console** (`app/console/`, `ConsoleShell`): platform staff only (`super_admin`, `admin`).
- Platform pages: `/console/accounts`, `/console/users` (customer users), `/console/admins` (platform
  staff), `/console/permissions`, `/console/servers`, `/console/system`, `/console/email`,
  `/console/yealink`, `/console/webphone`, `/console/openai`
- Account administration: `/console/accounts/details/[id]` (opened from the account name) holds the
  platform-only controls: summary and plan, the Asterisk tenant, per-member permission overrides,
  deactivate and delete. It keeps the console sidebar.
- One customer account's workspace: `/console/accounts/[accountId]` (opened with Manage) is that
  account's home. Its pages sit under it: `users`, `extensions`, `devices`, `numbers`,
  `inbound-routes`, `outbound-routes`, `class-of-service`, `trunks`, `ivr`, `ring-groups`,
  `recordings`, `announcements`, `music-on-hold`, `wakeup-calls`, `billing`, `settings`.
  `settings` renders the same `components/account/AccountSettingsView` as the customer's
  `/settings/account`.
- Inside an account, `TenantScopeProvider` supplies the account id and `useTenantScope()` adds
  `?accountId=` to every API call. The URL is the only thing that selects the account.
- Permission toggles (`lib/permission-definitions.ts`) follow the same three areas: Customer App,
  Account Workspace and Console. Each console page has its own keys: `customer_users.*` (Users),
  `admins.*` (Admins, staff via `/admin/staff`), `asterisk_servers.*` (Servers). `super_admin`
  passes every check.

`/` sends platform staff to `/console/accounts` and everyone else to `/home`. Old URLs (`/admin/...`,
`/settings/asterisk`, `/settings/system`, `/pbx-call-history`, `/extensions`, ...) redirect from
`next.config.js`.

Route files stay thin: each `page.tsx` renders one view from `components/`, grouped by area.
- `components/account/`: Account Settings (`AccountSettingsView`), the workspace Users page
  (`UsersView`), and the console's Asterisk tenant card (`AccountTenantDetails`).
- `components/pbx/`: workspace phone-system pages (`ExtensionsView`, `DevicesView`, `NumbersView`,
  `InboundRoutesView`, `OutboundRoutesView`, `ClassOfServiceView`, `TrunksView`).
- `components/console/`: console-only pieces (servers, system, shared trunk form).
- `components/shell/`, `components/home/`, `components/ui/`: layouts and sidebars, the home
  dashboard, and small shared widgets.
- Shared helpers live in `lib/` (for example `lib/api-errors.ts` for API error messages and
  `lib/member-display.ts` for member roles, names and emails) instead of being copied into views.

Account Settings has four cards. Profile is the signed-in member's own record (name, timezone,
read-only email, terms and privacy acceptance). Account is the business record (name, phone,
address, read-only plan and status). Sites and Users follow. Account fields are only edited
through the Account card (`PATCH /account/profile`); `PATCH /user/profile` only changes names.
The Users card and the workspace Users page share one API, `/account/members` (`users.*`).

## Users, accounts and access
- `core.users` is the person: name, email, password, timezone, a person-wide `status`, and
  `platform_role` (`super_admin` / `admin`) for platform staff, empty for customers.
- `core.user_account_memberships` is the person inside one account: role, site, default flag,
  and their own `status` and `can_use_app`, so access in one account doesn't affect another.
- Adding a member whose email already exists adds that person (they keep their name and
  timezone and get an "added to account" email instead of a password invite). Once someone is
  in more than one account, only they or platform staff can change their name, email or
  timezone; each account still manages its own role, site, status and app access for them.
- `authenticate` re-reads the user and memberships on every request and settles the account it
  acts on (`?accountId=`, else the default). Deleted or deactivated people, deactivated
  memberships and deactivated accounts are refused on their next request, not when the token
  expires. Revoked sessions answer 401 `SESSION_INVALID`; a refused account answers 403
  `ACCOUNT_ACCESS_DENIED`. Platform staff may open any account.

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

---

## Backend TypeScript conversion
The backend runs `.ts` files directly with Node 24's built-in type stripping. There is no build
step and pm2 still starts `src/server.js`. JavaScript and TypeScript files sit side by side
until the conversion is finished.

- `src/utils/` and `src/config/` are converted (pilot).
- `apps/backend/tsconfig.json` uses `erasableSyntaxOnly`, so only syntax Node can strip is
  allowed: no `enum`, no `namespace`, no constructor parameter properties.
- Imports use the real file extension (`./logger.ts`, `./User.js`). When a file is converted,
  update every import that points at it.
- `pnpm --filter @wisecall/backend typecheck` checks the converted files with the TypeScript 7
  native compiler.

Conversion order, one folder per change, each verified with `node scripts/verify.mjs`:
1. `src/utils/`, `src/config/` (done)
2. `src/core/models/`
3. `src/core/services/`
4. `src/core/controllers/`, `src/middleware/`, `src/routes/`
5. `src/pbx/asterisk/` last. Keep its FreePBX/VitalPBX design comments as they are, and
   `node scripts/asterisk-config-snapshot.mjs` must report no changes before and after.

## Known gaps
- The `core` schema has no baseline migration (only historical `add-*` files), so a fresh install
  can't create `core` from the repo yet.
- The backend is mostly JavaScript (see "Backend TypeScript conversion"); it starts using
  `@wisecall/types` once its models are converted.
