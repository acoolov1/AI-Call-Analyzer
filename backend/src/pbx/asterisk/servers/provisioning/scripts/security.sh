#!/usr/bin/env bash
#
# wisecall Asterisk security hardening — AMI/ARI auth + lockdown + fail2ban.
#
# The box is internet-facing for SIP/RTP/WSS, but the AMI (5038) and ARI (8088) control
# planes must only be reachable by wisecall. Because the wisecall backend runs on a
# SEPARATE server, these listeners bind on all interfaces (0.0.0.0) but are locked down
# by (a) AMI permit/deny ACL and (b) a host firewall that allows only localhost + the
# wisecall control IP and DROPs everything else. WSS (8089) stays open (phones connect).
#
# This procedure was validated end-to-end: AMI login and ARI /asterisk/info both succeed
# from the wisecall box and are blocked elsewhere.
#
# Templated placeholders substituted by the orchestrator:
#   __ASTERISK_ETC__   e.g. /etc/asterisk
#   __RUN_USER__       e.g. asterisk
#   __WISECALL_IP__    wisecall control-plane public IP (may be empty)
#   __AMI_USERNAME__   AMI manager username
#   __AMI_SECRET__     AMI manager secret
#   __ARI_USERNAME__   ARI user
#   __ARI_PASSWORD__   ARI password
#   __RTP_START__      RTP media range start (e.g. 10000)
#   __RTP_END__        RTP media range end (e.g. 20000)
#
set -euo pipefail

ASTERISK_ETC="__ASTERISK_ETC__"
RUN_USER="__RUN_USER__"
WISECALL_IP="__WISECALL_IP__"
AMI_USERNAME="__AMI_USERNAME__"
AMI_SECRET="__AMI_SECRET__"
ARI_USERNAME="__ARI_USERNAME__"
ARI_PASSWORD="__ARI_PASSWORD__"
RTP_START="__RTP_START__"
RTP_END="__RTP_END__"

log() { echo "[security] $*"; }
export DEBIAN_FRONTEND=noninteractive

# AMI permit list: always localhost; add the wisecall IP when provided.
PERMITS="permit=127.0.0.1/255.255.255.255"
[ -n "${WISECALL_IP}" ] && PERMITS="${PERMITS}
permit=${WISECALL_IP}/255.255.255.255"

log "AMI manager config (bind loopback-only; reached via encrypted SSH tunnel)"
cat > "${ASTERISK_ETC}/manager.conf" <<EOF
; Managed by wisecall. AMI binds to 127.0.0.1 only and is reached from wisecall over
; an SSH-forwarded channel (AMI is plaintext, so it must never listen on a public
; interface). ACL stays localhost + wisecall as defense-in-depth.
[general]
enabled = yes
port = 5038
bindaddr = 127.0.0.1

[${AMI_USERNAME}]
secret = ${AMI_SECRET}
deny=0.0.0.0/0.0.0.0
${PERMITS}
read = system,call,log,verbose,command,agent,user,config,dtmf,reporting,cdr,dialplan
write = system,call,command,agent,user,config,originate,reporting
EOF

log "ARI user config"
cat > "${ASTERISK_ETC}/ari.conf" <<EOF
; Managed by wisecall. ARI auth; network access restricted by host firewall.
[general]
enabled = yes
pretty = yes
allowed_origins = *

[${ARI_USERNAME}]
type = user
password = ${ARI_PASSWORD}
EOF

chown "${RUN_USER}:${RUN_USER}" "${ASTERISK_ETC}/manager.conf" "${ASTERISK_ETC}/ari.conf" || true

log "Host firewall (ufw): persistent default-deny + whole-server wisecall whitelist"
# NOTE: ufw rules persist across reboots (unlike raw iptables, which were lost on every
# reboot and silently closed AMI 5038 / ARI 8088 to wisecall). AMI/ARI are never opened
# explicitly here, so ufw's default-deny keeps them reachable ONLY from localhost and the
# whitelisted wisecall control plane below.
command -v ufw >/dev/null 2>&1 || { apt-get update -y; apt-get install -y ufw; }
ufw default deny incoming
ufw default allow outgoing
ufw allow in on lo
if [ -n "${WISECALL_IP}" ]; then
  # Whole-server whitelist for the wisecall control plane (covers SSH 22, AMI 5038,
  # ARI 8088 and anything else wisecall needs). SSH is thereby locked to wisecall only.
  ufw allow from "${WISECALL_IP}" comment 'wisecall control plane (all ports)'
else
  # Safety fallback when no wisecall IP is configured: keep SSH reachable so the box is
  # not locked out. AMI/ARI stay closed to the internet via the default-deny policy.
  ufw allow 22/tcp comment 'ssh (fallback: no wisecall ip)'
