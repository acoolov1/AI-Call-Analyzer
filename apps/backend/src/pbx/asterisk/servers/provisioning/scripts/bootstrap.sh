#!/usr/bin/env bash
#
# wisecall Asterisk bootstrap — installs Asterisk (target major version) on Debian 12
# by BUILDING FROM SOURCE, and lays down the wisecall config skeleton.
#
# Why source build: there is no reliable Debian/Sangoma apt package for Asterisk 22 on
# bookworm (the Sangoma repo hosts don't resolve and Debian ships an older major). The
# official source tarball is the dependable path and gives exactly the target version.
# This procedure was validated end-to-end against a real Debian 12 box.
#
# Idempotent: if the target major is already installed, the heavy build is skipped.
#
# Templated placeholders substituted by the orchestrator:
#   __WISECALL_ROOT__   e.g. /etc/asterisk/wisecall
#   __ASTERISK_ETC__    e.g. /etc/asterisk
#   __RUN_USER__        e.g. asterisk
#   __TARGET_VERSION__  e.g. 22
#
set -euo pipefail

WISECALL_ROOT="__WISECALL_ROOT__"
ASTERISK_ETC="__ASTERISK_ETC__"
RUN_USER="__RUN_USER__"
TARGET_VERSION="__TARGET_VERSION__"
WORK=/usr/src

log() { echo "[bootstrap] $*"; }
export DEBIAN_FRONTEND=noninteractive

INSTALLED_MAJOR=""
if command -v asterisk >/dev/null 2>&1; then
  INSTALLED_MAJOR="$(asterisk -V 2>/dev/null | sed -nE 's/^Asterisk ([0-9]+).*/\1/p')"
fi

if [ "${INSTALLED_MAJOR}" = "${TARGET_VERSION}" ]; then
  log "Asterisk ${TARGET_VERSION} already installed ($(asterisk -V 2>/dev/null)); skipping build"
else
  log "Installing build prerequisites"
  apt-get update -y
  apt-get install -y build-essential wget curl git pkg-config autoconf automake libtool \
    libjansson-dev libxml2-dev libsqlite3-dev uuid-dev libedit-dev libssl-dev libncurses-dev

  cd "$WORK"
  TARBALL="asterisk-${TARGET_VERSION}-current.tar.gz"
  log "Downloading ${TARBALL}"
  [ -f "$TARBALL" ] || wget -q "https://downloads.asterisk.org/pub/telephony/asterisk/${TARBALL}"
  rm -rf asterisk-${TARGET_VERSION}.*/
  tar xzf "$TARBALL"
  cd asterisk-${TARGET_VERSION}.*/
  log "Source dir: $(pwd)"

  log "install_prereq (pulls many libs; may take a few minutes)"
  contrib/scripts/install_prereq install

  log "configure"
  ./configure --with-jansson-bundled

  log "menuselect (defaults + ensure pjsip/ari/websocket/wav)"
  make menuselect.makeopts
  menuselect/menuselect \
    --enable chan_pjsip --enable res_pjsip --enable res_pjsip_session \
    --enable res_http_websocket --enable res_ari --enable res_ari_asterisk \
    --enable format_wav --enable format_pcm --enable app_voicemail \
    menuselect.makeopts || true

  log "make (uses all cores; slow on 1 vCPU)"
  make -j"$(nproc)"

  log "install + samples + config"
  make install
  make samples
  make config
  ldconfig
fi

log "Ensuring run user ${RUN_USER} and directory ownership"
id "${RUN_USER}" >/dev/null 2>&1 || useradd -r -d /var/lib/asterisk -s /usr/sbin/nologin "${RUN_USER}"
for d in "${ASTERISK_ETC}" /var/lib/asterisk /var/spool/asterisk /var/log/asterisk /var/run/asterisk; do
  mkdir -p "$d"; chown -R "${RUN_USER}:${RUN_USER}" "$d" || true
done
if [ -f /etc/default/asterisk ]; then
  sed -i 's/^#\?AST_USER=.*/AST_USER="'"${RUN_USER}"'"/; s/^#\?AST_GROUP=.*/AST_GROUP="'"${RUN_USER}"'"/' /etc/default/asterisk || true
fi

log "Creating wisecall config tree at ${WISECALL_ROOT}"
mkdir -p "${WISECALL_ROOT}/includes"
# Aggregate include files that pull in the shared transports and every tenant's config; the
# first apply rewrites them in full. A new box has no tenants yet, and an #include that
# matches nothing fails its whole file, so tenant folders use #tryinclude.
cat > "${WISECALL_ROOT}/includes/pjsip.inc" <<'EOF'
; Managed by wisecall.
#include "wisecall/includes/transports.conf"
EOF
cat > "${WISECALL_ROOT}/includes/extensions.inc" <<'EOF'
; Managed by wisecall.
#tryinclude "wisecall/t[0-9]*/extensions.conf"
EOF
cat > "${WISECALL_ROOT}/includes/voicemail.inc" <<'EOF'
; Managed by wisecall.
#tryinclude "wisecall/t[0-9]*/voicemail.conf"
EOF

# Wire the wisecall tree into the stock configs exactly once.
PJSIP_INC='#include "wisecall/includes/pjsip.inc"'
EXT_INC='#include "wisecall/includes/extensions.inc"'
VM_INC='#include "wisecall/includes/voicemail.inc"'
grep -qsF "${PJSIP_INC}" "${ASTERISK_ETC}/pjsip.conf" 2>/dev/null || printf '\n%s\n' "${PJSIP_INC}" >> "${ASTERISK_ETC}/pjsip.conf"
grep -qsF "${EXT_INC}" "${ASTERISK_ETC}/extensions.conf" 2>/dev/null || printf '\n%s\n' "${EXT_INC}" >> "${ASTERISK_ETC}/extensions.conf"
grep -qsF "${VM_INC}" "${ASTERISK_ETC}/voicemail.conf" 2>/dev/null || printf '\n%s\n' "${VM_INC}" >> "${ASTERISK_ETC}/voicemail.conf"
chown -R "${RUN_USER}:${RUN_USER}" "${WISECALL_ROOT}" || true
# Tenant files hold SIP and trunk credentials: readable by Asterisk only (same modes the
# apply layer enforces).
find "${WISECALL_ROOT}" -type d -exec chmod 750 {} + || true
find "${WISECALL_ROOT}" -type f -exec chmod 640 {} + || true

log "Enabling and starting Asterisk"
systemctl enable asterisk >/dev/null 2>&1 || true
systemctl restart asterisk || service asterisk restart || true
sleep 4

log "Installed version: $(asterisk -V 2>/dev/null || echo unknown)"
log "Bootstrap complete"
