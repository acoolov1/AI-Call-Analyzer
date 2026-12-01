# WiseCall

_WiseCall is a multi-tenant phone-system platform with two telephony stacks — the original
**FreePBX** integration and the new **native Asterisk** stack — plus **Interactions** (AI
analytics on recorded calls). This README is the north star for the **Asterisk** direction —
read it first._

> **Maintenance rule:** any direction- or model-level decision we make must be recorded
> here, so the project stays consistent and organized. When direction changes, update
> this file (and bump the _Last updated_ date). Keep it to direction + conventions —
> implementation detail lives in the code and its comments.

## Two telephony stacks (both must keep working for now)
- **FreePBX integration (original):** wisecall manages a **separate, dedicated FreePBX
  instance per account** (one FreePBX box per customer), driven via GraphQL + SSH using
  per-account connection settings. Its data lives in the `core`/`freepbx` schemas, and it
  also provides **Interactions** (AI analytics on recorded calls). In
  production — do not break it, and do not touch the FreePBX path while building here.
- **Native Asterisk (new):** wisecall provisions and controls Asterisk
  directly, with a separate UI and its own `asterisk` schema (shared `wisecall` DB).
  The two stacks are independent; a tenant uses one or the other.

**Account selector (bottom-left dropdown):** sets the active context for the whole UI.
In the **FreePBX** stack it selects that account's **FreePBX instance**; in the
**Asterisk** stack it selects the account's **tenant**. Every menu item then operates on
the selected account accordingly.

## Guiding principle
Keep our structure — folders, file layout, config files, and database schema/naming — as
close as possible to how **FreePBX 17** and **VitalPBX** do it, so those proven systems
stay our reliable reference. Default to mirroring their conventions rather than inventing
our own; deviate only for a clear reason, and note the deviation here.

The specifics below follow from that: **VitalPBX** for the extension↔device model and
prefix-based multi-tenancy; **FreePBX** for the user/device split and flat-file + reload
config style.

## Platform baseline (host OS)
We run the Asterisk fleet on **Debian 12 "bookworm"** — deliberately the **same base OS as
FreePBX 17**. This is a direct corollary of the guiding principle: matching their platform
(the `6.1` LTS kernel line, library versions, Asterisk/PJSIP build expectations, system
paths, and apt/deb packaging) means FreePBX's code and config map **1:1** onto our boxes,
with no "works on theirs, differs on ours" drift while we build.
- **Stay on bookworm for now.** It has full Debian support + LTS through ~2028 — ample for
  this development phase.
- **Track `bookworm-security`.** Apply kernel/security patches promptly. _(Note: the
  `6.1.0-55` / `6.1.192-1` kernel shipped a critical ext4 mballoc regression — NULL deref in
  `ext4_mb_load_buddy`, wedged `jbd2`, disk-write freeze with the box still pingable — fixed
  in `6.1.0-57` / `6.1.192-3`. Use `6.1.0-57` or newer; keep boxes on the patched kernel.
  This matches what the live FreePBX 17 boxes run.)_
- **When we upgrade:** follow FreePBX's base, don't get ahead of it. We move to a newer
  Debian LTS when **either** Sangoma ships a FreePBX release on a newer Debian, **or** our
  app is production-ready and we choose to upgrade on our own schedule. Until then, parity
  with FreePBX 17 wins.

## Object / device model (VitalPBX-style)
- An **extension** is the user/identity; it owns **one or more devices** (PJSIP endpoints).
- A desk phone and a WebRTC browser phone register as **separate devices under the SAME
  extension** and ring together — VitalPBX's model.
- This deliberately differs from FreePBX 17, which creates a **separate dedicated `99xx`
  WebRTC extension** paired to the desk extension and filters it in the UI.
- We keep FreePBX's user↔device table **split** (separate rows) only as the schema that
  enables the above. (Today the generator is 1:1; the schema already supports 1→N.)
- Each extension carries a FreePBX-style **`type`** (`user` / `department` / `common_area`
  / `room`) and, for `user` types, an **`assigned_user_id`** (a loose ref to a core
  app user — same no-cross-DB-FK rule as `account_id`; the SAME "assigned user" concept as
  the FreePBX `user_extensions` link, not a new "owner" notion). These two columns (migration
  `008`; `009` renamed the original `owner_user_id` → `assigned_user_id`) are purely for the
  wisecall UI: `type` drives type grouping + per-type permissions; `assigned_user_id` ties a
  user's extension to them (per-user webphone + access) and its full name auto-syncs as the
  display name. Shared types (room/department/common_area) have no assigned user. The
  dropdown is sourced from the account's members (same as FreePBX); FreePBX users will be
  replicated into the local Asterisk DB when the Asterisk Users page is built. **No separate
  UI table** — just these columns on `asterisk.extensions`.

