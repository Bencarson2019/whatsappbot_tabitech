#!/usr/bin/env bash
# Puts one commit of main live on the server, and goes back to the previous one if the app does not come up healthy.
# Install a copy as /usr/local/sbin/whatsappbot-deploy, owned by root (docs/ci-cd.md). It is a copy on purpose: a push
# to the repository cannot change what runs as root here.
#
#   whatsappbot-deploy ci <commit>        what GitHub Actions runs; refuses when files in db/ changed
#   whatsappbot-deploy migrated <commit>  run by hand after applying the new db/ files
set -euo pipefail

APP=/opt/whatsappbot/app
SERVICES=(whatsappbot whatsappbot-retry)
HEALTH=http://127.0.0.1:3000/health

die() { echo "deploy: $*" >&2; exit 1; }
as_app() { sudo -u wabot -H env -C "$APP" "$@"; }

mode="${1:-}"
target="${2:-}"
[ $# -eq 2 ] || die "usage: whatsappbot-deploy ci|migrated <commit>"
[[ "$mode" == ci || "$mode" == migrated ]] || die "unknown mode"
[[ "$target" =~ ^[0-9a-f]{40}$ ]] || die "the commit must be a full 40-character id"

exec 9>/run/whatsappbot-deploy.lock
flock -n 9 || die "another deploy is running"

as_app git fetch --quiet origin main
as_app git merge-base --is-ancestor "$target" origin/main || die "$target is not on main"
previous=$(as_app git rev-parse HEAD)
if as_app git merge-base --is-ancestor "$target" "$previous"; then
  echo "deploy: $target is already live"
  exit 0
fi

changed=$(as_app git diff --name-only "$previous" "$target" -- db/)
if [ -n "$changed" ] && [ "$mode" = ci ]; then
  echo "$changed" >&2
  die "database files changed. Back up, apply them (DEPLOY.md step 5), then run: sudo whatsappbot-deploy migrated $target"
fi

# The installed packages are kept aside, so going back works even when the npm registry is unreachable.
as_app rm -rf node_modules.previous
as_app cp -a node_modules node_modules.previous

# No install scripts: none are needed.
activate() {
  as_app git reset --quiet --hard "$target" &&
    as_app npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent &&
    as_app npm run --silent check &&
    systemctl restart "${SERVICES[@]}"
}
go_back() {
  as_app git reset --quiet --hard "$previous" &&
    as_app rm -rf node_modules &&
    as_app mv node_modules.previous node_modules &&
    systemctl restart "${SERVICES[@]}"
}
healthy() {
  sleep 3
  curl -fsS --max-time 5 --retry 10 --retry-delay 2 --retry-all-errors -o /dev/null "$HEALTH" &&
    systemctl is-active --quiet "${SERVICES[@]}"
}

if activate && healthy; then
  as_app rm -rf node_modules.previous
  echo "deploy: live on $target (was $previous)"
  exit 0
fi

echo "deploy: $target failed, going back to $previous" >&2
if go_back && healthy; then
  die "rolled back to $previous; see journalctl -u whatsappbot"
fi
die "ROLLBACK FAILED, the app is down: see journalctl -u whatsappbot"
