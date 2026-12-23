# Per-tenant WhatsApp access tokens

Every client's number is in **the client's own** Meta Business portfolio and WhatsApp Business Account (WABA). You store
the client's own access token, and the bot uses it for that tenant's replies and voice-note downloads. A tenant without
a stored token uses the global `WHATSAPP_TOKEN` (your own WABA): keep that for test numbers and the platform billing
number.

## Who pays what

| Cost | Paid to | How |
|---|---|---|
| Meta message fees | Meta, by the client | The client's payment method on its own WABA |
| Meta/WhatsApp setup for the client | You, one time | Setup fee, amount not decided yet. Collect it separately: Pay now links only sell the plans |
| Monthly plan | You | Pay now link ([billing-notices.md](billing-notices.md)) |

Since 1 October 2026 Meta charges service messages (the bot's replies) after the first 1,000 per number per month.
**Without a valid payment method, Meta stops delivering replies once those 1,000 are used**
([Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)), with error code
`131042`. If Meta accepts the send and reports the failure later in a status webhook, the bot does not record it: nothing
shows in the portal and the AI quota stays used. So check the payment method before go-live, and check the client's Meta
billing page if replies stop partway through a month.

## What must be true for a client-owned WABA

Webhooks still arrive through **your** Meta app, so they stay signed with `META_APP_SECRET` and the
`X-Hub-Signature-256` check is unchanged. That means:

1. The client's WABA is **shared with your app** and your app is **subscribed to their WABA**
   (`POST https://graph.facebook.com/v26.0/<THEIR_WABA_ID>/subscribed_apps` with their token).
2. The token you store can act on their WABA: a **system user token** created in *their* Business Settings
   (System users → add → assign your app and their WABA → Generate token with `whatsapp_business_messaging` and
   `whatsapp_business_management`, no expiry). A 24-hour token from the API Setup page will stop working tomorrow.
3. Their number's `phone_number_id` is registered for the tenant through onboarding as usual.
4. Their WABA has an **active payment method**, which the client adds in Meta. Never take a client's card details.

Not supported: a client running **their own Meta app** with its own webhook. Those webhooks are signed with
*their* app secret, which this service does not hold, and they would be rejected with 401. Use the setup above
(or Embedded Signup, below) instead.

## Setup

1. Run `db/09_tenant_whatsapp_tokens.sql` (after `00` and `03`). It creates `tenant_wa_credentials` with FORCE RLS:
   `wa_bot_runtime` can read only the current tenant's ciphertext columns; `wa_admin` can write.
2. Generate an encryption key and add it to `/etc/whatsappbot/app.env`, then restart:
   ```bash
   echo "WA_TOKEN_KEYS=k1:$(openssl rand -base64 32)"
   ```
   Keep a copy of this key somewhere safe outside the server (a password manager). **Without it the stored tokens
   cannot be decrypted**; database backups alone are not enough, which is the point.
3. Set the tenant's token (needs `ADMIN_API_TOKEN` and `ADMIN_DATABASE_URL`):
   ```bash
   curl -X PUT "https://api.example.com/api/admin/tenants/<TENANT_ID>/whatsapp-token" \
     -H "Authorization: Bearer <ADMIN_API_TOKEN>" -H "Content-Type: application/json" \
     --data-binary @- <<'EOF'
   {"access_token": "<THEIR_SYSTEM_USER_TOKEN>", "waba_id": "<THEIR_WABA_ID>"}
   EOF
   ```
   Before storing, the app checks that the token can read **every active phone number** of the tenant
   (`GET /<phone_number_id>?fields=id`). If Meta refuses, nothing is stored and you get `422` with the failing
   number. `"skip_verification": true` stores it without the check (for example before the number is registered).
   The reply shows only a status: `uses`, `key_id`, `token_fingerprint` (first 12 hex chars of the token's
   SHA-256, to tell tokens apart), `waba_id`, `last_verified_at`.

| Call | What it does |
|---|---|
| `GET /api/admin/tenants/:id/whatsapp-token` | Which token the tenant uses (`tenant_token` or `global_token`), never the token itself |
| `PUT /api/admin/tenants/:id/whatsapp-token` | Set, or rotate by sending the new token |
| `DELETE /api/admin/tenants/:id/whatsapp-token` | Remove; the tenant falls back to `WHATSAPP_TOKEN` |
| `POST /api/admin/whatsapp-tokens/reencrypt` | Re-encrypt all stored tokens with the active key (key rotation) |

Changes take effect immediately in the process that served the call; other processes pick them up within
5 minutes (in-memory cache).

## How tokens are protected

- **At rest:** AES-256-GCM in the app, random 12-byte IV per write, key from `WA_TOKEN_KEYS` (never in Postgres).
  The tenant id is bound in as GCM additional data, so a row copied onto another tenant fails to decrypt.
- **In use:** a token is attached only to `https://graph.facebook.com` (send and media lookup) and to the media
  download hosts in `MEDIA_HOST_ALLOWLIST`. Any other URL is refused before the request is made. Redirects on Graph
  calls are refused.
- **Never shown:** no API returns a token; logs and audit lines carry only the fingerprint. JSON parse errors on the
  token routes are answered without logging (a parse error message can quote the body).
- **No silent fallback:** if a tenant has a stored token that cannot be decrypted (wrong or missing key), the bot does
  **not** fall back to the global token. The reply is dead-lettered (`failed_stage = 'whatsapp_send'` or
  `'media_download'`) and the AI quota is refunded, so the problem shows in the portal's dead letters.
- `WHATSAPP_TOKEN` may be omitted only when `WA_TOKEN_KEYS` is set and every tenant has its own token.

## Rotating the encryption key

1. Put a new key **first** and keep the old one: `WA_TOKEN_KEYS=k2:<new>,k1:<old>`. Restart.
   New writes use `k2`; `k1` rows still decrypt.
2. `POST /api/admin/whatsapp-tokens/reencrypt`. It returns `reencrypted` and `failed_tenant_ids` (rows no listed
   key can open; set those tokens again).
3. When `failed_tenant_ids` is empty, remove `k1` and restart.

## Rotating a client's token

Generate a new system user token in their Business Settings, `PUT` it, then revoke the old one in Meta. Watch the
audit line `wa_token_rotated` with the new fingerprint.

## Longer term: Embedded Signup (not built)

Asking clients to create a system user and paste a token works for a handful of clients but is error-prone.
Meta's **Embedded Signup** is the self-serve path: the client clicks "Connect WhatsApp" on your onboarding page,
logs in with Facebook in a Meta popup, picks or creates their business, WABA and number, and you receive the
ids plus a short-lived code. Outline of what it would take here:

1. **Become a Tech Provider** (Meta business verification + app review for `whatsapp_business_management` and
   `whatsapp_business_messaging`) and create an Embedded Signup configuration in the app (Facebook Login for
   Business → Configurations), which gives a `config_id`.
2. **Frontend:** load the Facebook JS SDK on the onboarding page and call `FB.login` with that `config_id`. The
   current CSP (`script-src 'self'`) must allow `connect.facebook.net` on that page only.
3. **Backend:** a new admin/onboarding route receives `code`, `waba_id`, `phone_number_id`, exchanges the code
   server-side (`GET /oauth/access_token?client_id=…&client_secret=…&code=…`, within about 30 seconds) for a
   **business integration system user token**, then:
   - stores it with the same encryption as `PUT …/whatsapp-token` (reuse `encryptToken`),
   - subscribes the app to the WABA (`POST /<waba_id>/subscribed_apps`),
   - registers the number for Cloud API (`POST /<phone_number_id>/register` with a 6-digit PIN),
   - creates the tenant and `wa_phone_numbers` row as onboarding does today.
4. The client still adds a payment method on its own WABA and pays Meta directly, as today.

Meta docs: [Embedded Signup overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/),
[Onboarding customers as a Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider),
[Implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/).
