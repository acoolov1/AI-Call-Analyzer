# Frontend - WiseCall

Next.js frontend for WiseCall, the dashboard UI for managing FreePBX-backed phone systems and accessing AI-powered `Interactions`.

This frontend serves both:

- internal platform admins operating customer PBX environments
- client account users logging into their own phone system workspace

## FreePBX Integration Flow

The current `Settings > FreePBX` experience is designed around this sequence:

1. Save a root-capable SSH connection to the FreePBX server.
2. Use WiseCall tooling on that page to create or connect the FreePBX API application used for GraphQL and REST access.
3. Use the same page to create or connect the MySQL CDR user used for call history and `Interactions`.

This means the UI does not assume FreePBX is already fully prepared by hand. WiseCall performs the bootstrap steps needed to connect each account to its PBX.

## Run Locally

```bash
npm install
cp env.example.txt .env.local
npm run dev
```

Open `http://localhost:3001`.

## Main UI Areas

The current dashboard includes routes for:

- `Home`
- `Interactions`
- `PBX Call History`
- `Voicemail`
- `Users`
- `Extensions`
- `Devices`
- `Numbers`
- `Trunks`
- `Inbound Routes`
- `Outbound Routes`
- `System Recordings`
- `Announcements`
- `Music on Hold`
- `Ring Groups`
- `IVR`
- `Wakeup Calls`
- `PBX System`
- `PBX Firewall`
- `Billing`
- settings pages for account, preferences, FreePBX, OpenAI, Twilio, provisioning, and system monitoring

Visibility depends on the signed-in user's role and access flags.

## Environment Variables

- `NEXT_PUBLIC_API_URL`
- `NEXTAUTH_URL`
- `NEXTAUTH_SECRET`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

See `env.example.txt` for the current template.

## Structure

```text
app/
├── (auth)/                  # Login and password flows
├── (dashboard)/             # Protected dashboard routes
├── api/auth/[...nextauth]/  # NextAuth handler
└── api/...                  # Frontend proxy and media routes
components/                  # Layout and feature UI
hooks/                       # React Query and app hooks
lib/                         # Auth, permissions, API helpers
types/                       # Shared frontend types
```

## Notes

- The dashboard is account-aware and role-aware.
- `Interactions` is one feature area inside a broader PBX management product.
- The frontend relies on the backend for tenancy, integration, and operational data.

