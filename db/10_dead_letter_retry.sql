-- Dead-letter retry worker: retry schedule and lease columns on wa_dead_letters, the cross-tenant claim function,
-- and the worker's least-privilege roles. Run as the table owner / superuser after 00-09. Idempotent.
--
-- Status lifecycle (columns from 00_base_schema.sql):
--   pending   -> waiting until next_attempt_at
--   retrying  -> claimed by a worker until locked_until (a crashed worker's rows become claimable again after it)
--   resolved  -> nothing left to do (replied, already answered, superseded, bot paused, ...); see resolution
--   exhausted -> gave up (max_retries reached, too old to answer, or not recoverable); see resolution
-- retry_count is incremented when a row is CLAIMED, so a worker that crashes mid-attempt still uses up an attempt
-- and a poison row can never loop forever.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- roles
-- wa_dlq_owner owns claim_wa_dead_letters(). It must see every tenant's rows (FORCE RLS), so it is BYPASSRLS; it is
-- NOLOGIN and holds only SELECT/UPDATE on wa_dead_letters. Reject it in pg_hba.conf like wa_billing_owner.
-- wa_dlq_worker is the worker's group role: everything else it does runs under the tenant's RLS context with the
-- same rights as wa_bot_runtime, plus UPDATE of a stored voice-note transcript. GRANT it to the worker's login role
-- (or ALTER ROLE wa_dlq_worker LOGIN and give it a password).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_dlq_owner') THEN
        CREATE ROLE wa_dlq_owner NOLOGIN BYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_dlq_worker') THEN
        CREATE ROLE wa_dlq_worker NOLOGIN NOBYPASSRLS;
    END IF;
END $$;

-- Policies written TO wa_bot_runtime apply to its members, so the worker is tenant-isolated exactly like the app.
GRANT wa_bot_runtime TO wa_dlq_worker;
GRANT USAGE ON SCHEMA public TO wa_dlq_owner, wa_dlq_worker;
GRANT SELECT, UPDATE ON public.wa_dead_letters TO wa_dlq_owner;
-- Only the worker may rewrite a message: it replaces the "[voice note: could not be transcribed]" placeholder with
-- the transcript after a successful transcription retry. Row access still goes through the RLS policy.
GRANT UPDATE (content, metadata) ON public.wa_messages TO wa_dlq_worker;

-- ---------------------------------------------------------------- columns
-- The default delays the first retry a little so a transient outage (Claude 529, Graph 5xx) can clear.
ALTER TABLE public.wa_dead_letters
    ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 seconds'),
    ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS locked_by       TEXT,
    ADD COLUMN IF NOT EXISTS locked_until    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resolution      TEXT;

ALTER TABLE public.wa_dead_letters DROP CONSTRAINT IF EXISTS chk_wa_dead_letters_resolution_len;
ALTER TABLE public.wa_dead_letters
    ADD CONSTRAINT chk_wa_dead_letters_resolution_len CHECK (resolution IS NULL OR length(resolution) <= 64);

-- Due rows, in claim order. 'retrying' rows are few (in flight) and are found through the same index.
CREATE INDEX IF NOT EXISTS idx_wa_dead_letters_due
    ON public.wa_dead_letters (next_attempt_at, id) WHERE status IN ('pending', 'retrying');
-- One attempt per message at a time (see the NOT EXISTS in the claim).
CREATE INDEX IF NOT EXISTS idx_wa_dead_letters_inflight_msg
    ON public.wa_dead_letters (tenant_id, wa_message_id) WHERE status = 'retrying';

-- ---------------------------------------------------------------- claim_wa_dead_letters
-- Claims up to p_limit due rows across all tenants with FOR UPDATE SKIP LOCKED, so any number of workers can run.
-- First closes rows that can no longer be retried: older than p_max_age_seconds (capped at 23h because WhatsApp
-- only allows free-form replies within 24h of the customer's last message) or out of attempts.
-- The worker then processes each row under the row's own tenant context and finishes it with a plain UPDATE
-- guarded by locked_by (see ingress/lib/dlq-retry.js).
DROP FUNCTION IF EXISTS public.claim_wa_dead_letters(TEXT, INT, INT, INT);
CREATE FUNCTION public.claim_wa_dead_letters(
    p_worker          TEXT,
    p_limit           INT DEFAULT 10,
    p_lease_seconds   INT DEFAULT 300,
    p_max_age_seconds INT DEFAULT 43200
)
RETURNS TABLE (
    id BIGINT, tenant_id UUID, contact_id UUID, wa_message_id TEXT, failed_stage TEXT,
    retry_count INT, max_retries INT, payload_snapshot JSONB, created_at TIMESTAMPTZ
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_cutoff TIMESTAMPTZ;
BEGIN
    IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'p_worker must be 1-200 characters';
    END IF;
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'p_limit must be between 1 and 100, got %', p_limit;
    END IF;
    IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 3600 THEN
        RAISE EXCEPTION 'p_lease_seconds must be between 30 and 3600, got %', p_lease_seconds;
    END IF;
    IF p_max_age_seconds IS NULL OR p_max_age_seconds <= 0 THEN
        RAISE EXCEPTION 'p_max_age_seconds must be positive, got %', p_max_age_seconds;
    END IF;
    v_cutoff := clock_timestamp() - make_interval(secs => LEAST(p_max_age_seconds, 82800));

    -- 1. Close what can no longer be retried (bounded batch; the next call picks up the rest).
    UPDATE public.wa_dead_letters d
    SET status       = 'exhausted',
        resolution   = CASE WHEN d.created_at < v_cutoff THEN 'expired' ELSE 'max_retries' END,
        resolved_at  = clock_timestamp(),
        locked_by    = NULL,
        locked_until = NULL
    WHERE d.id IN (
        SELECT x.id FROM public.wa_dead_letters x
        WHERE ((x.status = 'pending'  AND x.next_attempt_at <= clock_timestamp())
            OR (x.status = 'retrying' AND x.locked_until < clock_timestamp()))
          AND (x.created_at < v_cutoff OR x.retry_count >= x.max_retries)
        ORDER BY x.next_attempt_at, x.id
        LIMIT 500
        FOR UPDATE SKIP LOCKED
    );

    -- 2. Claim. A row whose message already has an attempt in flight waits, so one message is never retried twice
    --    at once (the pipeline can write two rows for one voice note: transcription and fallback send).
    RETURN QUERY
    WITH cand AS (
        SELECT x.id FROM public.wa_dead_letters x
        WHERE ((x.status = 'pending'  AND x.next_attempt_at <= clock_timestamp())
            OR (x.status = 'retrying' AND x.locked_until < clock_timestamp()))
          AND x.created_at >= v_cutoff
          AND x.retry_count < x.max_retries
          AND NOT EXISTS (
              SELECT 1 FROM public.wa_dead_letters o
              WHERE o.tenant_id = x.tenant_id AND o.wa_message_id = x.wa_message_id AND o.id <> x.id
                AND o.status = 'retrying' AND o.locked_until >= clock_timestamp()
          )
        ORDER BY x.next_attempt_at, x.id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.wa_dead_letters d
    SET status          = 'retrying',
        retry_count     = d.retry_count + 1,
        locked_by       = p_worker,
        locked_until    = clock_timestamp() + make_interval(secs => p_lease_seconds),
        last_attempt_at = clock_timestamp()
    FROM cand
    WHERE d.id = cand.id
    RETURNING d.id, d.tenant_id, d.contact_id, d.wa_message_id, d.failed_stage,
              d.retry_count, d.max_retries, d.payload_snapshot, d.created_at;
END;
$$;

ALTER FUNCTION public.claim_wa_dead_letters(TEXT, INT, INT, INT) OWNER TO wa_dlq_owner;
REVOKE ALL ON FUNCTION public.claim_wa_dead_letters(TEXT, INT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_wa_dead_letters(TEXT, INT, INT, INT) TO wa_dlq_worker;

COMMIT;
