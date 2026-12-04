# Backend API

Express backend for WiseCall, the multi-tenant control plane for its Asterisk-based VoIP platform.

This backend does more than power AI call analysis. It is the main integration and authorization layer for:

- account and site-aware tenancy
- user roles and app access checks
- Asterisk management and monitoring
- voicemail, recordings, and PBX call history
- provisioning and device workflows
- `Interactions` AI analysis for recorded calls

## Asterisk Connection Model

The main Asterisk integration flow is account-scoped and starts with SSH.

- WiseCall first stores a root-capable SSH connection for the target Asterisk server.
- Using that SSH access, WiseCall generates and pushes the per-tenant PJSIP/dialplan config and reloads Asterisk over AMI/SSH.
- The same connection powers live endpoint/registration status and call detail records for `Interactions` sync.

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
├── services/        # Asterisk, OpenAI, provisioning, summaries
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
- `/api/v1/integrations/asterisk/...`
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

- The current environment validation requires database and OpenAI credentials at startup.

