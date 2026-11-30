# Backend API

Express backend for WiseCall, the multi-tenant control plane for FreePBX-based VoIP systems.

This backend does more than power AI call analysis. It is the main integration and authorization layer for:

- account and site-aware tenancy
- user roles and app access checks
- FreePBX management and monitoring
- voicemail, recordings, and PBX call history
- provisioning and device workflows
- `Interactions` AI analysis for recorded calls

## FreePBX Connection Model

The main FreePBX integration flow is account-scoped and starts with SSH.

- WiseCall first stores a root-capable SSH connection for the target PBX.
- Using that SSH access, WiseCall can create or connect the PBX API application used for GraphQL and REST access.
- Using that SSH access, WiseCall can also create or connect the MySQL CDR user used for call detail records and `Interactions` sync.

That bootstrap flow is what powers the broader PBX management features in the dashboard.

## Run Locally

```bash
npm install
cp env.example.txt .env
npm run dev
```

Production start:

```bash
npm start
```

## What Lives Here

```text
src/
├── config/          # Environment, database, schema, migrations
├── controllers/     # Route handlers
├── jobs/            # Scheduled jobs and workers
├── middleware/      # Auth, access control, rate limits, errors
├── models/          # Accounts, users, sites, interactions, devices, etc.
├── routes/          # API, admin, and webhook routes
├── services/        # FreePBX, OpenAI, Twilio, provisioning, summaries
├── utils/           # Shared helpers
└── server.js        # Express entry point
```

## Main Route Areas

Public:

- `GET /health`
- `POST /api/v1/webhooks/...`
- legacy webhook aliases such as `/voice` and `/recording`

Authenticated:

- `/api/v1/interactions`
- `/api/v1/stats`
- `/api/v1/home`
- `/api/v1/user`
- `/api/v1/account/settings`
- `/api/v1/devices`
- `/api/v1/yealink`
- `/api/v1/integrations/freepbx/...`
- `/api/v1/integrations/openai/...`
- `/api/v1/billing/...`
- `/api/v1/admin/...`

## Operational Notes

- The backend starts scheduled jobs for PBX sync, voicemail sync, retention, health checks, and metrics sampling.
- Audio streaming supports HTTP range requests for playback and scrubbing.
- Access is tenancy-aware and depends on role, account status, and app access flags.

## Environment Variables

See `env.example.txt`.

Important note:

- The current environment validation requires database, Twilio, and OpenAI credentials at startup.

