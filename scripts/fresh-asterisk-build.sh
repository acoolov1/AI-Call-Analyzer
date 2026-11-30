#!/usr/bin/env bash
# Clean-slate Asterisk rebuild: mask service, wipe binaries+modules+source,
# fresh extract, configure, compile, install, then unmask+start.
# Preserves /etc/asterisk (our validated config + tenant config).
set -uo pipefail

VER=22.12.0
SRC=/usr/src/asterisk-${VER}
TARBALL=/usr/src/asterisk-${VER}.tar.gz
LOG=/root/fresh-build.log

exec > "$LOG" 2>&1
echo "=== FRESH BUILD START $(date -u) ==="

step() { echo; echo ">>> [$(date -u +%H:%M:%S)] $*"; }

# ---------------------------------------------------------------------------
step "1. Stop + MASK asterisk so it cannot restart-loop during install"
systemctl stop asterisk 2>/dev/null || true
systemctl mask asterisk 2>/dev/null || true
pkill -9 -f safe_asterisk 2>/dev/null || true
pkill -9 -x asterisk 2>/dev/null || true

step "2. Kill any stale build processes from previous attempts"
pkill -9 -f "make install" 2>/dev/null || true
pkill -9 -f menuselect 2>/dev/null || true
pkill -9 -x cc1 2>/dev/null || true
sleep 3
echo "loadavg after kill: $(cat /proc/loadavg)"

step "3. Erase installed binaries + modules (KEEP /etc/asterisk config)"
rm -f /usr/sbin/asterisk
rm -rf /usr/lib/asterisk/modules/*
rm -rf /var/lib/asterisk/modules/* 2>/dev/null || true
ldconfig
echo "modules dir now: $(ls -1 /usr/lib/asterisk/modules/ 2>/dev/null | wc -l) files"

step "4. Fresh source tree"
rm -rf "$SRC"
if [ ! -f "$TARBALL" ]; then
  echo "tarball missing, downloading..."
  wget -q -O "$TARBALL" "https://downloads.asterisk.org/pub/telephony/asterisk/releases/asterisk-${VER}.tar.gz"
fi
cd /usr/src
tar xzf "$TARBALL"
cd "$SRC"
echo "source extracted to $SRC"

step "5. Prereqs (idempotent)"
export DEBIAN_FRONTEND=noninteractive
contrib/scripts/install_prereq install >/dev/null 2>&1 || true

step "6. Configure (bundled jansson + pjproject)"
./configure --with-jansson-bundled --with-pjproject-bundled

step "7. menuselect: force-enable the critical modules"
make menuselect.makeopts
menuselect/menuselect \
  --enable chan_pjsip \
  --enable res_pjsip \
  --enable res_pjsip_session \
  --enable res_pjsip_outbound_registration \
  --enable res_http_websocket \
  --enable res_ari \
  --enable res_ari_endpoints \
  --enable pbx_config \
  --enable pbx_loopback \
  --enable format_wav \
  --enable format_pcm \
  --enable codec_ulaw \
  --enable codec_alaw \
  --enable app_dial \
  --enable app_voicemail \
  menuselect.makeopts

step "8. Compile (both cores)"
make -j"$(nproc)"

step "9. Install binaries + modules (NOT samples - keep our config)"
make install
ldconfig
echo "installed modules: $(ls -1 /usr/lib/asterisk/modules/*.so 2>/dev/null | wc -l)"
echo "zero-byte modules: $(find /usr/lib/asterisk/modules/ -name '*.so' -size 0 2>/dev/null | wc -l)"

step "10. Unmask + start asterisk"
systemctl unmask asterisk 2>/dev/null || true
systemctl start asterisk 2>/dev/null || true
sleep 6
echo "asterisk active: $(systemctl is-active asterisk)"

echo
echo "=== FRESH BUILD DONE $(date -u) ==="
echo "FRESH_BUILD_DONE"