fi
# HTTP (port 80) — only used by Let's Encrypt HTTP-01 challenges (certbot --standalone)
# at cert issue/renewal time. Nothing listens here otherwise.
ufw allow 80/tcp comment 'acme http-01 (lets encrypt)'
# Public voice ports — phones connect directly to these from the internet.
ufw allow 5060/udp comment 'sip udp'
ufw allow 5061/tcp comment 'sip tls'
ufw allow 8089/tcp comment 'wss / webrtc'
ufw allow "${RTP_START}:${RTP_END}/udp" comment 'rtp media'
ufw --force enable
log "ufw status:"; ufw status verbose | sed 's/^/  /' || true

log "Install + configure fail2ban (sshd via systemd journal; asterisk via dedicated log)"
apt-get update -y
apt-get install -y fail2ban

# --- Dedicated Asterisk security log for fail2ban --------------------------------------
# Instead of parsing the giant messages/full log, use a compact channel named "fail2ban"
# carrying ONLY the levels the asterisk filter needs: notice (SIP probe / toll-fraud
# NOTICEs like "No matching endpoint found") + security (PJSIP auth SecurityEvents). This
# mirrors a standard approach and keeps the file small and purpose-built.
LOGGER_CONF="${ASTERISK_ETC}/logger.conf"
[ -f "$LOGGER_CONF" ] || printf '[general]\n[logfiles]\nconsole => notice,warning,error\nmessages.log => notice,warning,error\n' > "$LOGGER_CONF"
if ! grep -qE '^[[:space:]]*fail2ban[[:space:]]*=>' "$LOGGER_CONF"; then
  grep -qE '^\[logfiles\]' "$LOGGER_CONF" || printf '\n[logfiles]\n' >> "$LOGGER_CONF"
  # Insert right after the [logfiles] header so the channel always lands in-section,
  # regardless of what other sections may follow.
  sed -i '/^\[logfiles\]/a fail2ban => notice,warning,security' "$LOGGER_CONF"
fi
mkdir -p /var/log/asterisk
touch /var/log/asterisk/fail2ban
chown "${RUN_USER}:${RUN_USER}" /var/log/asterisk/fail2ban 2>/dev/null || true
asterisk -rx "logger reload" >/dev/null 2>&1 || true

# --- Keep the fail2ban log small (rotate hard; long history is not needed) --------------
# fail2ban only ever tails the live file, so we don't need to retain much. Rotate daily or
# at 10M, keep 3 compressed generations (~30MB retained worst-case). copytruncate avoids
# needing Asterisk to reopen the file.
cat > /etc/logrotate.d/asterisk-fail2ban <<EOF
/var/log/asterisk/fail2ban {
    daily
    rotate 3
    maxsize 10M
    missingok
    notifempty
    compress
    copytruncate
    su ${RUN_USER} ${RUN_USER}
}
EOF

# --- Cap the general Asterisk logs (source-compiled Asterisk ships NO logrotate) --------
# Without this, messages.log (and the optional wisecall-debug.log) grow unbounded until
# someone runs `logger rotate` by hand. This managed drop-in is the SAME file the server
# Logs section reads/writes, so provisioned and UI-adjusted boxes converge. fail2ban is
# intentionally excluded here (it has its own stanza above). copytruncate + su make it work
# on both apt and source installs regardless of Asterisk's internal rotatestrategy.
cat > /etc/logrotate.d/asterisk <<EOF
# Managed by wisecall. Do not edit by hand (adjust via the server Logs section).
/var/log/asterisk/messages.log
/var/log/asterisk/wisecall-debug.log
{
    size 100M
    rotate 10
    missingok
    notifempty
    compress
    delaycompress
    copytruncate
    su ${RUN_USER} ${RUN_USER}
}
EOF

# --- Jails ------------------------------------------------------------------------------
# On Debian the default sshd jail points at /var/log/auth.log (absent) and can abort
# fail2ban; force the systemd journal backend for ssh. Asterisk reads the dedicated log.
#
# Seed the asterisk jail's ignoreip with localhost + the wisecall control IP so fail2ban can
# never ban the control plane. Operators add more trusted IPs from the UI, which layers them
# into /etc/fail2ban/jail.d/wisecall-asterisk.local (read AFTER jail.local, so it wins).
F2B_IGNOREIP="127.0.0.1/8 ::1"
[ -n "${WISECALL_IP}" ] && F2B_IGNOREIP="${F2B_IGNOREIP} ${WISECALL_IP}"
cat > /etc/fail2ban/jail.local <<EOF
[DEFAULT]
allowipv6 = auto

[sshd]
enabled = true
backend = systemd

[asterisk]
enabled  = true
backend  = auto
filter   = asterisk
logpath  = /var/log/asterisk/fail2ban
maxretry = 5
findtime = 600
bantime  = 3600
port     = 5060,5061
ignoreip = ${F2B_IGNOREIP}
EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban || service fail2ban restart || true

log "Final reload (applies manager.conf + ari.conf + http.conf)"
asterisk -rx "core reload" >/dev/null 2>&1 || true
sleep 2
log "manager/ARI status:"
asterisk -rx "manager show settings" 2>&1 | grep -iE "enabled|bind" | head -3 || true
log "Security hardening complete"