## Multi-tenancy (VitalPBX-style prefix, across a fleet)
- Tenants run on a **fleet of shared Asterisk servers** (`asterisk.servers`), each one
  multi-tenant with a `max_tenants` capacity. A new tenant is placed on the least-loaded
  online server with capacity (`servers/placement.service.js`).
- Within a server, every object is **globally prefixed** `t<code>-<ext>` (e.g. `t1003-500`),
  and each tenant has domain `t<code>.pbx.wisecall.co` (wildcard DNS → the box).
- Asterisk data is separate from FreePBX: its own `asterisk` schema (shared `wisecall` DB).
- _(Contrast with FreePBX: there it's one dedicated instance per account; here many
  tenants share each server.)_

## Config model (FreePBX-style: files + reload)
- The **DB is the source of truth**; config files are derived from it.
- Apply = generate per-tenant PJSIP/dialplan/voicemail files → push via SFTP → wire the
  include chain → `reload`. NOT Asterisk Realtime (ARA).

## Control planes (how wisecall talks to a box)
- **SSH** — provisioning + config file push (SFTP) + reloads.
- **AMI** — live status/registration. Bound to loopback on the box; reached over an
  **SSH tunnel** (never exposed in cleartext).
- **ARI** — REST calls. Served over **TLS (8089)** with a real Let's Encrypt cert;
  the plaintext HTTP listener (8088) is loopback-only.
- Firewall (ufw): default-deny; wisecall IP whole-server whitelisted; SIP/WSS/RTP public
  for phones; AMI/ARI never public.

## Presence (online/offline)
- Registration status via AMI `PJSIPShowContacts`. Known extensions **default to offline**
  and flip to **online** only on a reachable contact (FreePBX semantics). "Unknown" only
  when AMI itself is unreachable.
- **UI:** the promoted Extensions page shows **one indicator per device** (not a single
  per-extension badge): a small dot (**wisecall purple online / gray offline**) for SIP
  devices and the **globe icon** for the browser webphone device. No inline status text;
  hover reveals the prefixed identity, e.g. `t1003-500 · Online · 32ms · primary`.

## Provisioning
- **One-button Provision:** installs Asterisk 22 (**built from source**), hardens (AMI/ARI
  binding + firewall), lays down the wisecall config tree, sets up TLS/WSS.
- **One-button Let's Encrypt:** HTTP-01 for a node FQDN (`node1.pbx.wisecall.co`) → trusted
  cert for ARI + WSS; auto-renew via certbot + deploy hook.

## Operating model (two surfaces)
- **Fleet management** (register / provision / TLS / health) is super-admin only —
  permission `asterisk_servers.manage` (Servers page).
- **Per-account telephony:** the **tenant connection** (connect/disconnect, Asterisk
  Integration page) is gated by `asterisk_integration.view` / `.edit`. **Extensions** are
  gated exactly like the FreePBX side — base `extensions.view` / `.edit` / `.delete` **plus**
  per-type keys `extensions.{users,departments,common_area,rooms}.<action>`, enforced in the
  controller (routes carry no stale `asterisk_integration` gate). Per-user webphone
  (`/webphone/me`, `/webphone/my-credentials`) is auth-only, like FreePBX.

## Extensions page (promoted to the main menu)
- The top-left **Extensions** page is split by `accounts.pbx_platform`: FreePBX accounts
  keep the existing page unchanged; `asterisk` accounts get the Asterisk-backed view
  (`frontend/app/(dashboard)/extensions/AsteriskExtensionsView.tsx`), branched by a thin
  wrapper in `page.tsx` so only the chosen view's hooks run. Platform is read from the
  current-user payload (`pbxPlatform`) — no admin-gated call.
- **Same UX as FreePBX:** group by type, per-type permission gating, create/edit/delete
  modal; device management (reveal/regenerate/add/remove SIP devices) lives in the Edit
  modal (VitalPBX multi-device). **Webphone Launch is NOT per-row** — it's the per-user
  top-left sidebar launcher (owner-resolved), identical to FreePBX.

