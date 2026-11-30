#!/usr/bin/env bash
#
# wisecall Asterisk TLS + transports + HTTP server.
#
# - RTP media port range.
# - PJSIP transports: UDP (5060), TLS (5061), WSS (8089 — served by the HTTP server).
# - HTTP server: plain HTTP for ARI on 8088, TLS for WebRTC/WSS on 8089.
#
# IMPORTANT (validated): PJSIP ws/wss does NOT open its own socket — WSS is served by
# the built-in HTTP server's TLS listener. So WSS requires http.conf `tlsenable=yes`
# with a cert; a standalone pjsip wss bind is not enough. Applying http.conf also needs
# a `core reload`, not just a module reload.
#
# Wildcard TLS: a real *.<base_domain> cert needs ACME DNS-01 (can't be fully scripted
# without DNS API creds), so this installs a self-signed placeholder if no Let's Encrypt
# wildcard is present. Transports/WSS come up; swap in the real cert later.
#
# Templated placeholders substituted by the orchestrator:
#   __ASTERISK_ETC__   e.g. /etc/asterisk
#   __RUN_USER__       e.g. asterisk
#   __BASE_DOMAIN__    e.g. pbx.wisecall.co   (cert is for *.<BASE_DOMAIN>)
#   __RTP_START__      e.g. 10000
#   __RTP_END__        e.g. 20000
#   __SIP_UDP_PORT__   e.g. 5060   (FreePBX default; UDP + plain TCP share one port)
#   __SIP_TCP_PORT__   e.g. 5060
#   __SIP_TLS_PORT__   e.g. 5061   (FreePBX default; TLS needs its own port vs plain TCP)
#   __SIP_WSS_PORT__   e.g. 8089   (WebRTC; served by the HTTP TLS listener)
#
set -euo pipefail

ASTERISK_ETC="__ASTERISK_ETC__"
RUN_USER="__RUN_USER__"
BASE_DOMAIN="__BASE_DOMAIN__"
RTP_START="__RTP_START__"
RTP_END="__RTP_END__"
# FreePBX-default SIP transport ports. UDP and plain TCP conventionally share one port
# (5060); TLS requires its own port (5061) because one socket can't serve both plain TCP
# and TLS. If a token wasn't substituted (or is empty), fall back to the FreePBX default.
SIP_UDP_PORT="__SIP_UDP_PORT__"; case "$SIP_UDP_PORT" in ""|__*__) SIP_UDP_PORT=5060 ;; esac
SIP_TCP_PORT="__SIP_TCP_PORT__"; case "$SIP_TCP_PORT" in ""|__*__) SIP_TCP_PORT=5060 ;; esac
SIP_TLS_PORT="__SIP_TLS_PORT__"; case "$SIP_TLS_PORT" in ""|__*__) SIP_TLS_PORT=5061 ;; esac
SIP_WSS_PORT="__SIP_WSS_PORT__"; case "$SIP_WSS_PORT" in ""|__*__) SIP_WSS_PORT=8089 ;; esac

log() { echo "[tls] $*"; }
export DEBIAN_FRONTEND=noninteractive

KEYDIR="${ASTERISK_ETC}/keys"
KEY_PATH="${KEYDIR}/wildcard.key"
CRT_PATH="${KEYDIR}/wildcard.crt"
LE_DIR="/etc/letsencrypt/live/${BASE_DOMAIN}"

mkdir -p "${KEYDIR}" "${ASTERISK_ETC}/wisecall/includes"

if [ -f "${LE_DIR}/privkey.pem" ] && [ -f "${LE_DIR}/fullchain.pem" ]; then
  log "Using existing Let's Encrypt wildcard cert for ${BASE_DOMAIN}"
  cp "${LE_DIR}/privkey.pem" "${KEY_PATH}"
  cp "${LE_DIR}/fullchain.pem" "${CRT_PATH}"
elif [ ! -f "${CRT_PATH}" ]; then
  log "No wildcard cert present — generating a self-signed placeholder for *.${BASE_DOMAIN}"
  log "  (issue a real cert later: certbot certonly --manual --preferred-challenges dns -d '*.${BASE_DOMAIN}' -d '${BASE_DOMAIN}')"
  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "${KEY_PATH}" -out "${CRT_PATH}" -days 30 \
    -subj "/CN=*.${BASE_DOMAIN}" >/dev/null 2>&1
fi

log "RTP range ${RTP_START}-${RTP_END}"
cat > "${ASTERISK_ETC}/rtp.conf" <<EOF
; Managed by wisecall.
[general]
rtpstart=${RTP_START}
rtpend=${RTP_END}
EOF

log "Shared PJSIP transports (UDP ${SIP_UDP_PORT} / TCP ${SIP_TCP_PORT} / TLS ${SIP_TLS_PORT} / WSS ${SIP_WSS_PORT})"
cat > "${ASTERISK_ETC}/wisecall/includes/transports.conf" <<EOF
; Managed by wisecall. Shared PJSIP transports for all tenants.
[transport-udp]
type=transport
protocol=udp
bind=0.0.0.0:${SIP_UDP_PORT}

; Plain TCP on the same port as UDP (FreePBX default). TCP keeps a persistent connection,
; which is more reliable through NAT and avoids push-proxy contacts (e.g. Bria registers
; a direct, reachable contact instead of a Counterpath push address).
[transport-tcp]
type=transport
protocol=tcp
bind=0.0.0.0:${SIP_TCP_PORT}

; TLS on its own port (FreePBX default 5061). Encrypted signaling; also persistent/NAT-
; friendly. A single port can't serve both plain TCP and TLS, hence a separate port.
[transport-tls]
type=transport
protocol=tls
bind=0.0.0.0:${SIP_TLS_PORT}
cert_file=${CRT_PATH}
priv_key_file=${KEY_PATH}
method=tlsv1_2

[transport-wss]
type=transport
protocol=wss
bind=0.0.0.0:${SIP_WSS_PORT}
EOF

log "HTTP server: plaintext HTTP on loopback only (8088); TLS (ARI + WSS) public on 8089"
cat > "${ASTERISK_ETC}/http.conf" <<EOF
; Managed by wisecall. Plaintext HTTP (8088) binds 127.0.0.1 ONLY — ARI is consumed by
; wisecall over TLS (8089), so the cleartext listener must never be network-reachable.
; TLS (8089) serves both ARI (trusted LE cert) and WSS for WebRTC phones.
[general]
enabled = yes
bindaddr = 127.0.0.1
bindport = 8088
tlsenable = yes
tlsbindaddr = 0.0.0.0:${SIP_WSS_PORT}
tlscertfile = ${CRT_PATH}
tlsprivatekey = ${KEY_PATH}
EOF

chown -R "${RUN_USER}:${RUN_USER}" "${KEYDIR}" "${ASTERISK_ETC}/wisecall" "${ASTERISK_ETC}/rtp.conf" "${ASTERISK_ETC}/http.conf" || true
chmod 640 "${KEY_PATH}" || true

log "Reload (core reload applies http.conf; pjsip reload applies transports)"
asterisk -rx "core reload" >/dev/null 2>&1 || true
asterisk -rx "pjsip reload" >/dev/null 2>&1 || true
sleep 2
log "HTTP status:"
asterisk -rx "http show status" 2>&1 | grep -iE "bound" || true
log "TLS + transports complete"
