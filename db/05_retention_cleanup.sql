-- Retention cleanup for wa_messages / wa_dead_letters, run nightly by pg_cron as a dedicated maintenance role.
-- Run as a superuser / owner. Requires pg_cron >= 1.5 (cron.alter_job username) and PostgreSQL 11+ (procedures).

CREATE EXTENSION IF NOT EXISTS pg_cron;

-- 1. Dedicated non-runtime role. BYPASSRLS is required because FORCE RLS applies even to table owners and
--    no tenant context is set during retention. It owns nothing and has only SELECT/DELETE on the two tables.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_maintenance') THEN
        CREATE ROLE wa_maintenance LOGIN BYPASSRLS;   -- pg_cron connects as the job user; no password, restrict in pg_hba.conf
    END IF;
    ALTER ROLE wa_maintenance LOGIN BYPASSRLS;   -- idempotent: fixes a role created earlier as NOLOGIN
END $$;

-- search_path is pinned on the role, NOT with a SET clause on the procedure: PostgreSQL forbids COMMIT inside a
-- routine that has a SET clause attached. All object references below are also schema-qualified.
ALTER ROLE wa_maintenance SET search_path = pg_catalog, public;
ALTER ROLE wa_maintenance SET lock_timeout = '5s';
ALTER ROLE wa_maintenance SET statement_timeout = '10min';

GRANT USAGE ON SCHEMA public TO wa_maintenance;
GRANT SELECT, DELETE ON public.wa_messages, public.wa_dead_letters TO wa_maintenance;
-- SELECT ... FOR UPDATE SKIP LOCKED needs UPDATE on at least one column; a single-column grant is the narrowest option.
GRANT UPDATE (id) ON public.wa_messages, public.wa_dead_letters TO wa_maintenance;

-- 2. Procedure (not a function) so each batch commits on its own: short locks, small WAL bursts, and a failure
--    keeps earlier batches. SECURITY INVOKER on purpose; transaction control is not allowed with a SET clause.
CREATE OR REPLACE PROCEDURE public.cleanup_wa_retention(
    p_message_retention_days INT DEFAULT 90,
    p_dlq_retention_days     INT DEFAULT 30,
    p_batch_size             INT DEFAULT 5000
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_msg_deleted BIGINT := 0;
    v_dlq_deleted BIGINT := 0;
    v_batch       BIGINT;
BEGIN
    IF p_message_retention_days < 1 OR p_dlq_retention_days < 1 OR p_batch_size < 1 THEN
        RAISE EXCEPTION 'retention days and batch size must be positive';
    END IF;

    LOOP
        WITH batch AS (
            SELECT id FROM public.wa_messages
            WHERE created_at < now() - make_interval(days => p_message_retention_days)
            ORDER BY created_at
            LIMIT p_batch_size
            FOR UPDATE SKIP LOCKED
        ), deleted AS (
            DELETE FROM public.wa_messages m USING batch b WHERE m.id = b.id RETURNING 1
        )
        SELECT count(*) INTO v_batch FROM deleted;
        v_msg_deleted := v_msg_deleted + v_batch;
        COMMIT;
        EXIT WHEN v_batch = 0;
    END LOOP;

    LOOP
        WITH batch AS (
            SELECT id FROM public.wa_dead_letters
            WHERE status IN ('resolved', 'exhausted')
              AND COALESCE(resolved_at, last_error_at, created_at)
                  < now() - make_interval(days => p_dlq_retention_days)
            LIMIT p_batch_size
            FOR UPDATE SKIP LOCKED
        ), deleted AS (
            DELETE FROM public.wa_dead_letters d USING batch b WHERE d.id = b.id RETURNING 1
        )
        SELECT count(*) INTO v_batch FROM deleted;
        v_dlq_deleted := v_dlq_deleted + v_batch;
        COMMIT;
        EXIT WHEN v_batch = 0;
    END LOOP;

    RAISE NOTICE 'wa retention: deleted % messages, % dead letters', v_msg_deleted, v_dlq_deleted;
END;
$$;

-- 3. Lock down execution: only the maintenance role.
REVOKE ALL ON PROCEDURE public.cleanup_wa_retention(INT, INT, INT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_bot_runtime') THEN
        REVOKE ALL ON PROCEDURE public.cleanup_wa_retention(INT, INT, INT) FROM wa_bot_runtime;
    END IF;
END $$;
GRANT EXECUTE ON PROCEDURE public.cleanup_wa_retention(INT, INT, INT) TO wa_maintenance;

-- 4. Schedule via pg_cron, owned by wa_maintenance (cron.schedule records current_user, so reassign explicitly).
-- Unschedule by job id: unschedule(name) only finds jobs owned by the current user, so a second run would fail.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'wa_retention_cleanup';

SELECT cron.alter_job(
    job_id   => cron.schedule('wa_retention_cleanup', '0 2 * * *', 'CALL public.cleanup_wa_retention(90, 30, 5000);'),
    username => 'wa_maintenance'
);
