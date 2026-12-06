#!/usr/bin/env bash
#
# Install WiseCall's server config from this repo into /etc.
# Default is a dry run that only shows differences; pass --apply to make changes.
#
# Usage:  bash infra/install.sh            # dry run (no changes)
#         sudo bash infra/install.sh --apply
#
set -euo pipefail

INFRA="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$INFRA")"
APPLY=0
[ "${1:-}" = "--apply" ] && APPLY=1

NGINX_SITES=(app.wisecall.co api.wisecall.co wisecall.co)
changed_nginx=0
changed_journald=0

sync_file() {
  local src="$1" dest="$2"
  if [ -f "$dest" ] && cmp -s "$src" "$dest"; then
    echo "unchanged  $dest"
    return 1
  fi
  echo "DIFFERS    $dest"
  diff -u "$dest" "$src" 2>/dev/null || true
  if [ "$APPLY" = 1 ]; then
    install -D -m 0644 "$src" "$dest"
    echo "installed  $dest"
  fi
  return 0
}

for site in "${NGINX_SITES[@]}"; do
  if sync_file "$INFRA/nginx/$site" "/etc/nginx/sites-available/$site"; then changed_nginx=1; fi
  if [ "$APPLY" = 1 ] && [ ! -e "/etc/nginx/sites-enabled/$site" ]; then
    ln -s "/etc/nginx/sites-available/$site" "/etc/nginx/sites-enabled/$site"
    changed_nginx=1
  fi
done

if sync_file "$INFRA/systemd/journald.conf.d/size.conf" /etc/systemd/journald.conf.d/size.conf; then
  changed_journald=1
fi

if [ "$APPLY" = 0 ]; then
  echo
  echo "Dry run only. Re-run with: sudo bash infra/install.sh --apply"
  exit 0
fi

if [ "$changed_nginx" = 1 ]; then
  nginx -t
  systemctl reload nginx
fi
[ "$changed_journald" = 1 ] && systemctl restart systemd-journald

bash "$ROOT/scripts/install-firewall-reboot-grace.sh"
echo "Done."