## Scope guardrails (current phase)
- **Account delete deprovisions the tenant.** Deleting a wisecall account tears down its
  Asterisk tenant first (on-box config best-effort + local `asterisk.tenants` row) before the
  `core.accounts` row is removed. `asterisk.tenants.account_id` has a FK to `core.accounts`
  (`ON DELETE RESTRICT`, migration `010`), so a live tenant can never be orphaned by a delete.
- Do not wire account-creation/provider selection to this yet.
- Keep the schemas (`core` vs `asterisk`) fully separate.
- No secrets (IPs, keys, passwords) committed in this repo.

## Devices per extension (VitalPBX multi-device)
- One extension → N devices; each device is its own PJSIP endpoint/AOR/auth with its own
  `sip_username` + secret and its own `max_contacts=1` (one registration per device).
  Dialing the extension rings all ring-enabled devices via the `Dial` fan-out. Putting two
  phones on the SAME device credentials makes them fight for the single slot — use two
  devices instead.
- Naming: base/primary device = `<tag>-<ext>` (created with the extension); webphone =
  `<tag>-<ext>-wp`; additional SIP devices = `<tag>-<ext>-1`, `-2`, … (auto-numbered).
- API (per extension): `POST /extensions/:id/devices` (add; auto-generates username+secret,
  optional custom secret, per-device `transport` udp/tcp/tls/Auto, inherits codecs),
  `DELETE /extensions/:id/devices/:deviceId` (primary device is protected — delete the
  extension instead), and per-device `GET …/secret` / `POST …/regenerate-secret`. No new
  tables: all of this uses the existing `asterisk.devices` rows.

## Webphone (WebRTC, per-device)
- The browser phone is just one such device (`sip_username = <base>-wp`, `webrtc=yes`,
  `transport-wss`); "Enable webphone" ensures it. **Launch** is the per-user **top-left
  sidebar** button (owner-resolved via `/webphone/me` → dialer `/webphone?src=asterisk`,
  which fetches `/webphone/my-credentials`), parity with FreePBX. The per-extension
  `/webphone?src=asterisk&extId=<id>` admin/test launch still exists but is not in the UI.
