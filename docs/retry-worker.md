# Dead-letter retry worker

When a step of the message pipeline fails (Claude timeout, WhatsApp 5xx, a database hiccup, a voice note that
could not be downloaded or transcribed), the pipeline writes a row to `wa_dead_letters`. The retry worker
(`ingress/retry-worker.js`) is a separate process that picks those rows up and finishes the job, so a short outage
no longer means a customer never gets an answer.

## What it does

Every 15 s (`DLQ_POLL_INTERVAL_MS`) it claims up to `DLQ_BATCH_SIZE` due rows with `claim_wa_dead_letters()`
(`FOR UPDATE SKIP LOCKED`, so several workers can run safely), then handles each row **inside that row's tenant
context** (`BEGIN; set_config('app.current_tenant_id', …, true); …; COMMIT`), re-running only the stage that failed:

| failed_stage | Retry |
| --- | --- |
| `db_context` | Replays the whole message through the pipeline (store, dedupe, answer). |
| `media_download`, `transcription` | Downloads and transcribes the voice note again. On success the stored placeholder is replaced by the transcript and the message is answered. While it keeps failing, the customer still gets the "please send text" reply once. |
| `claude_call`, `whatsapp_send` | Consumes quota, asks Claude, sends, saves. A failure refunds the quota, as in the live pipeline. |
| `save_reply` | Saves the reply that was already delivered. **Never sends again.** |

Before doing anything it checks the database as it is now and closes the row instead when:

- the customer has written again since (`superseded`), the message already has a reply (`already_answered`), or the
  bot is paused for that contact (`bot_paused`, e.g. after a `[HANDOFF]`);
