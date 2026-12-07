# Scripts

Ops scripts that are run by hand; not part of the running app.

- `fresh-asterisk-build.sh` – builds a new Asterisk server.
- `install-firewall-reboot-grace.sh` – installs the SSH lockout safety net: on every boot, SSH is open to any IP for 3 minutes, then the normal IP-restricted rules return.
- `verify.mjs` – live regression check of the running app (pm2, public URLs, the Asterisk and admin APIs, live server health, record counts). `--save` records the baseline counts.
- `asterisk-config-snapshot.mjs` – renders every tenant's Asterisk config locally (never pushes to a server) and compares it to a saved baseline. `--save` records the baseline.

Both keep their baselines outside the repo in `~/.wisecall-snapshots` (the rendered config contains SIP secrets).

Later: one-command deploy, database backup/restore, onboarding a tenant onto a server.