- **Codec note (FreePBX model):** devices default to **`ulaw,alaw,gsm,g726,g722`** — no
  opus. This mirrors the live FreePBX 17 (Stay Inn) and FreePBX 16 (Connex) boxes, where
  per-extension `allow` is empty and endpoints inherit exactly these. All five are
  **built-in** Asterisk codecs, so every pairing bridges/transcodes with **no `codec_opus`
  required**. The WebRTC browser offers opus + G711/G722, so it negotiates **G722 (HD)** or
  **ulaw** against this list — exactly how FreePBX webphones fall back. Don't put `opus` in
  the list unless `codec_opus` is installed on the box (as FreePBX 17 does); offering opus
  without the module breaks any mixed opus↔ulaw call ("Unable to find a codec translation
  path (opus)->(ulaw)").

## Transports (FreePBX model)
- The box runs four shared PJSIP transports (provisioned by `tls.sh`): `transport-udp`
  (5060), `transport-tcp` (5060), `transport-tls` (5061), `transport-wss` (8089). **UDP and
  plain TCP share one port; TLS needs its own** (a socket can't serve plain TCP + TLS).
  Ports are **per-box** (FreePBX default, overridable via the `SIP_*_PORT` provisioning
  tokens / server record), never per-extension.
- **Per-extension transport** is a choice of `udp` / `tcp` / `tls`, or empty = **Auto**
  (Asterisk honors whatever transport the device registered with). Stored on the device
  row (`transport` short token); the generator maps it to the transport object name. WebRTC
  devices are **always** `transport-wss`.
- Why it matters: registering over **TCP/TLS keeps a persistent connection** → a direct,
  reachable contact. Over UDP, some clients (e.g. Bria) register a **Counterpath push-proxy**
  contact that 404s inbound INVITEs, so the phone never rings. Auto/TCP/TLS fixes that.

## Trunks (external SIP provider lines; FreePBX/VitalPBX model)
- Source of truth = `asterisk.trunks` (one clean typed row per trunk, tenant-scoped, name
  unique per tenant; `auth_password` encrypted). Mirrors FreePBX's trunk object model but
  as typed columns (not FreePBX's `pjsip` key/value EAV), consistent with our extensions.
- The generator (`trunks/trunk.generator.js`) turns each row into the PJSIP objects FreePBX
  writes, named globally `<tag>-<name>` (e.g. `t1003-sip.us`):
  - **endpoint** (context `<prefix>from-trunk`, codecs, `direct_media=no`, `rtp_symmetric`,
    `force_rport`, `rewrite_contact`, `dtmf_mode=auto`, `send_connected_line=no`),
  - **aor** (`contact=sip:<server>:<port>`, qualify),
  - **auth** + endpoint `outbound_auth` (credentials trunks only),
  - **identify** `match=<host>` (IP-based trunks only),
  - **registration** (only when `auth_mode=userpass` + `register=send`).
- Only fields that DIFFER from Asterisk's own PJSIP defaults are emitted (verified against
  the live FreePBX 17 sip.us trunk); Asterisk-default fields (`t38_*`, `fax_detect`,
  `user_eq_phone`, `rtp_keepalive`, `language`, …) are omitted — same "small UI, baked
  defaults" approach as extensions. Two auth styles: **IP** (identify/match, no auth) and
  **userpass** (auth + optional send-registration).
- Files: `<tag>/pjsip.trunks.conf` + `<tag>/extensions.trunks.conf` (the `from-trunk`
  landing context — Inbound Routes will add DIDs to the same context later). Both are in
  the include chain (`apply.service.js`). Apply/reload via `trunks/trunk.service.js`.
- API: `GET/POST /integrations/asterisk/trunks`, `PATCH/DELETE /trunks/:id`,
  `GET /trunks/:id/secret`, `GET /trunks/status` (AOR qualify reachability over AMI).

## Deferred / roadmap
- **Outbound Routes** (dial-pattern → trunk priority) and **Inbound Routes** (DID →
  destination) — the next pieces needed to actually place/receive external calls.
- Optional: install `codec_opus` fleet-wide (as FreePBX 17 has) to offer opus on webphones;
  not required — the FreePBX default codec set (G711/G722) already works end-to-end.
- Full devices CRUD UI + **Devices page** (physical-phone provisioning, Yealink/ATA) for
  Asterisk accounts — next milestone; desk+webphone CID pairing; SIP-TLS + SRTP for desk
  phones. (NB: FreePBX "device" = a physical phone to provision; our `asterisk.devices` =
  SIP-endpoint credentials — reconcile the two meanings when building that page.)
- Phone auto-provisioning; promote the **Trunks** page into the main menu too.

## Key code locations
_Backend paths are under `backend/src/pbx/asterisk/`; frontend paths are from the repo root._
- Servers / provisioning: `servers/` · Tenants: `tenant/` · Extensions + devices: `extensions/`
- Trunks: `trunks/` (model + generator + service) · Controller: `controllers/trunks.controller.js`
- Connections (ssh / ami / ari): `connection/` · Config apply + include chain: `apply.service.js`
- Version profiles: `version-profiles/` · DB pool: `db.js` · DB migrations: `migrations/` · Setup/seed scripts: `scripts/`
- Frontend: main **Extensions** page `frontend/app/(dashboard)/extensions/` (platform
  wrapper `page.tsx` → `AsteriskExtensionsView.tsx`); admin Asterisk Integration + trunks:
  `frontend/app/(dashboard)/settings/asterisk/`

_Last updated: 2026-11-29 (Extensions promoted to the main menu for Asterisk accounts: migration `008` adds `type` + `assigned_user_id` (`009` renames the original `owner_user_id`); per-type permissions `extensions.*` (parity with FreePBX, controller-enforced); FreePBX-parity edit modal — Assigned User → display-name sync, Password with reveal/Generate, VM-to-email, read-only Devices list; per-device presence dots/globe; per-user top-left webphone launcher via `/webphone/me` + `/webphone/my-credentials`; FreePBX Extensions page untouched)_
_Previously: Platform baseline — staying on Debian 12 bookworm for FreePBX 17 parity while building; upgrade to a newer Debian LTS once FreePBX moves or the app is production-ready (6.1.0-55 ext4 freeze regression, fixed in 6.1.0-57). Trunks — FreePBX/VitalPBX trunk model (asterisk_trunks + PJSIP generator, IP & userpass/register auth)_
