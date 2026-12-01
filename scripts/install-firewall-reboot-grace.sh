#!/usr/bin/env bash
#
# Install the WiseCall "SSH reboot grace window" — a lockout-recovery safety net for the
# host firewall (ufw). On EVERY boot it temporarily opens SSH (22/tcp) to any IP for 3
# minutes, then automatically reverts to the normal IP-restricted SSH rules.
#
# Why: the Firewall card (Settings > System Monitor) lets a super-admin edit ufw. If a bad
# change ever cut off SSH, you can reboot the box from your VPS provider's console/panel
# (no SSH needed) and get a 3-minute window to log in and fix it.
#
# This is OS-level state (systemd units under /etc/systemd/system), not tracked by the app's
# git history, so this script documents + reproduces exactly what is installed on the server.
# Idempotent: safe to re-run. Requires sudo.
#
# Usage:  sudo bash scripts/install-firewall-reboot-grace.sh
set -euo pipefail

UFW_BIN="/usr/sbin/ufw"
GRACE_SECONDS=180

echo "Installing WiseCall SSH reboot-grace units (window: ${GRACE_SECONDS}s)…"

cat >/etc/systemd/system/wisecall-ssh-grace.service <<EOF
[Unit]
Description=WiseCall: open SSH (22/tcp) briefly after boot for lockout recovery
After=ufw.service network-online.target
Wants=ufw.service

[Service]
Type=oneshot
# Temporarily allow SSH from anywhere at boot; the companion timer closes it after the window.
ExecStart=${UFW_BIN} allow 22/tcp

[Install]
WantedBy=multi-user.target
EOF

cat >/etc/systemd/system/wisecall-ssh-grace-close.service <<EOF
[Unit]
Description=WiseCall: close the post-boot SSH grace window (revert to IP-restricted SSH)

[Service]
Type=oneshot
# Leading '-' so an already-absent rule doesn't mark the unit failed (idempotent intent).
ExecStart=-${UFW_BIN} delete allow 22/tcp
EOF

cat >/etc/systemd/system/wisecall-ssh-grace-close.timer <<EOF
[Unit]
Description=WiseCall: close SSH grace window ${GRACE_SECONDS}s after boot

[Timer]
OnBootSec=${GRACE_SECONDS}
AccuracySec=1s
Unit=wisecall-ssh-grace-close.service

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable wisecall-ssh-grace.service wisecall-ssh-grace-close.timer

echo "Done. Enabled:"
systemctl is-enabled wisecall-ssh-grace.service wisecall-ssh-grace-close.timer
echo "The grace window applies on the NEXT reboot (and every reboot thereafter)."
