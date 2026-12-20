-- billing_notifications + claim_past_due_notice. Run AFTER 03_tenants_quota_billing.sql (needs tenants and the
-- wa_billing_owner role). Superuser/owner role, one transaction.
BEGIN;

CREATE TABLE IF NOT EXISTS billing_notifications (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    phone_number_id    TEXT NOT NULL,
    recipient_wa_id    TEXT NOT NULL,
    template_name      TEXT NOT NULL DEFAULT 'billing_paused_notice',
    language_code      TEXT NOT NULL DEFAULT 'en',
    billing_period_end TIMESTAMPTZ,
    notice_reason      TEXT NOT NULL DEFAULT 'past_due'
                       CHECK (notice_reason IN ('past_due', 'quota_exhausted', 'canceled', 'renewal_reminder')),
    wamid              TEXT,
    delivery_status    TEXT NOT NULL DEFAULT 'queued'
                       CHECK (delivery_status IN ('queued', 'accepted', 'sent', 'delivered', 'read', 'failed')),
    -- 0 queued, 1 accepted, 2 sent, 3 delivered, 4 read, 5 failed
    status_rank        SMALLINT NOT NULL DEFAULT 0 CHECK (status_rank BETWEEN 0 AND 5),
    error_code         TEXT,
    error_title        TEXT,
    error_message      TEXT,
    raw_last_webhook   JSONB NOT NULL DEFAULT '{}'::jsonb,
    sent_at            TIMESTAMPTZ,
    delivered_at       TIMESTAMPTZ,
    read_at            TIMESTAMPTZ,
    failed_at          TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_notifications_wamid
    ON billing_notifications (wamid) WHERE wamid IS NOT NULL;
-- Claim guard: at most one notice per tenant, reason and billing period.
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_notifications_claim
    ON billing_notifications (tenant_id, notice_reason, billing_period_end) WHERE billing_period_end IS NOT NULL;
-- Supports the ON DELETE CASCADE from tenants and per-tenant listing.
CREATE INDEX IF NOT EXISTS idx_billing_notifications_tenant ON billing_notifications (tenant_id, created_at DESC);

ALTER TABLE billing_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_notifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON billing_notifications FROM PUBLIC;

DROP POLICY IF EXISTS billing_notifications_tenant_isolation ON billing_notifications;
CREATE POLICY billing_notifications_tenant_isolation
    ON billing_notifications FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON billing_notifications TO wa_bot_runtime;   -- no DELETE; RLS still applies
GRANT SELECT, INSERT, UPDATE ON billing_notifications TO wa_billing_owner;         -- definer function below

ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS past_due_notified_at   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS past_due_notice_period TIMESTAMPTZ;

-- ------------------------------------------------ apply_billing_notification_status
-- SECURITY DEFINER because a delivery-status webhook arrives with only a wamid, before any tenant context exists.
-- reason: applied | stale_status | unknown_wamid | unsupported_status. Never raises, so the webhook can always ACK.
-- Ranks only move forward (accepted can't overwrite sent); 'failed' is ignored once delivered/read.
DROP FUNCTION IF EXISTS apply_billing_notification_status(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB);
CREATE FUNCTION apply_billing_notification_status(
    p_wamid TEXT, p_status TEXT, p_event_ts TIMESTAMPTZ DEFAULT NOW(),
    p_error_code TEXT DEFAULT NULL, p_error_title TEXT DEFAULT NULL,
    p_error_message TEXT DEFAULT NULL, p_raw_webhook JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (matched BOOLEAN, tenant_id UUID, delivery_status TEXT, reason TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_rank   SMALLINT;
    v_tenant UUID;
    v_status TEXT;
BEGIN
    v_rank := CASE p_status
        WHEN 'accepted' THEN 1 WHEN 'sent' THEN 2 WHEN 'delivered' THEN 3
        WHEN 'read' THEN 4 WHEN 'failed' THEN 5 ELSE 0
    END;
    IF p_wamid IS NULL OR v_rank = 0 THEN
        RETURN QUERY SELECT FALSE, NULL::uuid, NULL::text, 'unsupported_status'::text;
        RETURN;
    END IF;

    UPDATE billing_notifications bn
    SET delivery_status = CASE WHEN p_status = 'failed' THEN 'failed'
                               WHEN bn.delivery_status = 'failed' THEN bn.delivery_status
                               ELSE p_status END,
        status_rank = GREATEST(bn.status_rank, v_rank),
        sent_at      = CASE WHEN p_status IN ('accepted', 'sent') THEN COALESCE(bn.sent_at, p_event_ts) ELSE bn.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' THEN COALESCE(bn.delivered_at, p_event_ts) ELSE bn.delivered_at END,
        read_at      = CASE WHEN p_status = 'read' THEN COALESCE(bn.read_at, p_event_ts) ELSE bn.read_at END,
        failed_at    = CASE WHEN p_status = 'failed' THEN COALESCE(bn.failed_at, p_event_ts) ELSE bn.failed_at END,
        error_code    = COALESCE(p_error_code, bn.error_code),
        error_title   = COALESCE(p_error_title, bn.error_title),
        error_message = COALESCE(p_error_message, bn.error_message),
        raw_last_webhook = COALESCE(p_raw_webhook, bn.raw_last_webhook),
        updated_at = NOW()
    WHERE bn.wamid = p_wamid
      AND CASE WHEN p_status = 'failed' THEN bn.status_rank < 3 ELSE bn.status_rank < v_rank END
    RETURNING bn.tenant_id, bn.delivery_status INTO v_tenant, v_status;

    IF FOUND THEN
        RETURN QUERY SELECT TRUE, v_tenant, v_status, 'applied'::text;
        RETURN;
    END IF;

    SELECT bn.tenant_id, bn.delivery_status INTO v_tenant, v_status
    FROM billing_notifications bn WHERE bn.wamid = p_wamid;
    IF FOUND THEN
        RETURN QUERY SELECT TRUE, v_tenant, v_status, 'stale_status'::text;
    ELSE
        RETURN QUERY SELECT FALSE, NULL::uuid, NULL::text, 'unknown_wamid'::text;
    END IF;
END;
$$;

-- ------------------------------------------------ claim_past_due_notice
-- Atomically claims one past_due notice per billing period (again after the cooldown). Always returns one row;
-- should_send is true only for the caller that won the claim.
-- If p_phone_number_id and p_recipient_wa_id are given, the claim also records a 'queued' billing_notifications
-- row in the same transaction, so a crash after the claim cannot lose the notice: a sender can pick up queued rows.
-- After a cooldown re-claim in the same period the existing row is reset to 'queued' for re-sending (its old wamid
-- is cleared, so late status callbacks for the earlier message report unknown_wamid).
DROP FUNCTION IF EXISTS claim_past_due_notice(UUID, INT);
DROP FUNCTION IF EXISTS claim_past_due_notice(UUID, INT, TEXT, TEXT);
CREATE FUNCTION claim_past_due_notice(
    p_tenant_id UUID, p_cooldown_hours INT DEFAULT 72,
    p_phone_number_id TEXT DEFAULT NULL, p_recipient_wa_id TEXT DEFAULT NULL
)
RETURNS TABLE (should_send BOOLEAN, business_name TEXT, billing_period_end TIMESTAMPTZ, notification_id BIGINT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_name TEXT;
    v_end  TIMESTAMPTZ;
    v_nid  BIGINT;
BEGIN
    IF p_cooldown_hours IS NULL OR p_cooldown_hours < 0 THEN
        RAISE EXCEPTION 'p_cooldown_hours must be >= 0, got %', p_cooldown_hours;
    END IF;

    UPDATE tenants t
    SET past_due_notified_at = NOW(), past_due_notice_period = t.billing_period_end, updated_at = NOW()
    WHERE t.id = p_tenant_id
      AND t.subscription_status = 'past_due'
      AND (t.past_due_notice_period IS DISTINCT FROM t.billing_period_end
           OR t.past_due_notified_at IS NULL
           OR t.past_due_notified_at < NOW() - make_interval(hours => p_cooldown_hours))
    RETURNING t.business_name, t.billing_period_end INTO v_name, v_end;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT FALSE, t.business_name, t.billing_period_end, NULL::bigint
        FROM tenants t WHERE t.id = p_tenant_id
        UNION ALL
        SELECT FALSE, NULL::text, NULL::timestamptz, NULL::bigint
        WHERE NOT EXISTS (SELECT 1 FROM tenants t WHERE t.id = p_tenant_id)
        LIMIT 1;
        RETURN;
    END IF;

    IF p_phone_number_id IS NOT NULL AND p_recipient_wa_id IS NOT NULL THEN
        INSERT INTO billing_notifications AS bn (tenant_id, phone_number_id, recipient_wa_id, notice_reason, billing_period_end)
        VALUES (p_tenant_id, p_phone_number_id, p_recipient_wa_id, 'past_due', v_end)
        ON CONFLICT (tenant_id, notice_reason, billing_period_end) WHERE billing_period_end IS NOT NULL
        DO UPDATE SET delivery_status = 'queued', status_rank = 0, wamid = NULL,
                      phone_number_id = EXCLUDED.phone_number_id, recipient_wa_id = EXCLUDED.recipient_wa_id,
                      sent_at = NULL, delivered_at = NULL, read_at = NULL, failed_at = NULL,
                      error_code = NULL, error_title = NULL, error_message = NULL, updated_at = NOW()
        RETURNING bn.id INTO v_nid;
    END IF;

    RETURN QUERY SELECT TRUE, v_name, v_end, v_nid;
END;
$$;

-- ------------------------------------------------ ownership and grants
ALTER FUNCTION apply_billing_notification_status(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) OWNER TO wa_billing_owner;
ALTER FUNCTION claim_past_due_notice(UUID, INT, TEXT, TEXT) OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION apply_billing_notification_status(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION claim_past_due_notice(UUID, INT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_billing_notification_status(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION claim_past_due_notice(UUID, INT, TEXT, TEXT) TO wa_bot_runtime;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_ingress_router') THEN
        GRANT EXECUTE ON FUNCTION apply_billing_notification_status(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) TO wa_ingress_router;
    END IF;
END $$;

COMMIT;
