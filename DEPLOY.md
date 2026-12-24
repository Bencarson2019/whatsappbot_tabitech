# Deploying on a Hostinger VPS

Step-by-step guide for running the whole stack on one Hostinger KVM VPS:

- **Node.js app** (`ingress/server.js`) under systemd, listening on `127.0.0.1:3000`
- **Retry worker** (`ingress/retry-worker.js`), a second systemd service that retries failed messages
- **PostgreSQL 16** with **pg_cron**, listening on `127.0.0.1:5432`
- **PgBouncer** in **transaction** pooling mode on `127.0.0.1:6432` (the app connects here)
- **Caddy** on ports 80/443 for automatic HTTPS, reverse-proxying to the app

Hostinger *shared* hosting cannot run this (no long-lived Node process, no Postgres, no custom roles). Keep the
shared plan for the domain and any marketing site; point a subdomain such as `api.example.com` at the VPS.

Everything in `<ANGLE_BRACKETS>` is a placeholder. Never commit real values. Generate each secret with
`openssl rand -hex 32` (hex avoids URL-encoding trouble in connection strings).

| Placeholder | Meaning |
| --- | --- |
| `<VPS_IP>` | Public IPv4 of the VPS |
| `api.example.com` | The subdomain that will serve the bot |
| `<ADMIN_SSH_USER>` | Your non-root login user on the VPS |
| `<PW_RUNTIME>`, `<PW_INGRESS>`, `<PW_BILLING>`, `<PW_ADMIN>`, `<PW_DLQ>` | Database passwords |
| `<META_APP_SECRET>`, `<WHATSAPP_TOKEN>`, `<WHATSAPP_VERIFY_TOKEN>` | Meta app values |
| `<ANTHROPIC_API_KEY>` | Anthropic API key |
| `<STRIPE_WEBHOOK_SECRET>`, `<PAYSTACK_SECRET_KEY>` | Billing provider secrets |
| `<ADMIN_API_TOKEN>` | Bearer token for the onboarding and portal API |

