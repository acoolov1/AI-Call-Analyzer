# FreePBX Integration Interfaces (API / GraphQL / SSH / MySQL) — Reference

This document is a **reference cheat-sheet** for how we can integrate with a FreePBX 16 system, what each interface is good at, and where the important “gotchas” are.

It is intentionally practical and biased toward what we’ve validated while building/operating this app.

---

## Scope (what this doc covers)

- **FreePBX “API module”** (OAuth2 + GraphQL endpoint)
- **SSH/SFTP** access to the FreePBX host (file + command access)
- **MySQL/MariaDB** access to FreePBX databases (`asterisk` + `asteriskcdrdb`)
- Brief notes on **AMI/ARI** as supporting interfaces (telephony runtime control)

---

## Quick capability matrix (high level)

| Goal | Best interface | Notes |
|------|----------------|------|
| List / create / update / delete extensions | **GraphQL** | Works well for core extension provisioning. |
| Read current voicemail “enabled/disabled” state | **GraphQL** | `coreuser.voicemail` is returned. |
| **Read current voicemail PIN** | **SSH (file read)** | PINs live in `/etc/asterisk/voicemail.conf` (not in GraphQL/MySQL user tables). |
| Set/change voicemail PIN | **GraphQL** (if supported) or **SSH/DB + reload** | GraphQL can set a new PIN during update, but cannot read existing PIN. |
| Pull latest call history (CDRs) | **MySQL (`asteriskcdrdb.cdr`)** | Our app already does this; GraphQL does not expose CDR on our system. |
| Download / upload recordings | **SSH/SFTP** | Our app uses this for playback + redaction overwrite. |
| Create IVRs / trunks / outbound routes | **MySQL (`asterisk`) + reload** | GraphQL coverage varies by module; DB is the “universal” layer FreePBX itself uses. |
| Real-time call control / events | **AMI** (and/or **ARI**) | Not a configuration API for FreePBX objects. |

---

## What we use in this app today

### GraphQL (FreePBX API module)
- Used for **Extensions management UI** (create/update/delete/list extensions).
- Implementation: `backend/src/services/freepbx-graphql.service.js`
- Routes/controllers: `backend/src/controllers/freepbx-extensions.controller.js`

### MySQL CDR
- Used for **call history ingestion** from `asteriskcdrdb.cdr`.
- Implementation: `backend/src/services/freepbx-cdr.service.js`
- Docs: `FREEPBX_CDR_INTEGRATION.md`

### SSH/SFTP
- Used for **recording download/upload**, folder stats, retention deletes, and (optionally) reading config files.
- Implementation: `backend/src/services/freepbx-ssh.service.js`
- Docs: `FREEPBX_SETTINGS.md`, `FREEPBX_SSH_MYSQL_MIGRATION.md`

---

## Interface 1 — FreePBX “API module” (OAuth2 + GraphQL)

### What it is
FreePBX includes an **API module** that exposes **OAuth2** and a **GraphQL endpoint** for provisioning/administrative operations. It is not guaranteed to cover every FreePBX module.

### How we authenticate (machine-to-machine)
We use the OAuth2 **client credentials** flow:

- **Token endpoint**: `https://<freepbx>/admin/api/api/token`
- **GraphQL endpoint**: `https://<freepbx>/admin/api/api/gql`
- **Scopes we currently use**: `gql:core` + `gql:framework`

Implementation detail (our code):
- `FreepbxGraphqlService.getToken()` caches tokens with a safety margin before expiry.

### What GraphQL can control (confirmed from introspection on our system)
From schema introspection against our FreePBX, the main exposed object domains were:

- **Core / Extensions**
  - Queries: `fetchAllExtensions`, `fetchExtension`
  - Mutations/payloads: `addExtension`, `updateExtension`, `deleteExtension`, `CreateRangeofExtension`
- **Core devices/users**
  - Mutations/payloads: `addCoreDevice`, `updateCoreDevice`, `deleteCoreDevice`, `addCoreUser`, `updateCoreUser`, `removeCoreUser`
- **Inbound routes / DIDs**
  - Mutations/payloads: `addInboundRoute`, `updateInboundRoute`, `removeInboundRoute`
- **System / modules**
  - Mutations/payloads include module operations (install/enable/disable/upgrade) and system operations like reload / fwconsole command execution (names differ by schema).

> Important: GraphQL “coverage” depends on installed modules and FreePBX version. Always verify against the live schema for the target system.

### What GraphQL cannot do (as observed/validated)
- **Voicemail PIN readback**: the GraphQL `coreuser.password` field exists, but FreePBX returns it as an empty string on our system.
- **CDR (call detail record) fetch**: no CDR query surface appeared in our introspection; our app uses MySQL for CDRs.
- **Many module objects** (often missing from GraphQL on typical installs): trunks, outbound routes, IVRs, queues, ring groups, etc. (This can vary, but it’s commonly incomplete.)

