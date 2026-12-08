# Frontend (`@wisecall/frontend`)

The WiseCall web app (Next.js 16, App Router), served at `app.wisecall.co` and run by pm2 on port 3001.

## Layout
- `app/(auth)/` – login, signup, password reset
- `app/(app)/` – the user app: home, call history, interactions, voicemail, account settings
- `app/console/` – the operator console for platform staff (accounts, users, admins, servers, ...)
- `app/console/accounts/[accountId]/` – one customer account managed from the console: its home,
  PBX modules (extensions, routes, trunks, ...), settings and tenant. Pages not yet built for
  Asterisk show "coming soon"
- `app/webphone/` – the per-user webphone popup
- `app/api/` – NextAuth login and Google OAuth routes
- `components/shell/` – the app and console layouts and their sidebars
- `components/ui/` – small pieces any page can use (toggle, status dot, coming soon)
- `components/home/` – the home dashboard, shared by `/home` and an account's console home
- `components/console/` – console-only pieces: `servers/` (server cards), `system/` (System Monitor
  cards), `trunks/` (trunk form shared by server and account trunks)
- `hooks/`, `contexts/`, `lib/` – data fetching, shared state, helpers
- Data shapes shared with the backend come from [`@wisecall/types`](../../packages/types)

Inside `app/console/accounts/[accountId]/`, `useTenantScope()` adds `?accountId=` to API calls, so the
URL alone decides which account is managed. Old URLs redirect from `next.config.js`.

## Deploy
From the repo root:
```bash
pnpm --filter @wisecall/frontend build && pm2 startOrRestart ecosystem.config.js --only wisecall-frontend --update-env
```

Environment variables live in `.env.local` (never committed).
