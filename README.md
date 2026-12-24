# whatsappbot_tabitech

Multi-tenant WhatsApp Cloud API + Claude + PostgreSQL (RLS) service.

## Layout
- `db/` ordered SQL migrations (run in order, as an owner/superuser role; `01` contains `CREATE INDEX CONCURRENTLY`, so run it outside a transaction block, e.g. `psql -f`, not `--single-transaction`)
  0. `00_base_schema.sql` base tables (`tenants`, `wa_phone_numbers`, `wa_contacts`, `wa_messages`, `wa_dead_letters`) with FORCE RLS; harmless on an existing database
  1. `01_composite_fk_migration.sql` composite `(contact_id, tenant_id)` FKs (run `02` first)
  2. `02_pre_migration_audit.sql` audit; run as owner/BYPASSRLS, must return 0 rows
  3. `03_tenants_quota_billing.sql` tenants, quota, billing transitions, roles `wa_billing_owner` / `wa_billing_webhook` / `wa_maintenance`
  4. `04_billing_notifications.sql` delivery-status tracking and `claim_past_due_notice`
  5. `05_retention_cleanup.sql` batched retention (`PROCEDURE`, commits per batch) scheduled with pg_cron as `wa_maintenance`
  6. `06_audio_transcription.sql` widens `wa_dead_letters.failed_stage` with `media_download` and `transcription`
  7. `07_prepaid_mobile_money_billing.sql` Flutterwave/Tranzak pay-per-period renewal (`tranzak` provider, `paid_through`, hourly rollover job)
  8. `08_billing_notices.sql` client billing contact, renewal-reminder / past-due notice queue, "Pay now" checkout lookup
  9. `09_tenant_whatsapp_tokens.sql` encrypted per-tenant WhatsApp access tokens (`tenant_wa_credentials`, FORCE RLS)
  10. `10_dead_letter_retry.sql` retry schedule + lease columns on `wa_dead_letters`, `claim_wa_dead_letters()`, roles `wa_dlq_owner` / `wa_dlq_worker`
  11. `11_free_trial_end.sql` 14-day free trial (`trial_ends_at`), run it again after any re-run of `03` or `07`
  12. `12_staff_inbox.sql` staff inbox: `portal_users`, `portal_sessions`, `portal_password_resets` (FORCE RLS), who sent each message and its delivery status, role `wa_portal_owner`
  13. `14_billing_fixes.sql` current versions of `resolve_wa_tenant`, `consume_tenant_ai_quota`, `rollover_tenant_billing_periods`, `apply_billing_transition` and `enqueue_billing_notices`; run it again after any re-run of `03`, `07`, `08` or `11` (`13` is unused)
  14. `15_team_tools.sql` inbox labels, notes, quick replies and stored files (FORCE RLS)
  15. `16_campaigns.sql` marketing consent and its proof, templates, campaigns and recipients (FORCE RLS), `claim_campaign_recipients()`
  16. `17_connect_whatsapp.sql` `connect_current_tenant_whatsapp()`: a client's owner links their own number
  17. `18_automation.sql` documents and their search, chat menus, follow-ups, sharing chats, event outbox (FORCE RLS)
  18. `19_campaign_pictures.sql` pictures for campaigns (FORCE RLS), who answered a campaign
  19. `20_yearly_plans.sql` `apply_prepaid_payment()`: monthly and yearly prepaid payments; run it again after any re-run of `14`
  20. `21_forms.sql` forms inside WhatsApp and their answers (FORCE RLS)
  21. `22_sales.sql` catalogue orders and each client's payment settings (FORCE RLS), `claim_payment_checks()`
  22. `23_ad_source.sql` which ad a customer came from (FORCE RLS)
  23. `24_several_numbers.sql` several numbers per client: how many a plan includes, names, the main one, and the number of each message
- `ingress/` Express service (`server.js` routes, `pipeline.js` message processing, `billing-webhook.js` + `billing-prepaid.js` (Flutterwave/Tranzak), `billing-checkout.js` ("Pay now" links), `billing-notices.js` (WhatsApp reminders), `lib/prices.js` (monthly and yearly prices), `onboarding.js`, `portal.js`; `lib/media.js` WhatsApp media download, `lib/transcriber.js` speech-to-text)
- `public/` static pages (external scripts only, for `script-src 'self'`)
- `public/index.html`, `public/demo.html`, `public/help.html` public home page, demo, and frequent questions with prices and contact, French and English; the use cases and their sample conversations are in `public/use-cases.js` (played in the page: nothing is sent to WhatsApp or Claude)
- `tests/smoke-test.sh` webhook smoke test; `tests/unit/` offline unit tests (`npm test`, mocked network and database)
- `docs/inbox.md` staff inbox (`/inbox`): logins, roles, takeover, assignment, labels, notes, files, password reset by email code
- `docs/campaigns.md` WhatsApp campaigns (`/campaigns`): consent, contact import, templates, sending rules
- `docs/forms.md` forms customers fill in inside WhatsApp, and their answers
- `docs/sales.md` WhatsApp catalogue, orders, payment links on the client's own account, and which ad a customer came from
- `docs/several-numbers.md` several WhatsApp numbers per client: plan limits, which number a message leaves from, adding one
- `docs/automation.md` automation (`/automation`): documents for the AI, drag-and-drop chatbot builder (`/builder`) with ready-made menus by business type, follow-ups, sharing chats, Pabbly Connect events
- `docs/security-rules.md`, `docs/breach-response.md`, `docs/ci-cd.md` security rules and what enforces them, what to do in a breach, automatic checks and deployment
- `docs/voice-notes.md` voice-note transcription: flow, provider choice, cost
- `docs/manual-payments.md` recording cash and bank payments
- `docs/free-trial.md` 14-day free trial: what happens when it ends, how to extend it
- `docs/per-tenant-whatsapp-tokens.md` each client on its own Meta Business / WABA (the client pays Meta directly): encrypted per-tenant tokens, admin API, key rotation
- `docs/connect-whatsapp.md` clients link their own number on `/connect` (Meta Embedded Signup): what Meta must approve, settings, protection
- `ingress/retry-worker.js` + `ingress/lib/dlq-retry.js` separate process that retries failed messages from `wa_dead_letters`; see `docs/retry-worker.md` (systemd unit, `DLQ_*` settings, role)