Order of work: [1 VPS](#1-provision-the-vps) → [2 hardening](#2-harden-the-server) →
[3 Postgres + pg_cron](#3-install-postgresql-16-and-pg_cron) → [4 roles](#4-create-the-database-and-roles) →
[5 migrations](#5-run-the-preflight-audit-and-migrations) → [6 PgBouncer](#6-pgbouncer-transaction-mode) →
[7 app + env](#7-install-the-app-and-its-environment) → [8 systemd](#8-systemd-unit) → [9 Caddy](#9-caddy-https) →
[10 Meta webhook](#10-meta-whatsapp-setup) → [11 billing webhooks](#11-billing-webhooks) →
[12 templates](#12-message-template-approval) → [13 backups](#13-backups) → [14 smoke test](#14-smoke-test-on-a-staging-tenant) →
[15 go-live checklist](#15-go-live-checklist).

---

## 0. Known gaps to close before go-live

Read these first. Items 1, 2 and 3 are done; items 4 and 5 still apply.

1. **Base schema: done.** `db/00_base_schema.sql` creates the base tables with row-level security. Run it first, as shown
   in [step 5](#5-run-the-preflight-audit-then-the-migrations).
2. **pg_cron jobs as `wa_maintenance`: done.** The role has `LOGIN` with no password, pg_hba rejects it and pg_cron
   uses background workers ([step 3](#3-install-postgresql-16-and-pg_cron), [step 4](#4-create-the-database-and-roles)).
   Tested with a real scheduled run on PostgreSQL 16.
3. **Past-due notices and renewal reminders: done.** The app sends them once `db/08` is installed, the settings in
   [step 7](#7-install-the-app-and-its-environment) are filled in and Meta has approved the templates
   ([step 12](#12-message-template-approval)).
4. **Portal is internal-only.** It uses one shared `ADMIN_API_TOKEN` and takes `tenant_id` from the request.
   Do not give that token to tenants.
5. **In-memory queue.** A crash between the 200 ACK and the reply loses that reply. Restarts during traffic
   (deploys) finish the messages in progress first. Failures the app catches are retried by the retry worker
   ([step 8](#8-systemd-unit)).

---

## 1. Provision the VPS

1. In hPanel, buy a **KVM** VPS. KVM 2 (2 vCPU / 8 GB RAM) is a comfortable start; KVM 1 works for a pilot.
2. OS template: **Ubuntu 24.04 LTS** (plain OS, no control panel). Choose the region closest to your users.
3. Set a strong root password and **add your SSH public key** during setup.
4. In your DNS (Hostinger DNS zone or wherever the domain lives), add:
   - `A    api.example.com  → <VPS_IP>`
   - `AAAA api.example.com  → <VPS_IPv6>` (only if you will also open IPv6 in the firewall)
5. Wait until `dig +short api.example.com` returns `<VPS_IP>` before step 9 (Caddy needs it for the certificate).

## 2. Harden the server

Log in once as root (`ssh root@<VPS_IP>`), then:

```bash
apt update && apt full-upgrade -y
timedatectl set-timezone UTC

# Non-root admin user with your SSH key
adduser <ADMIN_SSH_USER>
usermod -aG sudo <ADMIN_SSH_USER>
rsync --archive --chown=<ADMIN_SSH_USER>:<ADMIN_SSH_USER> ~/.ssh /home/<ADMIN_SSH_USER>
```

Open a **second** terminal and confirm `ssh <ADMIN_SSH_USER>@<VPS_IP>` and `sudo -v` work before continuing.

```bash
# SSH: keys only, no root login
sudo tee /etc/ssh/sshd_config.d/10-hardening.conf >/dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
X11Forwarding no
EOF
sudo sshd -t && sudo systemctl reload ssh

# Firewall: only SSH and HTTP(S). Postgres, PgBouncer and the app stay on localhost.
sudo apt install -y ufw
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable

# Brute-force protection and automatic security updates
sudo apt install -y fail2ban unattended-upgrades
sudo systemctl enable --now fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades   # answer "Yes"
```

If you also enable Hostinger's own VPS firewall in hPanel, mirror the same rules there (22, 80, 443 only).

Add swap on small plans so a spike doesn't trigger the OOM killer:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Install PostgreSQL 16 and pg_cron

Use the PostgreSQL project's apt repository (PGDG) so Postgres, pg_cron and PgBouncer come from one source.

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh   # press Enter to add the repo
sudo apt install -y postgresql-16 postgresql-16-cron pgbouncer
```

Configure Postgres (`/etc/postgresql/16/main/conf.d/10-whatsappbot.conf`):

```bash
sudo tee /etc/postgresql/16/main/conf.d/10-whatsappbot.conf >/dev/null <<'EOF'
listen_addresses = 'localhost'
password_encryption = 'scram-sha-256'

# pg_cron
shared_preload_libraries = 'pg_cron'
cron.database_name = 'whatsappbot'
cron.timezone = 'UTC'
cron.use_background_workers = on     # jobs run in-process, no TCP login (see gap 2)
max_worker_processes = 16            # pg_cron background workers come from this pool
cron.max_running_jobs = 4

# Small-VPS tuning (8 GB RAM; halve for 4 GB)
shared_buffers = 2GB
effective_cache_size = 6GB
work_mem = 16MB
maintenance_work_mem = 512MB
max_connections = 100                # PgBouncer keeps the real count low

# Safety and visibility
idle_in_transaction_session_timeout = '60s'
log_min_duration_statement = 500
log_lock_waits = on
EOF
sudo systemctl restart postgresql@16-main
sudo -u postgres psql -c "SHOW shared_preload_libraries;"   # must show pg_cron
```

pg_cron's extension itself is created by `db/05_retention_cleanup.sql` in step 5, inside `cron.database_name`.

## 4. Create the database and roles

Run as the `postgres` superuser. Create login passwords interactively with `\password` so they never land
in shell history.

```bash
sudo -u postgres psql
```

```sql
CREATE DATABASE whatsappbot;
\c whatsappbot

-- Lock down the public schema (already the default on PG15+, made explicit here).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE whatsappbot FROM PUBLIC;

-- 1. App runtime: RLS-bound, every tenant query goes through set_config('app.current_tenant_id', ..., true).
CREATE ROLE wa_bot_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\password wa_bot_runtime

-- 2. Ingress router: only resolves phone_number_id -> tenant and applies delivery statuses (definer functions).
CREATE ROLE wa_ingress_router LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\password wa_ingress_router

-- 3. Billing function owner (owns the SECURITY DEFINER functions; never logs in).
CREATE ROLE wa_billing_owner NOLOGIN BYPASSRLS;

-- 4. Billing webhook group role + the login the app uses for /webhooks/billing/*.
CREATE ROLE wa_billing_webhook NOLOGIN;
CREATE ROLE wa_billing_app LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE wa_billing_webhook;
\password wa_billing_app

-- 5. Maintenance (retention + rollover via pg_cron). LOGIN only so pg_cron can start a session as it;
--    it has NO password and pg_hba rejects it, so nobody can connect as it from outside.
CREATE ROLE wa_maintenance LOGIN BYPASSRLS;

-- 6. Admin: onboarding inserts tenants/phone numbers under FORCE RLS, so it needs BYPASSRLS.
--    Used only by /api/admin/tenants/onboard. Never use it as the runtime role.
CREATE ROLE wa_admin LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
\password wa_admin

GRANT CONNECT ON DATABASE whatsappbot
  TO wa_bot_runtime, wa_ingress_router, wa_billing_app, wa_maintenance, wa_admin;
GRANT USAGE ON SCHEMA public
  TO wa_bot_runtime, wa_ingress_router, wa_billing_owner, wa_billing_webhook, wa_maintenance, wa_admin;
\q
```

Creating these roles **before** the migrations matters: `03` and `04` grant `EXECUTE` to `wa_ingress_router`
only if it already exists, and `03` requires `wa_bot_runtime` to exist.

Reject direct logins for the maintenance and owner roles. Put these lines **at the top** of the rules in
`/etc/postgresql/16/main/pg_hba.conf` (first match wins):

```
# whatsappbot: roles that must never log in over a socket or TCP
local   all   wa_maintenance                 reject
host    all   wa_maintenance   0.0.0.0/0     reject
host    all   wa_maintenance   ::/0          reject
local   all   wa_billing_owner               reject
host    all   wa_billing_owner 0.0.0.0/0     reject
host    all   wa_billing_owner ::/0          reject
```

The stock Ubuntu rules below them (`local all postgres peer`, `host all all 127.0.0.1/32 scram-sha-256`) stay.
Reload: `sudo systemctl reload postgresql@16-main`.

## 5. Run the preflight audit, then the migrations

Get the code onto the server first (see [step 7](#7-install-the-app-and-its-environment) for the clone), then
run every file as the `postgres` superuser **directly on port 5432** (never through PgBouncer). Each file
manages its own transactions; do not add `--single-transaction` (`01` uses `CREATE INDEX CONCURRENTLY`).

```bash
cd /opt/whatsappbot/app
PSQL="sudo -u postgres psql -d whatsappbot -v ON_ERROR_STOP=1 -X"

# 0. Base tables (safe to run again on an existing database)
$PSQL -f db/00_base_schema.sql

# 1. Preflight audit. Must print ZERO rows. Runs as superuser, so FORCE RLS can't hide other tenants' rows.
$PSQL -f db/02_pre_migration_audit.sql
```

If the audit prints any `tenant_mismatch` or `orphaned_contact_id` rows, **stop** and repair them first,
or `VALIDATE CONSTRAINT` in `01` will fail.

```bash
# 2. Composite (contact_id, tenant_id) FKs
$PSQL -f db/01_composite_fk_migration.sql
# 3. Tenants, quota, billing transitions, definer functions + grants
$PSQL -f db/03_tenants_quota_billing.sql
# 4. billing_notifications + claim_past_due_notice
$PSQL -f db/04_billing_notifications.sql
# 5. Retention procedure + pg_cron job (creates the pg_cron extension)
$PSQL -f db/05_retention_cleanup.sql
# 6. Voice-note transcription
$PSQL -f db/06_audio_transcription.sql
# 7. Flutterwave / Tranzak monthly billing (also schedules the hourly rollover job)
$PSQL -f db/07_prepaid_mobile_money_billing.sql
# 8. Renewal reminders, past-due notices and Pay now links
$PSQL -f db/08_billing_notices.sql
# 9. Per-tenant WhatsApp tokens (needed: every client is on its own Meta Business account)
$PSQL -f db/09_tenant_whatsapp_tokens.sql
# 10. Retry schedule and roles for the retry worker
$PSQL -f db/10_dead_letter_retry.sql
# 11. 14-day free trial. Must come after 03 and 07: run it again if you ever re-run either of them
$PSQL -f db/11_free_trial_end.sql
# 12. Staff inbox: client logins, sessions, delivery status
$PSQL -f db/12_staff_inbox.sql
# 14. Billing fixes. Must come after 03, 07, 08 and 11: run it again if you ever re-run one of them
$PSQL -f db/14_billing_fixes.sql
# 15. Inbox team tools: labels, notes, quick replies, files
$PSQL -f db/15_team_tools.sql
# 16. Campaigns: marketing consent, templates, campaigns. Run db/12 again first if this database had it before db/16
$PSQL -f db/16_campaigns.sql
# 17. Clients connect their own WhatsApp number on /connect
$PSQL -f db/17_connect_whatsapp.sql
# 18. Automation: documents, chat menus, follow-ups, sharing chats, Pabbly events
$PSQL -f db/18_automation.sql
# 19. Pictures in campaigns, and who answered a campaign
$PSQL -f db/19_campaign_pictures.sql
# 20. Yearly plans. Required by the payment code, even without yearly prices. Run it again if you ever re-run db/14
$PSQL -f db/20_yearly_plans.sql
# 21. Forms inside WhatsApp
$PSQL -f db/21_forms.sql
# 22. Catalogue orders and payment links (docs/sales.md)
$PSQL -f db/22_sales.sql
# 23. Which ad a customer came from
$PSQL -f db/23_ad_source.sql
# 24. Several WhatsApp numbers per client (docs/several-numbers.md)
$PSQL -f db/24_several_numbers.sql
```

Create the retry worker's login (`db/10` creates the `wa_dlq_worker` group role it belongs to):

```sql
-- sudo -u postgres psql -d whatsappbot
CREATE ROLE wa_dlq_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE wa_dlq_worker;
\password wa_dlq_app
GRANT CONNECT ON DATABASE whatsappbot TO wa_dlq_app;
```

Add its owner role, and the inbox's `wa_portal_owner`, to the reject block at the top of `pg_hba.conf` (step 4), then run
`sudo systemctl reload postgresql@16-main`:

```
local   all   wa_dlq_owner                   reject
host    all   wa_dlq_owner     0.0.0.0/0     reject
host    all   wa_dlq_owner     ::/0          reject
local   all   wa_portal_owner                reject
host    all   wa_portal_owner  0.0.0.0/0     reject
host    all   wa_portal_owner  ::/0          reject
```

Grants the migrations don't cover (base tables and the admin role):

```sql
-- sudo -u postgres psql -d whatsappbot
-- wa_bot_runtime already has what it needs from db/00 (on purpose, it cannot rewrite wa_messages).
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO wa_bot_runtime;

GRANT SELECT, INSERT ON tenants, wa_phone_numbers TO wa_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO wa_admin;
GRANT EXECUTE ON FUNCTION resolve_wa_tenant(TEXT) TO wa_admin;
```

Hourly billing rollover: `db/07` already schedules this job. Run the block below only if the job is missing from
`cron.job`:

```sql
SELECT cron.alter_job(
  job_id   => cron.schedule('wa_billing_rollover', '15 * * * *', 'SELECT public.rollover_tenant_billing_periods();'),
  username => 'wa_maintenance'
);
```

Verify:

```sql
-- FORCE RLS on every tenant table (all rows must be t / t)
SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
WHERE relname IN ('tenants','wa_contacts','wa_messages','wa_dead_letters','billing_notifications');

-- Runtime roles must NOT bypass RLS; only owner/maintenance/admin may
SELECT rolname, rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname LIKE 'wa_%' ORDER BY 1;

-- Function grants
SELECT p.proname, r.rolname
FROM pg_proc p CROSS JOIN pg_roles r
WHERE p.proname IN ('resolve_wa_tenant','consume_tenant_ai_quota','refund_tenant_ai_quota',
                    'apply_billing_transition','apply_billing_notification_status','claim_past_due_notice')
  AND r.rolname IN ('wa_bot_runtime','wa_ingress_router','wa_billing_webhook','wa_admin')
  AND has_function_privilege(r.oid, p.oid, 'EXECUTE')
ORDER BY 1, 2;
-- Expect: apply_billing_transition ONLY for wa_billing_webhook (never runtime or ingress).

-- pg_cron jobs run as wa_maintenance
SELECT jobid, jobname, schedule, username, active FROM cron.job;

-- After the first 02:00 UTC run, check the job log (status must be 'succeeded')
SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
```

## 6. PgBouncer (transaction mode)

The app keeps no session state: tenant context is set per transaction with
`BEGIN; SELECT set_config('app.current_tenant_id', $1, true); …; COMMIT;`, which is what makes transaction
pooling safe. Never use `SET` (without `LOCAL`) or session advisory locks in app code.

Build the auth file from the SCRAM secrets Postgres already stores (no plaintext passwords on disk):

```bash
sudo -u postgres psql -d whatsappbot -AtX -c "
  SELECT format('\"%s\" \"%s\"', rolname, rolpassword) FROM pg_authid
  WHERE rolname IN ('wa_bot_runtime','wa_ingress_router','wa_billing_app','wa_admin','wa_dlq_app');" \
| sudo tee /etc/pgbouncer/userlist.txt >/dev/null
sudo chown postgres:postgres /etc/pgbouncer/userlist.txt
sudo chmod 600 /etc/pgbouncer/userlist.txt
```

Re-run that whenever you change one of those passwords. `/etc/pgbouncer/pgbouncer.ini`:

```ini
[databases]
whatsappbot = host=127.0.0.1 port=5432 dbname=whatsappbot

[pgbouncer]
listen_addr = 127.0.0.1
listen_port = 6432
unix_socket_dir = /var/run/postgresql

auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt

pool_mode = transaction
max_client_conn = 300
default_pool_size = 15
min_pool_size = 2
reserve_pool_size = 5
server_idle_timeout = 300
query_wait_timeout = 30
ignore_startup_parameters = extra_float_digits,options

logfile = /var/log/postgresql/pgbouncer.log
pidfile = /var/run/postgresql/pgbouncer.pid
```

```bash
sudo systemctl enable --now pgbouncer
sudo systemctl restart pgbouncer
psql "postgres://wa_bot_runtime@127.0.0.1:6432/whatsappbot" -c "SELECT current_user;"   # prompts for password
```

Pools are per (database, user), so `ALTER ROLE … SET` settings still apply to each role's server connections.
pg_cron does **not** go through PgBouncer.

## 7. Install the app and its environment

```bash
# Node.js 24 LTS (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git
node -v   # >= 20 is required by package.json

# Dedicated, unprivileged service user
sudo useradd --system --home /opt/whatsappbot --shell /usr/sbin/nologin wabot
sudo mkdir -p /opt/whatsappbot /etc/whatsappbot
sudo chown wabot:wabot /opt/whatsappbot

# Code (read-only deploy key or HTTPS token for a private repo)
sudo -u wabot git clone --branch main https://github.com/bencarson2019/whatsappbot_tabitech.git /opt/whatsappbot/app
cd /opt/whatsappbot/app
sudo -u wabot npm ci --omit=dev
sudo -u wabot npm run check
```

Environment file `/etc/whatsappbot/app.env` (root-owned, readable only by the service group):

```bash
sudo install -m 640 -o root -g wabot /dev/null /etc/whatsappbot/app.env
sudo nano /etc/whatsappbot/app.env
```

```ini
NODE_ENV=production
PORT=3000
# Exactly one proxy (Caddy) in front of the app
TRUST_PROXY=1

# Meta / WhatsApp Cloud API
META_APP_SECRET=<META_APP_SECRET>
WHATSAPP_TOKEN=<WHATSAPP_TOKEN>
WHATSAPP_VERIFY_TOKEN=<WHATSAPP_VERIFY_TOKEN>
GRAPH_API_VERSION=v26.0
# Encrypts each client's WhatsApp token. Needed for clients: each one is on its own WABA (docs/per-tenant-whatsapp-tokens.md).
# Generate with: echo "k1:$(openssl rand -base64 32)"  — keep a copy outside the server.
WA_TOKEN_KEYS=k1:<BASE64_32_BYTES>
# Clients connect their own number on /connect. Add these once Meta has approved the app (docs/connect-whatsapp.md).
# META_APP_ID=<APP_ID>
# META_SIGNUP_CONFIG_ID=<CONFIGURATION_ID>

# Anthropic
ANTHROPIC_API_KEY=<ANTHROPIC_API_KEY>
ANTHROPIC_MODEL=claude-sonnet-5-5
# How long the model thinks before replying (low, medium, high). Leave empty only for older models that reject it.
ANTHROPIC_EFFORT=low

# Postgres via PgBouncer (port 6432). One login per role.
DATABASE_URL=postgres://wa_bot_runtime:<PW_RUNTIME>@127.0.0.1:6432/whatsappbot
INGRESS_DATABASE_URL=postgres://wa_ingress_router:<PW_INGRESS>@127.0.0.1:6432/whatsappbot
BILLING_DATABASE_URL=postgres://wa_billing_app:<PW_BILLING>@127.0.0.1:6432/whatsappbot
ADMIN_DATABASE_URL=postgres://wa_admin:<PW_ADMIN>@127.0.0.1:6432/whatsappbot

# Billing (set the providers you use; at least one is required when BILLING_DATABASE_URL is set)
STRIPE_WEBHOOK_SECRET=<STRIPE_WEBHOOK_SECRET>
PAYSTACK_WEBHOOK_SECRET=<PAYSTACK_SECRET_KEY>
# Provider price/plan id -> plan code. Quotas are decided server-side from this map.
BILLING_PLAN_MAP={"<stripe_price_id_starter>":"starter","<stripe_price_id_growth>":"growth","<paystack_plan_code_pro>":"pro"}

# Flutterwave / Tranzak (docs/billing-mobile-money.md): add these, and use this BILLING_PLAN_MAP instead of the example
# above (add your Stripe/Paystack ids to the same map if you use them)
# BILLING_PLAN_MAP={"XAF:10000":"starter","XAF:25000":"growth","XAF:90000":"pro"}
# Optional yearly plans: the amount for 12 months, per plan. Leave out to sell monthly only. Current prices:
# BILLING_YEARLY_PRICES={"starter":110000,"growth":275000,"pro":990000}
# FLUTTERWAVE_WEBHOOK_HASH=<FLUTTERWAVE_WEBHOOK_HASH>
# FLUTTERWAVE_SECRET_KEY=<FLUTTERWAVE_SECRET_KEY>
# TRANZAK_WEBHOOK_AUTH_KEY=<TRANZAK_WEBHOOK_AUTH_KEY>
# TRANZAK_APP_ID=<TRANZAK_APP_ID>
# TRANZAK_APP_KEY=<TRANZAK_APP_KEY>

# Pay now links and WhatsApp billing notices (docs/billing-notices.md)
# PAY_LINK_SECRET=<PAY_LINK_SECRET>
# PUBLIC_BASE_URL=https://api.example.com
# PUBLIC_BASE_URL and WA_TOKEN_KEYS also switch on payment links for clients' own Tranzak accounts (docs/sales.md)
# BILLING_NOTICE_PHONE_NUMBER_ID=<YOUR_OWN_PHONE_NUMBER_ID>

# Voice notes, optional (docs/voice-notes.md)
# ELEVENLABS_API_KEY=<ELEVENLABS_API_KEY>

# "Forgot password" codes for the staff inbox (docs/inbox.md). Any SMTP mailbox works; without these it is off.
# SMTP_HOST=<SMTP_HOST>
# SMTP_PORT=465
# SMTP_USER=noreply@tabitech.org
# SMTP_PASSWORD=<SMTP_PASSWORD>
# MAIL_FROM=WA Desk AI <noreply@tabitech.org>

# Admin API (onboarding + internal portal)
ADMIN_API_TOKEN=<ADMIN_API_TOKEN>

# Retry worker (docs/retry-worker.md lists the optional DLQ_* settings)
DLQ_DATABASE_URL=postgres://wa_dlq_app:<PW_DLQ>@127.0.0.1:6432/whatsappbot

# Worker queue
WORKER_CONCURRENCY=8
MAX_QUEUED_EVENTS=1000
```

Notes:
- Leave `BILLING_DATABASE_URL` unset to disable `/webhooks/billing/*`; leave `ADMIN_API_TOKEN` unset to disable the
  admin API entirely.
- `WORKER_CONCURRENCY` × pools should stay below `default_pool_size` per role in PgBouncer.
- Never put this file in the repo (`.env` is already in `.gitignore`).

## 8. systemd unit

`/etc/systemd/system/whatsappbot.service`:

```ini
[Unit]
Description=WhatsApp bot ingress (Node.js)
After=network-online.target pgbouncer.service postgresql@16-main.service
Wants=network-online.target
Requires=pgbouncer.service

[Service]
Type=simple
User=wabot
Group=wabot
WorkingDirectory=/opt/whatsappbot/app
EnvironmentFile=/etc/whatsappbot/app.env
ExecStart=/usr/bin/node ingress/server.js
Restart=always
RestartSec=3
# Let in-flight replies finish on stop/restart
KillSignal=SIGTERM
TimeoutStopSec=75

# Hardening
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
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

Don't add `MemoryDenyWriteExecute=yes`: V8's JIT needs writable and executable memory.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now whatsappbot
sudo systemctl status whatsappbot
journalctl -u whatsappbot -f          # logs
curl -s http://127.0.0.1:3000/health  # {"ok":true}
```

Port 3000 is blocked by UFW, so only Caddy can reach it.

Retry worker: create `/etc/systemd/system/whatsappbot-retry.service` with the unit in
[docs/retry-worker.md](docs/retry-worker.md#3-systemd-service), then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now whatsappbot-retry
journalctl -u whatsappbot-retry -f    # "dlq retry worker ... starting"
```

Deploying an update:

```bash
cd /opt/whatsappbot/app
sudo -u wabot git pull --ff-only
sudo -u wabot npm ci --omit=dev && sudo -u wabot npm run check
# run any new db/ files as in step 5, BEFORE restarting
sudo systemctl restart whatsappbot whatsappbot-retry
```

To have GitHub do this after every checked change to `main`, with automatic rollback, see [docs/ci-cd.md](docs/ci-cd.md).

Block addresses that keep guessing the admin token (uses the fail2ban from step 2):

```bash
cd /opt/whatsappbot/app/ops/fail2ban
sudo install -m 644 filter-whatsappbot.conf /etc/fail2ban/filter.d/whatsappbot.conf
sudo install -m 644 jail-whatsappbot.conf /etc/fail2ban/jail.d/whatsappbot.conf
sudo systemctl restart fail2ban && sudo fail2ban-client status whatsappbot
```

## 9. Caddy (HTTPS)

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

`/etc/caddy/Caddyfile`:

```caddy
{
	email <OPS_EMAIL>
}

api.example.com {
	encode zstd gzip

	# The app enforces its own limits (1 MB WhatsApp, 256 KB billing, 16 MB inbox files, 10 MB documents); this is an outer cap.
	@files path /api/inbox/conversations/*/files /api/inbox/documents/file /api/inbox/images
	@notfiles not path /api/inbox/conversations/*/files /api/inbox/documents/file /api/inbox/images
	request_body @files {
		max_size 17MB
	}
	request_body @notfiles {
		max_size 2MB
	}

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server
	}

	reverse_proxy 127.0.0.1:3000 {
		health_uri /health
		health_interval 30s
	}

	log {
		output file /var/log/caddy/api.log {
			roll_size 50MiB
			roll_keep 10
		}
	}
}
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -s https://api.example.com/health   # {"ok":true}, valid certificate
```

Caddy obtains and renews the Let's Encrypt certificate automatically once DNS points at the VPS and port 80/443
are open. CSP and the other security headers come from the app, so don't add a second CSP in Caddy.

## 10. Meta (WhatsApp) setup

This step sets up **your own** app and WABA, which carry the platform billing number and test numbers. Each client's
number goes in the **client's own** WABA: the client pays Meta directly with its own card, and you do that setup for a
one-time fee. See [docs/per-tenant-whatsapp-tokens.md](docs/per-tenant-whatsapp-tokens.md).

1. **App.** In Meta for Developers, use a Business-type app with the **WhatsApp** product added, linked to your
   WhatsApp Business Account (WABA).
2. **App secret.** App settings → Basic → App secret → `META_APP_SECRET`. The app verifies
   `X-Hub-Signature-256` with it over the raw body before anything touches Postgres.
3. **Permanent token.** Business Settings → Users → System users → add an admin system user, assign the app and
   the WABA, then **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`, no
   expiry → `WHATSAPP_TOKEN`. (The 24-hour token on the API Setup page is only for testing.)
4. **Verify token.** Choose a random string (`openssl rand -hex 32`) → `WHATSAPP_VERIFY_TOKEN`, then restart the app.
5. **Webhook.** WhatsApp → Configuration → Webhook → Edit:
   - Callback URL: `https://api.example.com/webhooks/whatsapp`
   - Verify token: the same `<WHATSAPP_VERIFY_TOKEN>`
   - Click **Verify and save**. Meta calls `GET /webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`
     and the app echoes the challenge.
6. **Fields.** In Webhook fields, **Subscribe** to `messages` (inbound messages *and* delivery `statuses` arrive
   on this field), and to `user_preferences` (a customer stopping offers inside WhatsApp; see `docs/campaigns.md`).
7. **Subscribe the app to the WABA** (needed for real numbers, not only the test number):
   ```bash
   curl -X POST "https://graph.facebook.com/v26.0/<WABA_ID>/subscribed_apps" \
     -H "Authorization: Bearer <WHATSAPP_TOKEN>"
   ```
8. **Phone numbers.** Each tenant's number has a `phone_number_id` (WhatsApp → API Setup). That id is what
   `resolve_wa_tenant()` routes on; you register it per tenant through onboarding (step 14).
9. Take the app **Live** (App Mode) once the privacy policy URL and business verification are done; in
   Development mode only test numbers receive messages.

## 11. Billing webhooks

Webhooks are verified on the raw body, deduplicated by `(provider, event_id)` and applied atomically by
`apply_billing_transition()` as `wa_billing_app` (member of `wa_billing_webhook`).

**Stripe** — Dashboard → Developers → Webhooks → Add endpoint:
- URL: `https://api.example.com/webhooks/billing/stripe`
- Events: `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`
- Copy the endpoint's **Signing secret** (`whsec_…`) → `STRIPE_WEBHOOK_SECRET`.
- When creating Checkout sessions / subscriptions, set `metadata.tenant_id` (on the subscription, via
  `subscription_data.metadata`) to the tenant's UUID. Map each Price id to a plan in `BILLING_PLAN_MAP`.

**Paystack** — Settings → API Keys & Webhooks:
- Webhook URL: `https://api.example.com/webhooks/billing/paystack`
- Paystack signs with your **secret key** (HMAC-SHA512), so `PAYSTACK_WEBHOOK_SECRET` = your live secret key.
- Handled events: `charge.success`, `invoice.payment_failed`, `subscription.create`, `subscription.disable`.
- Pass `metadata.tenant_id` when initializing transactions/subscriptions. Map plan codes in `BILLING_PLAN_MAP`.

Test before going live: Stripe CLI `stripe trigger invoice.paid` against a test-mode endpoint, or Paystack's
test mode. Unknown event types return `200 {"ignored":true}`; bad signatures return 401.

## 12. Message template approval

The bot can only send free-form replies inside the 24-hour customer service window. Billing notices (sent
outside it) need an approved template.

1. WhatsApp Manager → Message templates → **Create template**.
2. Category **Utility**, name **`billing_paused_notice`**, language **English (`en`)** (these are the defaults
   in `billing_notifications`; add more languages under the same name if tenants need them).
3. Use the wording, variables and Pay now button in [docs/billing-notices.md](docs/billing-notices.md): the app fills in
   exactly those. Keep it transactional, no promotions.
4. Submit with sample values. Approval usually takes minutes to a day; a rejected template can be edited and
   resubmitted.
5. Create `billing_renewal_reminder` as well, and create both templates in French and English. The app sends them
   automatically once Meta approves them.

## 13. Backups

Three layers:

1. **Hostinger VPS snapshots/backups** (hPanel → VPS → Backups / Snapshot). Good for whole-machine rollback; take
   a manual snapshot before every migration.
2. **Nightly logical dump**, kept on the box for 7 days:

   ```bash
   sudo install -d -o postgres -g postgres -m 700 /var/backups/whatsappbot
   sudo tee /etc/cron.d/whatsappbot-backup >/dev/null <<'EOF'
   30 3 * * * postgres pg_dump -d whatsappbot -Fc -Z 6 -f /var/backups/whatsappbot/whatsappbot-$(date +\%F).dump && find /var/backups/whatsappbot -name '*.dump' -mtime +7 -delete
   35 3 * * * postgres pg_dumpall --globals-only > /var/backups/whatsappbot/globals-$(date +\%F).sql && find /var/backups/whatsappbot -name 'globals-*.sql' -mtime +7 -delete
   EOF
   ```

   `globals` keeps roles (with password hashes), so treat it as secret.
3. **Off-site copy**, encrypted, to object storage you control (Backblaze B2, S3, Cloudflare R2…), e.g. with
   `rclone` + `age`:

   ```bash
   age -r <AGE_PUBLIC_KEY> -o /tmp/wb.dump.age /var/backups/whatsappbot/whatsappbot-$(date +%F).dump
   rclone copy /tmp/wb.dump.age <REMOTE>:whatsappbot-backups/ && rm /tmp/wb.dump.age
   ```

   Keep the `age` private key off the VPS.

**Test a restore monthly** into a scratch database:

```bash
sudo -u postgres createdb wb_restore_test
sudo -u postgres pg_restore -d wb_restore_test --no-owner /var/backups/whatsappbot/whatsappbot-<DATE>.dump
sudo -u postgres psql -d wb_restore_test -c "SELECT count(*) FROM tenants;"
sudo -u postgres dropdb wb_restore_test
```

For point-in-time recovery later, add pgBackRest with WAL archiving to the same object storage.

## 14. Smoke test on a staging tenant

Never point the smoke test at a real tenant's number: it creates a contact and message, and consumes AI quota.

1. **Staging number.** Use Meta's test phone number (WhatsApp → API Setup) or a dedicated staging number, and note
   its `phone_number_id`.
2. **Onboard a staging tenant** (from your laptop; the token stays in your shell, not in a browser's storage):

   ```bash
   curl -s https://api.example.com/api/admin/tenants/onboard \
     -H "Authorization: Bearer <ADMIN_API_TOKEN>" -H "Content-Type: application/json" \
     -d '{"business_name":"STAGING - smoke","plan_code":"starter","subscription_status":"trialing",
          "phone_number_id":"<STAGING_PHONE_NUMBER_ID>","display_phone_number":"<STAGING_DISPLAY_NUMBER>"}'
   ```

   Expect `201` and `"smoke_check":{"routing_resolved":true,"has_quota":true}`.
3. **Run the script** from a checkout of the repo:

   ```bash
   WEBHOOK_URL=https://api.example.com/webhooks/whatsapp \
   META_APP_SECRET=<META_APP_SECRET> \
   PHONE_NUMBER_ID=<STAGING_PHONE_NUMBER_ID> \
   WHATSAPP_VERIFY_TOKEN=<WHATSAPP_VERIFY_TOKEN> \
   bash tests/smoke-test.sh
   ```

   Expected: `no-sig 401`, `bad-sig 401`, `valid 200`, `replay 200`, both verify-handshake checks pass, and
   `All checks passed`. To keep `META_APP_SECRET` out of shell history, `read -s META_APP_SECRET; export META_APP_SECRET` first.
4. **Check dedupe in the database** (on the VPS, as superuser so RLS doesn't hide rows):

   ```sql
   SELECT wa_message_id, count(*) FROM wa_messages
   WHERE wa_message_id LIKE 'wamid.SMOKE_%' AND role = 'user'
   GROUP BY 1 ORDER BY 1 DESC LIMIT 5;     -- each wamid must appear exactly once
   SELECT failed_stage, error_message FROM wa_dead_letters ORDER BY last_error_at DESC NULLS LAST LIMIT 5;
   ```

   The fake sender `237611111111` can't receive messages, so expect a `whatsapp_send` dead letter and a refunded
   quota unit; that still proves routing, RLS, quota and Claude end to end.
5. **Real round trip.** Add your own phone as a test recipient in API Setup, message the staging number, and
   confirm a reply arrives. Send a message that should trigger escalation and confirm the contact is paused
   (`bot_paused = true`) and no `[HANDOFF]` text reaches the phone.
6. Clean up when done. This also deletes the staging tenant's phone numbers, contacts and
   messages.

   ```sql
   DELETE FROM tenants WHERE business_name = 'STAGING - smoke';
   ```

## 15. Go-live checklist

- [ ] All files `db/00` to `db/12`, then `db/14` to `db/24`, run; base schema and pg_cron job verified (`cron.job_run_details` shows a successful run)
- [ ] `ssh root@` refused, password SSH refused, `ufw status` shows only 22/80/443
- [ ] `psql` from outside the VPS to 5432/6432 times out
- [ ] RLS query in step 5 shows `t / t` for all five tables; runtime and ingress roles have `rolbypassrls = f`
- [ ] `apply_billing_transition` executable only by `wa_billing_webhook`
- [ ] `https://api.example.com/health` OK with a valid certificate
- [ ] `systemctl is-active whatsappbot whatsappbot-retry` prints `active` twice
- [ ] Meta webhook verified, `messages` and `user_preferences` fields subscribed, app subscribed to the WABA, app in Live mode
- [ ] `WA_TOKEN_KEYS` set, with a copy kept outside the server
- [ ] For each client: own token stored, and an active payment method on the client's WABA
- [ ] Stripe/Paystack test events return 200 and appear in `billing_events` with status `applied`
- [ ] `billing_paused_notice` and `billing_renewal_reminder` templates approved in French and English
- [ ] Inbox: first owner login created from `/portal`, a reset code received by email, a takeover tested with a real phone
- [ ] `fail2ban-client status whatsappbot` works, and you have read [docs/breach-response.md](docs/breach-response.md)
- [ ] Nightly dump present, off-site copy present, one restore tested
- [ ] Smoke test passed on the staging tenant, staging tenant deleted
- [ ] Hostinger snapshot taken after the first clean deploy