### Voicemail PIN gotcha (why GraphQL returns empty)
On our FreePBX:
- `coreuser.password` (GraphQL) returns empty
- `asterisk.users.password` (MySQL) is empty
- The actual voicemail PIN is stored in the Asterisk voicemail config file:
  - `/etc/asterisk/voicemail.conf`

Example lines (format):

```
[default]
200=12345,Display Name,,,<options>
```

The PIN is the first value after `=` (before the first comma).

### How to self-verify GraphQL capabilities on any FreePBX
Use GraphQL introspection:
- `__schema { types { name } }`
- `__type(name: "Query") { fields { name } }`
- `__type(name: "Mutation") { fields { name } }`

This is the fastest way to answer “what can this FreePBX instance do via GraphQL?”

### Operational note: intrusion detection bans
FreePBX can temporarily ban an IP (e.g., marked “(api)”) when it sees repeated API requests. When banned, behavior can look like partial/empty GraphQL responses or failed token requests.

**Mitigation**: whitelist the app server IP in FreePBX intrusion detection/firewall.

---

## Interface 2 — SSH (commands + filesystem)

### What it is
SSH gives you:
- **Filesystem access** (read/write recordings, read config files)
- **Command execution** (`fwconsole`, `asterisk -rx`, `mysql`, etc.)

### What it can control
With appropriate privileges, SSH can do **at least** what GraphQL can (because GraphQL ultimately triggers server-side config/database changes), and it can cover many things GraphQL doesn’t.

Common SSH use cases in our app today:
- SFTP read/write recordings under `/var/spool/asterisk/monitor`
- Server-side folder stats and retention deletion (using `find`, `du`, etc.)

Additional SSH-only use cases we validated as possible:
- Read voicemail PINs from `/etc/asterisk/voicemail.conf`
- Run reload/apply changes (e.g., `fwconsole reload`) when provisioning via DB
- Read system logs/configuration for diagnostics

### Security & correctness notes
- SSH is powerful: treat it as **high-trust** access.
- Prefer **least-privilege** users and SSH keys.
- If implementing new SSH exec endpoints: always use robust escaping/sanitization to avoid command injection.

---

## Interface 3 — MySQL (FreePBX config DB + CDR DB)

### CDR database (historical call records)
- Database: typically `asteriskcdrdb`
- Table: `cdr`
- Best interface for: “pull latest calls”, “filter recent calls”, analytics.
- Our implementation: `backend/src/services/freepbx-cdr.service.js`

### FreePBX configuration database (provisioning objects)
- Database: typically `asterisk`
- Stores module configuration across many tables (examples often include `ivr_details` / `ivr_entries`, `trunks`, `outbound_routes`, etc.)
- This is effectively the “universal” layer, because **FreePBX GUI writes to this DB** and then triggers config generation/reload.

### Voicemail storage (important nuance)
The voicemail PINs may not be in MySQL tables depending on configuration. On our system they live in:
- `/etc/asterisk/voicemail.conf`

So “voicemail” is a **file-based config** concern as much as a “DB” concern.

---

## Supporting interfaces (telephony runtime, not configuration)

### AMI (Asterisk Manager Interface)
Best for:
- real-time events, originate calls, queue status, channel state, etc.

### ARI (Asterisk REST Interface)
Best for:
- building custom call apps/IVRs where *your application* controls the call flow directly.

Important limitation:
- AMI/ARI do **not** directly “create FreePBX objects” (trunks/routes/IVRs as FreePBX config objects). They operate at the Asterisk runtime layer.

---

## Recommended integration strategy (practical)

1. Use **GraphQL** where it’s strong (extensions/core objects) for safer “supported” provisioning.
2. Use **MySQL (CDR)** for call history ingestion (already implemented).
3. Use **SSH** for:
   - recordings file operations (already implemented)
   - file-only gaps (voicemail PIN read) and server-side apply/reload when needed
4. Only add **AMI/ARI** if/when you need real-time call control or event streams beyond CDR polling.

---

## External documentation (useful starting points)

- Sangoma docs (API module overview): `https://sangomakb.atlassian.net/wiki/spaces/PG/pages/24182986/PBX+GUI+-+API`
- FreePBX PBX API overview: `https://sangomakb.atlassian.net/wiki/spaces/FP/pages/10289746/PBX+API`
- OAuth2 details: `https://sangomakb.atlassian.net/wiki/spaces/FP/pages/10519110/Authentication+OAuth+2.0`
- GraphQL PBX APIs reference: `https://wiki.freepbx.org/display/FPG/GraphQL+PBX+APIs+Documentation`

