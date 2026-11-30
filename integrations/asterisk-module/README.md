# Asterisk Module (box-side) — placeholder

This directory is reserved for **Asterisk server-side** tooling that gets deployed **onto
the Asterisk box** (not the wisecall backend). It mirrors the role of
`../freepbx-module/` for FreePBX.

Nothing here is imported or run by the wisecall backend at runtime — the backend's Asterisk
**integration** code lives in `backend/src/pbx/asterisk/` (controllers, routes, models,
services, DB pool, migrations).

## Intended contents (future)
- ARI connector / event bridge deployed to the Asterisk host
- Provisioning & bootstrap scripts (install, TLS, security hardening)
- Packaged artifacts / version profiles for the box

Currently empty by design; populated when we start building Asterisk box-side automation.
