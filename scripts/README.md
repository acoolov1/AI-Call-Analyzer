# Scripts

Ops scripts that are run by hand; not part of the running app.

- `fresh-asterisk-build.sh` – builds a new Asterisk server.
- `install-firewall-reboot-grace.sh` – installs the SSH lockout safety net: on every boot, SSH is open to any IP for 3 minutes, then the normal IP-restricted rules return.

Later: one-command deploy, database backup/restore, onboarding a tenant onto a server.
