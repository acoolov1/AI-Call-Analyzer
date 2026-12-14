#!/usr/bin/env bash
#
# wisecall Asterisk TLS cert + transports + HTTP server.
#
# - Wildcard cert at keys/wildcard.{crt,key}.
# - Installs rtp.conf, http.conf and the shared PJSIP transports, which the orchestrator
#   renders from the server's SIP settings and uploads next to this script
#   (sip-rtp.conf, sip-http.conf, sip-transports.conf).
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
#
set -euo pipefail

ASTERISK_ETC="__ASTERISK_ETC__"
RUN_USER="__RUN_USER__"
BASE_DOMAIN="__BASE_DOMAIN__"
SD="$(cd "$(dirname "$0")" && pwd)"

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

log "Installing rtp.conf, http.conf and PJSIP transports from the server's SIP settings"
install -m 640 "${SD}/sip-rtp.conf" "${ASTERISK_ETC}/rtp.conf"
install -m 640 "${SD}/sip-http.conf" "${ASTERISK_ETC}/http.conf"
install -m 640 "${SD}/sip-transports.conf" "${ASTERISK_ETC}/wisecall/includes/transports.conf"

chown -R "${RUN_USER}:${RUN_USER}" "${KEYDIR}" "${ASTERISK_ETC}/wisecall" "${ASTERISK_ETC}/rtp.conf" "${ASTERISK_ETC}/http.conf" || true
chmod 640 "${KEY_PATH}" || true

log "Reload (core reload applies http.conf; pjsip reload applies transports)"
asterisk -rx "core reload" >/dev/null 2>&1 || true
asterisk -rx "pjsip reload" >/dev/null 2>&1 || true
sleep 2
log "HTTP status:"
asterisk -rx "http show status" 2>&1 | grep -iE "bound" || true
log "TLS + transports complete"
