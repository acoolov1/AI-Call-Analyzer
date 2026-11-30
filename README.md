# WiseCall

WiseCall is the frontend control plane for managing FreePBX-based VoIP phone systems.

This repository is not just an AI call analytics app. The product is a multi-tenant phone system platform: WiseCall gives internal admins and client users a web UI to manage and operate their phone system, while the `Interactions` area adds AI analysis on recorded calls to surface summaries, sentiment, action items, and other insights.

## Product Overview

WiseCall has two connected responsibilities:

- PBX management and client access for FreePBX-backed phone systems
- AI-powered analysis of call recordings through the `Interactions` experience

In practice, that means the app supports both platform operations and day-to-day customer access:

- Platform admins can manage customer accounts, connect FreePBX instances, monitor PBX health, and operate PBX resources.
- Client accounts can sign in to their own phone system, manage account-level settings, and use the dashboard.
- `Interactions` turns FreePBX recordings into searchable AI-assisted records with playback and analysis.

## How WiseCall Connects to FreePBX

At a high level, WiseCall connects to each new FreePBX-backed account in this order:

1. Save a root-capable SSH connection to the target FreePBX server.
2. Use the WiseCall FreePBX Integration page to create or connect the credentials WiseCall needs on that PBX.
3. Store the resulting account-scoped connection settings inside WiseCall.

The current integration page supports this top-level flow:

- `SSH Connection` is the primary connection and the starting point for setup.
- Over SSH, WiseCall can create or connect a `MySQL CDR` user for call detail record access.
- Over SSH, WiseCall can create or connect a `GraphQL / REST API` application for PBX management features.
- Those connections are then used by WiseCall features such as extensions, routes, announcements, recordings, monitoring, and `Interactions` sync.

In other words, root SSH is the bootstrap path, and WiseCall uses that bootstrap access to provision or connect the FreePBX-side MySQL and API credentials it needs.

## Tenancy Model

The current app is structured around the following hierarchy:

- `account`
- `site`
- `account_owner` user
- `account_admin` user
- regular `user`

There are also platform-level admin roles:

- `super_admin`
- `admin`

Account and site data drive how users access PBX settings, billing context, permissions, and recordings. Some operational controls are intentionally restricted to platform roles, while client users access only the parts of the system meant for their account.

## Main Product Areas

The current codebase supports a much broader surface than call analytics alone. Major areas include:

- `Interactions` for AI analysis of recorded calls
- account, user, and admin management
- FreePBX integration and credential management
- extensions, devices, numbers, trunks, and routes
- voicemail, recordings, announcements, music on hold, ring groups, IVR, and wakeup calls
- PBX system and firewall monitoring
- billing and account settings

## Architecture

### Frontend

- Next.js 14 App Router
- React 18 and TypeScript
- NextAuth for authentication
- TanStack Query for server-state fetching
- dashboard UI for both platform admins and client users

Location: `frontend`

### Backend

- Express.js REST API
- PostgreSQL and Supabase-backed persistence/auth integration
- FreePBX integration services over root-bootstrapped SSH, GraphQL, REST API, MySQL CDR, and related APIs
- scheduled jobs for PBX sync, voicemail sync, retention, metrics, and health checks
- OpenAI-powered analysis for `Interactions`
- Twilio integration where configured

Location: `backend`

### FreePBX Module

- PHP FreePBX module and installation docs for related integration workflows

Location: `integrations/freepbx-module`

## Repo Layout

```text
wisecall/
├── backend/                # Express API (src/core product logic + src/pbx adapters), jobs, config
├── frontend/               # Next.js dashboard and auth UI
├── integrations/           # PBX box-side assets (deployed onto PBX servers)
│   ├── freepbx-module/     # FreePBX-side PHP module and setup docs
│   └── asterisk-module/    # (future) Asterisk box-side tooling
├── scripts/                # ops / maintenance scripts
├── docs/                   # guides (PCI redaction, etc.)
├── ecosystem.config.js     # PM2 process config
└── README.md               # Product and repository overview
```

## Key Concepts

### PBX Management Comes First

WiseCall is primarily a management UI for FreePBX-powered phone systems. The app exposes PBX controls in the dashboard so platform admins and customer accounts can work inside one web product instead of directly operating FreePBX for every task.

The main connection pattern is:

- establish SSH access first
- use WiseCall tooling to create or connect FreePBX API and MySQL access
- manage the PBX through the dashboard using those stored connections

### Interactions Is a Feature Area

`Interactions` is one important part of the app, not the whole product. It uses call recordings, transcription, and AI analysis to help customers review calls with more context and less manual effort.

### Multi-Tenant By Design

The backend models and dashboard permissions are account-aware. Accounts can have multiple sites, users are attached to accounts and optionally sites, and UI visibility changes based on role and app access flags.

## Current Dashboard Areas

The current frontend includes routes for areas such as:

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
- `Bulk FreePBX`
- `Billing`
- settings for account, preferences, Twilio, FreePBX, OpenAI, provisioning, and system monitoring

## Local Development

### Prerequisites

- Node.js 18+
- PostgreSQL or Supabase
- FreePBX test instance for PBX integration work
- OpenAI API key for `Interactions`
- Twilio credentials if using Twilio-related flows
- Redis is optional for local development, but some background jobs use it when available

### Start the App

Backend:

```bash
cd backend
npm install
cp env.example.txt .env
npm run dev
```

Frontend:

```bash
cd frontend
npm install
cp env.example.txt .env.local
npm run dev
```

Default local URLs:

- frontend: `http://localhost:3001`
- backend: `http://localhost:3000`
- backend health check: `http://localhost:3000/health`

For fuller setup instructions, see `SETUP_GUIDE.md`.

## Environment Notes

Environment examples live in:

- `backend/env.example.txt`
- `frontend/env.example.txt`

Important note:

- The backend currently expects database, Twilio, and OpenAI configuration at startup.
- For FreePBX, the normal app flow is to save root SSH access first, then use the FreePBX Integration page to create or connect GraphQL, REST API, and MySQL CDR access for that account.

## Important API Areas

Examples of current backend route groups:

- `/api/v1/interactions`
- `/api/v1/stats`
- `/api/v1/home`
- `/api/v1/account/settings`
- `/api/v1/devices`
- `/api/v1/yealink`
- `/api/v1/integrations/freepbx/*`
- `/api/v1/integrations/openai/*`
- `/api/v1/billing/*`
- `/api/v1/admin/*`

All non-webhook API routes are authenticated. For full route definitions, see `backend/src/routes/`.

## Documentation Guide

Start here depending on what you need:

- `SETUP_GUIDE.md` for local setup
- `STARTUP_GUIDE.md` for Windows startup scripts and port-conflict recovery
- `backend/README.md` for backend-specific notes
- `frontend/README.md` for frontend-specific notes
- `backend/DEPLOYMENT.md` and `frontend/DEPLOYMENT.md` for deployment details
- `docs/PCI_REDACTION_GUIDE.md` and `docs/PCI_REDACTION_IMPLEMENTATION.md` for recording redaction workflows

## Deployment Note

This repository has both frontend and backend applications. In production, frontend rebuilds and backend/frontend restarts are separate concerns. If you are deploying on a VPS with PM2, rebuild the frontend before restarting the frontend process so UI changes are actually served.

## License

ISC

## Contributing

This is a private project. Coordinate changes with the repository owner.
