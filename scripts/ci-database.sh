#!/usr/bin/env bash
# Builds a throwaway PostgreSQL 16 cluster with pg_cron, the roles from DEPLOY.md and every migration in db/.
# Used by CI; also works on any Debian/Ubuntu machine with postgresql-16 and postgresql-16-cron installed.
#   scripts/ci-database.sh          (re)create the cluster and migrate it
#   scripts/ci-database.sh drop     remove it
# Never point this at a real server: it only touches the cluster "16/wbtest" on port 55432.
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER=wbtest
PORT=55432
DB=whatsappbot
export PGPASSWORD=test   # local test cluster only

sudo pg_dropcluster --stop 16 "$CLUSTER" 2>/dev/null || true
[ "${1:-}" = drop ] && exit 0

sudo pg_createcluster 16 "$CLUSTER" --port "$PORT" \
  -o shared_preload_libraries=pg_cron -o cron.database_name="$DB" -o cron.use_background_workers=on \
  -o listen_addresses=localhost -o fsync=off >/dev/null
sudo pg_ctlcluster 16 "$CLUSTER" start
sudo -u postgres env -C / psql -p "$PORT" -qX -c "ALTER ROLE postgres PASSWORD 'test'"

run() { psql -h localhost -p "$PORT" -U postgres -d "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }
psql -h localhost -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB"

# Same roles as DEPLOY.md step 4, with a test password.
run <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE whatsappbot FROM PUBLIC;
CREATE ROLE wa_bot_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD 'test';
CREATE ROLE wa_ingress_router LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD 'test';
CREATE ROLE wa_billing_owner NOLOGIN BYPASSRLS;
CREATE ROLE wa_billing_webhook NOLOGIN;
CREATE ROLE wa_billing_app LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE wa_billing_webhook PASSWORD 'test';
CREATE ROLE wa_maintenance LOGIN BYPASSRLS;
CREATE ROLE wa_admin LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD 'test';
GRANT CONNECT ON DATABASE whatsappbot TO wa_bot_runtime, wa_ingress_router, wa_billing_app, wa_maintenance, wa_admin;
GRANT USAGE ON SCHEMA public
  TO wa_bot_runtime, wa_ingress_router, wa_billing_owner, wa_billing_webhook, wa_maintenance, wa_admin;
SQL

migrate() {
  local file
  for file in db/[0-9][0-9]_*.sql; do
    [ "$file" = db/02_pre_migration_audit.sql ] && continue
    # 01 moves the foreign keys once; it is not written to be repeated.
    [ "${1:-}" = again ] && [ "$file" = db/01_composite_fk_migration.sql ] && continue
    echo "migrate: $file"
    PGOPTIONS='-c client_min_messages=warning' run -o /dev/null -f "$file"
  done
}

# The audit must list no rows before 01 runs, so 00 goes first on its own.
PGOPTIONS='-c client_min_messages=warning' run -f db/00_base_schema.sql
audit=$(run -At -f db/02_pre_migration_audit.sql)
if [ -n "$audit" ]; then echo "preflight audit found rows: $audit"; exit 1; fi
migrate
echo "second run: migrations must be safe to repeat"
migrate again

# Remaining steps of DEPLOY.md step 5.
run <<'SQL'
CREATE ROLE wa_dlq_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE wa_dlq_worker PASSWORD 'test';
GRANT CONNECT ON DATABASE whatsappbot TO wa_dlq_app;
GRANT SELECT, INSERT, UPDATE ON wa_contacts, wa_messages, wa_dead_letters TO wa_bot_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO wa_bot_runtime;
GRANT SELECT, INSERT ON tenants, wa_phone_numbers TO wa_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO wa_admin;
GRANT EXECUTE ON FUNCTION resolve_wa_tenant(TEXT) TO wa_admin;
SQL
echo "ready: postgres://postgres:test@localhost:$PORT/$DB"
