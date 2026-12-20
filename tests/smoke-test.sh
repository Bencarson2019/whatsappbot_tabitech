#!/usr/bin/env bash
# Smoke test for the WhatsApp webhook: signature enforcement, valid delivery, replay (dedupe is async, so 200).
# Usage: WEBHOOK_URL=https://host/webhooks/whatsapp META_APP_SECRET=... PHONE_NUMBER_ID=... tests/smoke-test.sh
# Optional: WHATSAPP_VERIFY_TOKEN=... also tests the GET hub.challenge handshake.
set -euo pipefail
: "${WEBHOOK_URL:?Set WEBHOOK_URL}" "${META_APP_SECRET:?Set META_APP_SECRET}" "${PHONE_NUMBER_ID:?Set PHONE_NUMBER_ID}"

WAMID="wamid.SMOKE_$(date +%s)_$$"
PAYLOAD=$(printf '{"object":"whatsapp_business_account","entry":[{"changes":[{"value":{"metadata":{"phone_number_id":"%s"},"contacts":[{"profile":{"name":"Smoke"},"wa_id":"237611111111"}],"messages":[{"from":"237611111111","id":"%s","type":"text","text":{"body":"ping"}}]}}]}]}' "$PHONE_NUMBER_ID" "$WAMID")
SIG="sha256=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$META_APP_SECRET" -hex | awk '{print $NF}')"
BAD_SIG="sha256=$(printf '%064d' 0)"

failures=0
post() { # label expected_status [signature]
  local label="$1" expected="$2" sig="${3:-}" args=(-H "Content-Type: application/json")
  [ -n "$sig" ] && args+=(-H "X-Hub-Signature-256: $sig")
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -X POST "$WEBHOOK_URL" "${args[@]}" --data-binary "$PAYLOAD") || code="curl_error"
  if [ "$code" = "$expected" ]; then echo "PASS $label: $code"; else echo "FAIL $label: expected $expected, got $code"; failures=$((failures + 1)); fi
}

post "no-sig"  401
post "bad-sig" 401 "$BAD_SIG"
post "valid"   200 "$SIG"
post "replay"  200 "$SIG"

if [ -n "${WHATSAPP_VERIFY_TOKEN:-}" ]; then
  body=$(curl -s --max-time 15 -G "$WEBHOOK_URL" --data-urlencode "hub.mode=subscribe" --data-urlencode "hub.verify_token=$WHATSAPP_VERIFY_TOKEN" --data-urlencode "hub.challenge=smoke123") || body=""
  if [ "$body" = "smoke123" ]; then echo "PASS verify-handshake"; else echo "FAIL verify-handshake: got '$body'"; failures=$((failures + 1)); fi
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -G "$WEBHOOK_URL" --data-urlencode "hub.mode=subscribe" --data-urlencode "hub.verify_token=wrong" --data-urlencode "hub.challenge=x") || code="curl_error"
  if [ "$code" = "403" ]; then echo "PASS verify-wrong-token: 403"; else echo "FAIL verify-wrong-token: expected 403, got $code"; failures=$((failures + 1)); fi
fi

if [ "$failures" -ne 0 ]; then echo "$failures check(s) failed"; exit 1; fi
echo "All checks passed"
