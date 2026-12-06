# Frontend (`@wisecall/frontend`)

The WiseCall dashboard (Next.js 14, App Router), served at `app.wisecall.co` and run by pm2 on port 3001.

## Layout
- `app/(auth)/` – login, signup, password reset
- `app/(dashboard)/` – all logged-in pages; pages not yet built for Asterisk show "coming soon"
- `app/api/` – NextAuth login and Google OAuth callback
- `components/`, `hooks/`, `contexts/`, `lib/` – UI pieces, data fetching, shared state, helpers
- Data shapes shared with the backend come from [`@wisecall/types`](../../packages/types)

## Deploy
```bash
pnpm --filter @wisecall/frontend build && pm2 restart wisecall-frontend --update-env
```

Environment variables live in `.env.local` (never committed).