- the tenant has no quota left (`no_quota`), the same as the live pipeline;
- the row is older than `DLQ_MAX_AGE_HOURS` (default 12, hard cap 23 because WhatsApp only allows free-form
  replies within 24 h of the customer's last message): `exhausted` / `expired`.

## Never loops forever

- `retry_count` is spent when a row is **claimed**, so even a worker that crashes mid-attempt uses up an attempt.
- A failed attempt goes back to `pending` with exponential backoff (30 s, 1 min, 2 min, 4 min, … capped at
  `DLQ_BACKOFF_MAX_SECONDS`, ±20 % jitter), or to `exhausted` / `max_retries` once `retry_count` reaches
  `max_retries` (default 5).
- A claimed row has a lease (`DLQ_LEASE_SECONDS`, default 300). If the worker dies, the row is claimed again after
  the lease, and the dead worker can no longer write its result (every finish is guarded by `locked_by`).
- Retries update the same row; they don't create a new row per attempt.
- Only one attempt per message runs at a time.

Known edge: if the worker is killed after WhatsApp accepted a reply but before it was saved, the next attempt can
send it a second time. That window is a few milliseconds per message.

## Statuses and `resolution`

`pending` → `retrying` → `resolved` (`replied`, `replayed`, `reply_saved`, `fallback_sent`, `already_answered`,
`already_saved`, `superseded`, `bot_paused`, `no_quota`, `nothing_to_answer`) or `exhausted` (`max_retries`,
`expired`, `message_missing`, `reply_not_recoverable`, `bad_snapshot`, `tenant_missing`, `unknown_stage`).
Closed rows are deleted later by the retention job (`05`).

## Install

### 1. Migration and database role

Run `db/10_dead_letter_retry.sql` as the owner/superuser like the other files (step 5 of `DEPLOY.md`). It creates:

- `wa_dlq_owner` (NOLOGIN, BYPASSRLS): owns `claim_wa_dead_letters()`; only `SELECT, UPDATE` on `wa_dead_letters`.
- `wa_dlq_worker` (NOLOGIN group role): `EXECUTE` on the claim, membership in `wa_bot_runtime` (so the same RLS
  policies apply), and `UPDATE (content, metadata)` on `wa_messages` for transcripts. Nothing else.

Give the worker its own login, then add it to PgBouncer's auth file:

```sql
-- sudo -u postgres psql -d whatsappbot
CREATE ROLE wa_dlq_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE wa_dlq_worker;
\password wa_dlq_app
GRANT CONNECT ON DATABASE whatsappbot TO wa_dlq_app;
```

Add `'wa_dlq_app'` to the `WHERE rolname IN (…)` list of the userlist command in `DEPLOY.md` step 6, re-run it, and
add the owner role to the `pg_hba.conf` reject block:

```
local   all   wa_dlq_owner                   reject
host    all   wa_dlq_owner     0.0.0.0/0     reject
host    all   wa_dlq_owner     ::/0          reject
```

### 2. Environment

Add to `/etc/whatsappbot/app.env` (the worker reads the same file as the app):

```ini
# Dead-letter retry worker
DLQ_DATABASE_URL=postgres://wa_dlq_app:<PW_DLQ>@127.0.0.1:6432/whatsappbot
# Optional, defaults shown
DLQ_BATCH_SIZE=10
DLQ_CONCURRENCY=4
DLQ_LEASE_SECONDS=300
DLQ_MAX_AGE_HOURS=12
DLQ_BACKOFF_BASE_SECONDS=30
DLQ_BACKOFF_MAX_SECONDS=1800
DLQ_POLL_INTERVAL_MS=15000
```

It also uses `WHATSAPP_TOKEN` and `WA_TOKEN_KEYS` (per-tenant tokens: each tenant's messages are sent and its media
downloaded with that tenant's own token, see `docs/per-tenant-whatsapp-tokens.md`), `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `GRAPH_API_VERSION` and the voice-note
settings (`ELEVENLABS_API_KEY` / `TRANSCRIBER_*`, `MEDIA_*`, `AUDIO_FALLBACK_REPLY`) from the same file.
The worker's pool opens `DLQ_CONCURRENCY + 2` connections at most.

### 3. systemd service

`/etc/systemd/system/whatsappbot-retry.service`:

```ini
[Unit]
Description=WhatsApp bot dead-letter retry worker
After=network-online.target pgbouncer.service postgresql@16-main.service
Wants=network-online.target
Requires=pgbouncer.service

[Service]
Type=simple
User=wabot
Group=wabot
WorkingDirectory=/opt/whatsappbot/app
EnvironmentFile=/etc/whatsappbot/app.env
ExecStart=/usr/bin/node ingress/retry-worker.js
Restart=always
RestartSec=10
# SIGTERM stops claiming and lets in-flight rows finish (each is bounded by the 20 s HTTP timeouts)
KillSignal=SIGTERM
TimeoutStopSec=90

NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
LockPersonality=yes
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now whatsappbot-retry
journalctl -u whatsappbot-retry -f
```

When deploying an update, restart it together with the app: `sudo systemctl restart whatsappbot whatsappbot-retry`.

**Alternative: timer instead of a long-running service.** Use `ExecStart=/usr/bin/node ingress/retry-worker.js --once`
with `Type=oneshot` (drop `Restart=`), and a `whatsappbot-retry.timer` with `OnUnitActiveSec=1min`. `--once` drains
what is due and exits.

## Operating it

```sql
-- What is waiting or failing, per stage (as postgres / wa_admin, which bypass RLS)
SELECT failed_stage, status, resolution, count(*) FROM wa_dead_letters
WHERE created_at > NOW() - INTERVAL '1 day' GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

-- Give an exhausted row another go (for example after fixing an expired API key)
UPDATE wa_dead_letters
SET status = 'pending', retry_count = 0, resolution = NULL, resolved_at = NULL, next_attempt_at = NOW()
WHERE id = <id> AND status = 'exhausted';

-- Stop retrying a row by hand
UPDATE wa_dead_letters SET status = 'resolved', resolution = 'manual', resolved_at = NOW()
WHERE id = <id> AND status IN ('pending', 'exhausted');
```

Rows older than `DLQ_MAX_AGE_HOURS` are closed as `expired` on the next claim even after a reset.

## Tests

- `npm test` runs the unit tests (`tests/unit/dlq-retry.test.js`: stage planning, backoff, refunds, no re-send on
  `save_reply`, tenant context on every query).
- `npm run test:integration` runs `tests/integration/dlq-retry.pg.test.js` against a real PostgreSQL when
  `DLQ_TEST_ADMIN_URL` points at a superuser on a **throwaway** database with `00`–`10` applied (it truncates the
  tables). It checks RLS for the worker role, the claim with two concurrent workers, quota refund, backoff,
  exhaustion, expiry and lease takeover.