## Database roles
`wa_bot_runtime` (must pre-exist) is RLS-bound. `wa_ingress_router` is created by `03` if missing and granted `resolve_wa_tenant` and `apply_billing_notification_status`. `wa_maintenance` is LOGIN without a password (pg_cron connects as the job user): allow it only via local `pg_hba.conf`. Billing webhooks should connect as a login role that is a member of `wa_billing_webhook`. Requires PostgreSQL 15+ and pg_cron >= 1.5.

## Environment
Required: `META_APP_SECRET`, `WHATSAPP_TOKEN`, `ANTHROPIC_API_KEY`, `DATABASE_URL` (runtime role).

Per-tenant WhatsApp tokens (see `docs/per-tenant-whatsapp-tokens.md`): `WA_TOKEN_KEYS=k1:<base64 32-byte key>` turns them on (needs `db/09`); tenants without a stored token use `WHATSAPP_TOKEN`, which may then be omitted only if every tenant has its own. Billing notices always use `WHATSAPP_TOKEN` (they go from your own number).

Optional: `WHATSAPP_VERIFY_TOKEN` (GET handshake), `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT` (default `low`; set it empty for an older model that rejects it), `SHUTDOWN_TIMEOUT_MS` (default 60000: how long a restart waits for messages in progress), `INGRESS_DATABASE_URL`, `BILLING_DATABASE_URL` (enables `/webhooks/billing/:provider`, needs at least one configured provider and `BILLING_PLAN_MAP`; see `docs/billing-mobile-money.md` for Flutterwave and Tranzak and `docs/billing-notices.md` for pay links and reminders), `ADMIN_API_TOKEN` (+ `ADMIN_DATABASE_URL` for onboarding), `WORKER_CONCURRENCY`, `MAX_QUEUED_EVENTS`.

Staff inbox (see `docs/inbox.md`): `SMTP_HOST`, `SMTP_PORT` (default 465), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` turn on "Forgot password" codes by email. The inbox works without them.

Campaigns (see `docs/campaigns.md`): `CAMPAIGN_PLANS` (default `growth,pro,custom`), `CAMPAIGN_HOURS` (default `8-20`, Cameroon time), `CAMPAIGN_PRICE_XAF` (Meta's price per marketing message, for the estimate on screen; none by default).

Automation (see `docs/automation.md`): `EVENT_HOSTS` (default `pabbly.com`), the only hosts events may be sent to.

Connect WhatsApp (see `docs/connect-whatsapp.md`): `META_APP_ID` and `META_SIGNUP_CONFIG_ID` turn on `/connect`, with `WA_TOKEN_KEYS`.

Voice notes (see `docs/voice-notes.md`): `ELEVENLABS_API_KEY` turns transcription on with ElevenLabs Scribe. Also `TRANSCRIBER_PROVIDER` (`elevenlabs` | `openai` | `none`), `TRANSCRIBER_MODEL`, `TRANSCRIBER_LANGUAGE`, `TRANSCRIBER_API_KEY` + `TRANSCRIBER_BASE_URL` (OpenAI-compatible), `TRANSCRIBE_TIMEOUT_MS`, `MAX_AUDIO_BYTES`, `MEDIA_TIMEOUT_MS`, `MEDIA_HOST_ALLOWLIST`, `AUDIO_FALLBACK_REPLY`.

## Known limitations
- The `/portal` admin API (not the `/inbox` staff pages) is guarded by one shared admin token and takes `tenant_id` from the request: internal use only.
- Events are processed in memory after the 200 ACK. A normal restart finishes them first; a crash between ACK and reply loses that reply (Meta will not retry a 200). Failures the pipeline catches are retried by the retry worker (`docs/retry-worker.md`).
- `wa_dead_letters.failed_stage` values `media_download` and `transcription` need `db/06_audio_transcription.sql`.
- Pages used by staff (`/onboarding`, `/portal`, `/manual-payment`) are in English only. Bot replies follow the customer's language; pay pages and billing notices follow the client's `billing_language`.
- Bot and staff replies are text only, including replies to voice notes.
