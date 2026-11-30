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

log "Install + configure fail2ban (sshd via systemd journal; asterisk via log file)"
apt-get update -y
apt-get install -y fail2ban
mkdir -p /var/log/asterisk
touch /var/log/asterisk/messages
# On Debian 12 the default sshd jail points at /var/log/auth.log (absent) and aborts
# fail2ban entirely; force the systemd journal backend.
cat > /etc/fail2ban/jail.local <<EOF
[DEFAULT]
allowipv6 = auto

[sshd]
enabled = true
backend = systemd

[asterisk]
enabled  = true
filter   = asterisk
logpath  = /var/log/asterisk/messages
maxretry = 5
findtime = 600
bantime  = 3600
port     = 5060,5061
EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban || service fail2ban restart || true

log "Final reload (applies manager.conf + ari.conf + http.conf)"
asterisk -rx "core reload" >/dev/null 2>&1 || true
sleep 2
log "manager/ARI status:"
asterisk -rx "manager show settings" 2>&1 | grep -iE "enabled|bind" | head -3 || true
log "Security hardening complete"
