#!/usr/bin/env bash
# Starts the real server against the database from scripts/ci-database.sh and runs tests/smoke-test.sh on it.
# All secrets here are throwaway values. The phone number is unknown, so nothing is sent to Meta or Claude.
set -euo pipefail
cd "$(dirname "$0")/.."

export PORT=3999 META_APP_SECRET=ci-app-secret WHATSAPP_TOKEN=ci WHATSAPP_VERIFY_TOKEN=ci-verify ANTHROPIC_API_KEY=ci
export DATABASE_URL=postgres://wa_bot_runtime:test@localhost:55432/whatsappbot
export INGRESS_DATABASE_URL=postgres://wa_ingress_router:test@localhost:55432/whatsappbot
export ADMIN_DATABASE_URL=postgres://wa_admin:test@localhost:55432/whatsappbot
export ADMIN_API_TOKEN=ci-admin-token
base="http://127.0.0.1:$PORT"

log=$(mktemp)
node ingress/server.js >"$log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; rm -f "$log"' EXIT
curl -fsS --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null "$base/health"

WEBHOOK_URL="$base/webhooks/whatsapp" PHONE_NUMBER_ID=ci-unknown bash tests/smoke-test.sh

fail() { echo "FAIL $1"; cat "$log"; exit 1; }
headers=$(curl -fsSI "$base/")
for h in "content-security-policy: default-src 'self'" 'x-content-type-options: nosniff' 'x-frame-options: DENY'; do
  grep -qiF "$h" <<<"$headers" || fail "missing header: $h"
done
echo "PASS security headers"

summary="$base/api/portal/summary?tenant_id=00000000-0000-4000-8000-000000000000"
status() { curl -s -o /dev/null -w '%{http_code}' "$@" "$summary"; }
[ "$(status)" = 401 ] || fail "portal without a token"
[ "$(status -H "Authorization: Bearer $ADMIN_API_TOKEN")" = 404 ] || fail "portal with the right token"
for _ in $(seq 10); do status -H 'Authorization: Bearer wrong' >/dev/null; done
[ "$(status -H "Authorization: Bearer $ADMIN_API_TOKEN")" = 429 ] || fail "lockout after 10 wrong tokens"
echo "PASS admin login and lockout"

grep -q '"security_event":"webhook_signature_invalid"' "$log" || fail "bad signature was not logged"
grep -q '"security_event":"admin_auth_locked"' "$log" || fail "lockout was not logged"
if grep -q 'event processing failed' "$log"; then fail "the app could not process the test message"; fi
echo "PASS security events logged"
