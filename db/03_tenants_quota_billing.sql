-- Tenants, AI quota and billing transitions. Run as a superuser/owner role, in one transaction.
-- Roles referenced: wa_bot_runtime (must already exist, the app's runtime role). wa_ingress_router is created here if missing and gets
-- EXECUTE on resolve_wa_tenant() and (in 04) apply_billing_notification_status().
BEGIN;

-- ---------------------------------------------------------------- roles
-- wa_billing_owner owns every SECURITY DEFINER function below. FORCE RLS applies even to table owners, so the
-- function owner must be BYPASSRLS; it is NOLOGIN and holds only the table privileges listed here.
-- wa_billing_webhook is a group role: GRANT it to whatever login role handles billing webhooks.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_billing_owner') THEN
        CREATE ROLE wa_billing_owner NOLOGIN BYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_billing_webhook') THEN
        CREATE ROLE wa_billing_webhook NOLOGIN;
    END IF;
    -- Created here too (also in 05_retention_cleanup.sql) because rollover is granted to it below.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_maintenance') THEN
        CREATE ROLE wa_maintenance LOGIN BYPASSRLS;   -- pg_cron connects as the job user; no password, restrict in pg_hba.conf
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_ingress_router') THEN
        CREATE ROLE wa_ingress_router NOLOGIN;        -- give the ingress login role membership, or ALTER ... LOGIN
    END IF;
END $$;

-- ---------------------------------------------------------------- tenants
CREATE TABLE IF NOT EXISTS tenants (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_name             TEXT NOT NULL,
    plan_code                 TEXT NOT NULL DEFAULT 'starter'
                              CHECK (plan_code IN ('starter', 'growth', 'pro', 'custom')),
    subscription_status       TEXT NOT NULL DEFAULT 'trialing'
                              CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled')),
    system_prompt             TEXT NOT NULL DEFAULT 'You are a concise, helpful WhatsApp assistant.',
    monthly_ai_reply_quota    INT NOT NULL DEFAULT 1000 CHECK (monthly_ai_reply_quota >= 0),
    ai_replies_used           INT NOT NULL DEFAULT 0 CHECK (ai_replies_used >= 0),
    billing_period_start      TIMESTAMPTZ NOT NULL DEFAULT DATE_TRUNC('month', NOW()),
    billing_period_end        TIMESTAMPTZ NOT NULL DEFAULT (DATE_TRUNC('month', NOW()) + INTERVAL '1 month'),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_tenants_billing_window CHECK (billing_period_end > billing_period_start)
);

ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS billing_provider         TEXT,
    ADD COLUMN IF NOT EXISTS provider_customer_id     TEXT,
    ADD COLUMN IF NOT EXISTS provider_subscription_id TEXT,
    ADD COLUMN IF NOT EXISTS billing_event_ts         TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01T00:00:00Z';

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenants_runtime_read_own ON tenants;
CREATE POLICY tenants_runtime_read_own
    ON tenants FOR SELECT TO wa_bot_runtime
    USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- ---------------------------------------------------------------- billing_events
CREATE TABLE IF NOT EXISTS billing_events (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    provider        TEXT NOT NULL CHECK (provider IN ('stripe', 'paystack', 'flutterwave', 'manual')),
    event_id        TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    tenant_id       UUID REFERENCES tenants(id) ON DELETE SET NULL,
    provider_sub_id TEXT,
    payload_hash    TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'processing'
                    CHECK (status IN ('processing', 'applied', 'ignored', 'failed')),
    error_message   TEXT,
    received_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at    TIMESTAMPTZ,
    CONSTRAINT uq_billing_events_provider_event UNIQUE (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_billing_events_tenant ON billing_events (tenant_id);

-- Deny-by-default: no policy is defined, so only BYPASSRLS roles (the function owner) can touch this table.
ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON billing_events FROM PUBLIC;

GRANT SELECT ON tenants TO wa_bot_runtime;   -- row access is limited by tenants_runtime_read_own
GRANT SELECT, UPDATE ON tenants TO wa_billing_owner;
GRANT SELECT, INSERT, UPDATE ON billing_events TO wa_billing_owner;
GRANT SELECT ON wa_phone_numbers TO wa_billing_owner;
-- wa_phone_numbers: consider ENABLE + FORCE RLS with no runtime policy so it is reachable only through
-- resolve_wa_tenant(). Not applied here because other code may read it directly; decide, then apply separately.

-- ---------------------------------------------------------------- resolve_wa_tenant
DROP FUNCTION IF EXISTS resolve_wa_tenant(TEXT);
CREATE FUNCTION resolve_wa_tenant(p_phone_number_id TEXT)
RETURNS TABLE (
    tenant_id UUID, phone_row_id UUID, subscription_status TEXT, system_prompt TEXT,
    monthly_ai_reply_quota INT, ai_replies_used INT, has_quota BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT t.id, p.id, t.subscription_status, t.system_prompt,
           t.monthly_ai_reply_quota, t.ai_replies_used,
           (t.subscription_status IN ('trialing', 'active')
            AND NOW() < t.billing_period_end
            AND t.ai_replies_used < t.monthly_ai_reply_quota)
    FROM wa_phone_numbers p
    JOIN tenants t ON t.id = p.tenant_id
    WHERE p_phone_number_id IS NOT NULL
      AND p.phone_number_id = p_phone_number_id AND p.is_active = TRUE
    LIMIT 1;
$$;

-- ---------------------------------------------------------------- consume_tenant_ai_quota
-- Output column names are kept for callers; #variable_conflict makes bare names resolve to table columns, and
-- every reference below is also alias-qualified.
DROP FUNCTION IF EXISTS consume_tenant_ai_quota(UUID, INT);
CREATE FUNCTION consume_tenant_ai_quota(p_tenant_id UUID, p_delta INT DEFAULT 1)
RETURNS TABLE (allowed BOOLEAN, ai_replies_used INT, monthly_ai_reply_quota INT, subscription_status TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
    IF p_delta IS NULL OR p_delta <= 0 THEN
        RAISE EXCEPTION 'p_delta must be positive, got %', p_delta;
    END IF;
    RETURN QUERY
    WITH updated AS (
        UPDATE tenants t
        SET ai_replies_used = t.ai_replies_used + p_delta, updated_at = NOW()
        WHERE t.id = p_tenant_id
          AND t.subscription_status IN ('trialing', 'active')
          AND NOW() < t.billing_period_end
          AND t.ai_replies_used + p_delta <= t.monthly_ai_reply_quota
        RETURNING TRUE AS ok, t.ai_replies_used AS used, t.monthly_ai_reply_quota AS quota,
                  t.subscription_status AS status
    )
    SELECT u.ok, u.used, u.quota, u.status FROM updated u
    UNION ALL
    SELECT FALSE, t.ai_replies_used, t.monthly_ai_reply_quota, t.subscription_status
    FROM tenants t
    WHERE t.id = p_tenant_id AND NOT EXISTS (SELECT 1 FROM updated)
    LIMIT 1;
END;
$$;

-- ---------------------------------------------------------------- refund_tenant_ai_quota
-- Gives back quota consumed for a reply that could not be produced or delivered. Never goes below zero.
CREATE OR REPLACE FUNCTION refund_tenant_ai_quota(p_tenant_id UUID, p_delta INT DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    IF p_delta IS NULL OR p_delta <= 0 THEN
        RAISE EXCEPTION 'p_delta must be positive, got %', p_delta;
    END IF;
    UPDATE tenants t
    SET ai_replies_used = GREATEST(0, t.ai_replies_used - p_delta), updated_at = NOW()
    WHERE t.id = p_tenant_id;
END;
$$;

-- ---------------------------------------------------------------- rollover
CREATE OR REPLACE FUNCTION rollover_tenant_billing_periods()
RETURNS BIGINT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_updated BIGINT;
BEGIN
    UPDATE tenants t
    SET ai_replies_used = 0,
        billing_period_start = t.billing_period_end,
        billing_period_end = t.billing_period_end + INTERVAL '1 month',
        updated_at = NOW()
    WHERE t.subscription_status IN ('trialing', 'active') AND t.billing_period_end <= NOW();
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

-- ---------------------------------------------------------------- apply_billing_transition
-- Never RAISEs for a bad event: failures return a row so the 'failed' audit row commits with the call.
-- Ordering rules: past_due / cancel / upgrade are ignored when older than the last applied event
-- (billing_event_ts). renew is also applied when older, if it opens a later billing period than the current one.
DROP FUNCTION IF EXISTS apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT);
CREATE FUNCTION apply_billing_transition(
    p_provider TEXT, p_event_id TEXT, p_event_type TEXT, p_action TEXT,
    p_tenant_id UUID, p_provider_sub_id TEXT DEFAULT NULL,
    p_event_ts TIMESTAMPTZ DEFAULT NOW(), p_new_plan_code TEXT DEFAULT NULL,
    p_new_monthly_quota INT DEFAULT NULL, p_period_start TIMESTAMPTZ DEFAULT NULL,
    p_period_end TIMESTAMPTZ DEFAULT NULL, p_payload_hash TEXT DEFAULT ''
)
RETURNS TABLE (applied BOOLEAN, reason TEXT, subscription_status TEXT, plan_code TEXT, ai_replies_used INT, monthly_quota INT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_id BIGINT;
    v_t  tenants%ROWTYPE;
BEGIN
    INSERT INTO billing_events (provider, event_id, event_type, tenant_id, provider_sub_id, payload_hash, status)
    VALUES (p_provider, p_event_id, p_event_type,
            (SELECT t.id FROM tenants t WHERE t.id = p_tenant_id),   -- NULL for an unknown tenant, so the FK cannot raise
            p_provider_sub_id, p_payload_hash, 'processing')
    ON CONFLICT (provider, event_id) DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
        SELECT * INTO v_t FROM tenants t WHERE t.id = p_tenant_id;
        RETURN QUERY SELECT FALSE, 'duplicate_event'::text, v_t.subscription_status, v_t.plan_code,
                            v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
        RETURN;
    END IF;

    SELECT * INTO v_t FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
        UPDATE billing_events b SET status = 'failed', error_message = 'tenant_not_found', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'tenant_not_found'::text, NULL::text, NULL::text, NULL::int, NULL::int;
        RETURN;
    END IF;

    -- A mis-routed webhook must not touch another tenant: when both sides carry an id, they must match.
    IF (p_provider_sub_id IS NOT NULL AND v_t.provider_subscription_id IS NOT NULL
            AND p_provider_sub_id <> v_t.provider_subscription_id)
       OR (v_t.billing_provider IS NOT NULL AND v_t.billing_provider <> p_provider) THEN
        UPDATE billing_events b SET status = 'failed', error_message = 'subscription_mismatch', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'subscription_mismatch'::text, v_t.subscription_status, v_t.plan_code,
                            v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
        RETURN;
    END IF;

    IF p_action NOT IN ('renew', 'past_due', 'upgrade', 'cancel') THEN
        UPDATE billing_events b SET status = 'failed', error_message = 'unsupported_action', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'unsupported_action'::text, v_t.subscription_status, v_t.plan_code,
                            v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
        RETURN;
    END IF;

    IF p_event_ts < v_t.billing_event_ts
       AND NOT (p_action = 'renew' AND p_period_end IS NOT NULL AND p_period_end > v_t.billing_period_end) THEN
        UPDATE billing_events b SET status = 'ignored', error_message = 'stale_event_ts', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'stale_event_ts'::text, v_t.subscription_status, v_t.plan_code,
                            v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
        RETURN;
    END IF;

    IF p_action = 'renew' THEN
        UPDATE tenants t SET subscription_status = 'active',
            billing_provider = COALESCE(t.billing_provider, p_provider),
            provider_subscription_id = COALESCE(t.provider_subscription_id, p_provider_sub_id),
            ai_replies_used = 0,
            billing_period_start = COALESCE(p_period_start, NOW()),
            billing_period_end = COALESCE(p_period_end, NOW() + INTERVAL '1 month'),
            billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    ELSIF p_action = 'past_due' THEN
        UPDATE tenants t SET subscription_status = 'past_due',
            billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    ELSIF p_action = 'upgrade' THEN
        UPDATE tenants t SET plan_code = COALESCE(p_new_plan_code, t.plan_code),
            monthly_ai_reply_quota = COALESCE(p_new_monthly_quota, t.monthly_ai_reply_quota),
            subscription_status = CASE WHEN t.subscription_status = 'canceled' THEN 'active' ELSE t.subscription_status END,
            billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    ELSE -- cancel
        UPDATE tenants t SET subscription_status = 'canceled',
            billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    END IF;

    UPDATE billing_events b SET status = 'applied', processed_at = NOW() WHERE b.id = v_id;
    RETURN QUERY SELECT TRUE, 'applied'::text, v_t.subscription_status, v_t.plan_code,
                        v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
END;
$$;

-- ---------------------------------------------------------------- ownership and grants
ALTER FUNCTION resolve_wa_tenant(TEXT)                OWNER TO wa_billing_owner;
ALTER FUNCTION consume_tenant_ai_quota(UUID, INT)     OWNER TO wa_billing_owner;
ALTER FUNCTION refund_tenant_ai_quota(UUID, INT)      OWNER TO wa_billing_owner;
ALTER FUNCTION rollover_tenant_billing_periods()      OWNER TO wa_billing_owner;
ALTER FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT)
                                                      OWNER TO wa_billing_owner;

REVOKE ALL ON FUNCTION resolve_wa_tenant(TEXT)            FROM PUBLIC;
REVOKE ALL ON FUNCTION consume_tenant_ai_quota(UUID, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION refund_tenant_ai_quota(UUID, INT)  FROM PUBLIC;
REVOKE ALL ON FUNCTION rollover_tenant_billing_periods()  FROM PUBLIC;
REVOKE ALL ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION resolve_wa_tenant(TEXT)            TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION consume_tenant_ai_quota(UUID, INT) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO wa_billing_webhook;
GRANT EXECUTE ON FUNCTION refund_tenant_ai_quota(UUID, INT)  TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION rollover_tenant_billing_periods()  TO wa_maintenance;

-- Ingress router (resolves the tenant from phone_number_id before any tenant context exists).
GRANT EXECUTE ON FUNCTION resolve_wa_tenant(TEXT) TO wa_ingress_router;

COMMIT;
