-- Billing notices sent to each client business over WhatsApp: renewal reminders (prepaid Flutterwave / Tranzak) and
-- past-due notices, both with a "Pay now" link. Run AFTER 04 and 07, as a superuser/owner, in one transaction.
-- The sender runs inside the ingress service on the billing pool (a login role in wa_billing_webhook).
BEGIN;

-- ---------------------------------------------------------------- tenants: who gets billing notices
ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS billing_contact_wa_id TEXT,     -- owner's WhatsApp number, digits with country code (2376...)
    ADD COLUMN IF NOT EXISTS billing_email         TEXT,     -- needed for Flutterwave checkout (customer.email is required)
    ADD COLUMN IF NOT EXISTS billing_language      TEXT NOT NULL DEFAULT 'fr';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tenants_billing_contact') THEN
        ALTER TABLE tenants ADD CONSTRAINT chk_tenants_billing_contact
            CHECK (billing_contact_wa_id IS NULL OR billing_contact_wa_id ~ '^[1-9][0-9]{7,14}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tenants_billing_language') THEN
        ALTER TABLE tenants ADD CONSTRAINT chk_tenants_billing_language CHECK (billing_language IN ('fr', 'en'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tenants_billing_email') THEN
        ALTER TABLE tenants ADD CONSTRAINT chk_tenants_billing_email
            CHECK (billing_email IS NULL OR (length(billing_email) <= 254 AND billing_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
    END IF;
END $$;

-- ---------------------------------------------------------------- billing_notifications: send queue columns
ALTER TABLE billing_notifications
    ADD COLUMN IF NOT EXISTS attempts        INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS locked_until    TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_billing_notifications_queued
    ON billing_notifications (next_attempt_at) WHERE delivery_status = 'queued' AND wamid IS NULL;

-- ---------------------------------------------------------------- enqueue_billing_notices
-- Queues (idempotently) the notices that are due now. Returns how many new rows were queued.
--   renewal_reminder: prepaid tenant, active, paid time ends within p_reminder_days. One per paid_through value,
--                     so paying again (which moves paid_through) arms the next reminder.
--   past_due:         prepaid (or not yet billed) tenants, via claim_past_due_notice(), so its once-per-period +
--                     cooldown rule is kept.
CREATE OR REPLACE FUNCTION enqueue_billing_notices(
    p_phone_number_id TEXT, p_reminder_days INT DEFAULT 3, p_past_due_cooldown_hours INT DEFAULT 72
)
RETURNS INT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_n   INT := 0;
    v_add INT;
    r     RECORD;
BEGIN
    IF p_phone_number_id IS NULL OR p_reminder_days IS NULL OR p_reminder_days < 0 THEN
        RAISE EXCEPTION 'enqueue_billing_notices: bad arguments';
    END IF;

    INSERT INTO billing_notifications (tenant_id, phone_number_id, recipient_wa_id, template_name, language_code,
                                       notice_reason, billing_period_end)
    SELECT t.id, p_phone_number_id, t.billing_contact_wa_id, 'billing_renewal_reminder', t.billing_language,
           'renewal_reminder', COALESCE(t.paid_through, t.billing_period_end)
    FROM tenants t
    WHERE t.subscription_status = 'active'
      AND t.billing_provider IN ('flutterwave', 'tranzak')
      AND t.billing_contact_wa_id IS NOT NULL
      AND COALESCE(t.paid_through, t.billing_period_end) > NOW()
      AND COALESCE(t.paid_through, t.billing_period_end) <= NOW() + make_interval(days => p_reminder_days)
    ON CONFLICT (tenant_id, notice_reason, billing_period_end) WHERE billing_period_end IS NOT NULL DO NOTHING;
    GET DIAGNOSTICS v_add = ROW_COUNT; v_n := v_n + v_add;

    FOR r IN
        SELECT t.id, t.billing_contact_wa_id FROM tenants t
        WHERE t.subscription_status = 'past_due' AND t.billing_contact_wa_id IS NOT NULL
          -- The pay link creates a Flutterwave/Tranzak payment, so only tenants that can pay that way.
          -- Stripe / Paystack tenants get those providers' own dunning emails.
          AND (t.billing_provider IS NULL OR t.billing_provider IN ('flutterwave', 'tranzak'))
    LOOP
        IF (SELECT c.should_send FROM claim_past_due_notice(r.id, p_past_due_cooldown_hours, p_phone_number_id, r.billing_contact_wa_id) c) THEN
            UPDATE billing_notifications bn
            SET language_code = (SELECT t.billing_language FROM tenants t WHERE t.id = r.id),
                attempts = 0, next_attempt_at = NOW(), locked_until = NULL
            WHERE bn.tenant_id = r.id AND bn.notice_reason = 'past_due' AND bn.delivery_status = 'queued' AND bn.wamid IS NULL;
            v_n := v_n + 1;
        END IF;
    END LOOP;

    RETURN v_n;
END;
$$;

-- ---------------------------------------------------------------- claim_billing_notices
-- Leases up to p_limit queued notices for 5 minutes (safe with several app instances: SKIP LOCKED + lease).
-- Notices made obsolete by a payment since they were queued are closed as failed / 'obsolete' and not returned.
CREATE OR REPLACE FUNCTION claim_billing_notices(p_limit INT DEFAULT 20, p_max_attempts INT DEFAULT 5)
RETURNS TABLE (id BIGINT, tenant_id UUID, notice_reason TEXT, template_name TEXT, language_code TEXT,
               phone_number_id TEXT, recipient_wa_id TEXT, billing_period_end TIMESTAMPTZ,
               business_name TEXT, plan_code TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
    UPDATE billing_notifications bn
    SET delivery_status = 'failed', status_rank = 5, error_code = 'obsolete', failed_at = NOW(), updated_at = NOW()
    FROM tenants t
    WHERE bn.tenant_id = t.id AND bn.delivery_status = 'queued' AND bn.wamid IS NULL
      AND ((bn.notice_reason = 'past_due' AND t.subscription_status <> 'past_due')
        OR (bn.notice_reason = 'renewal_reminder'
            AND (t.subscription_status <> 'active' OR COALESCE(t.paid_through, t.billing_period_end) > bn.billing_period_end)));

    UPDATE billing_notifications bn
    SET delivery_status = 'failed', status_rank = 5, error_code = COALESCE(bn.error_code, 'max_attempts'),
        failed_at = NOW(), updated_at = NOW()
    WHERE bn.delivery_status = 'queued' AND bn.wamid IS NULL AND bn.attempts >= p_max_attempts;

    RETURN QUERY
    WITH picked AS (
        SELECT bn.id FROM billing_notifications bn
        WHERE bn.delivery_status = 'queued' AND bn.wamid IS NULL
          AND bn.notice_reason IN ('renewal_reminder', 'past_due')
          AND bn.next_attempt_at <= NOW()
          AND (bn.locked_until IS NULL OR bn.locked_until < NOW())
        ORDER BY bn.next_attempt_at
        LIMIT GREATEST(1, LEAST(p_limit, 100))
        FOR UPDATE SKIP LOCKED
    ), leased AS (
        UPDATE billing_notifications bn
        SET locked_until = NOW() + INTERVAL '5 minutes', attempts = bn.attempts + 1, updated_at = NOW()
        FROM picked WHERE bn.id = picked.id
        RETURNING bn.*
    )
    SELECT l.id, l.tenant_id, l.notice_reason, l.template_name, l.language_code, l.phone_number_id,
           l.recipient_wa_id, l.billing_period_end, t.business_name, t.plan_code
    FROM leased l JOIN tenants t ON t.id = l.tenant_id;
END;
$$;

-- ---------------------------------------------------------------- record_billing_notice_result
-- p_wamid set: WhatsApp accepted the message (delivery statuses then arrive through apply_billing_notification_status).
-- p_wamid NULL: send failed; retried with backoff (15 min x attempts) unless p_permanent.
CREATE OR REPLACE FUNCTION record_billing_notice_result(
    p_id BIGINT, p_wamid TEXT, p_error TEXT DEFAULT NULL, p_permanent BOOLEAN DEFAULT FALSE
)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    IF p_wamid IS NOT NULL THEN
        UPDATE billing_notifications bn
        SET wamid = p_wamid, delivery_status = 'accepted', status_rank = GREATEST(bn.status_rank, 1),
            sent_at = COALESCE(bn.sent_at, NOW()), locked_until = NULL, error_message = NULL, updated_at = NOW()
        WHERE bn.id = p_id AND bn.wamid IS NULL;
    ELSIF p_permanent THEN
        UPDATE billing_notifications bn
        SET delivery_status = 'failed', status_rank = 5, failed_at = NOW(), locked_until = NULL,
            error_message = left(p_error, 1000), updated_at = NOW()
        WHERE bn.id = p_id AND bn.wamid IS NULL;
    ELSE
        UPDATE billing_notifications bn
        SET next_attempt_at = NOW() + make_interval(mins => 15 * GREATEST(bn.attempts, 1)), locked_until = NULL,
            error_message = left(p_error, 1000), updated_at = NOW()
        WHERE bn.id = p_id AND bn.wamid IS NULL;
    END IF;
END;
$$;

-- ---------------------------------------------------------------- get_billing_checkout
-- What the "Pay now" page needs about one tenant. Nothing else (no system_prompt, no usage).
CREATE OR REPLACE FUNCTION get_billing_checkout(p_tenant_id UUID)
RETURNS TABLE (tenant_id UUID, business_name TEXT, plan_code TEXT, subscription_status TEXT,
               billing_email TEXT, billing_contact_wa_id TEXT, billing_language TEXT, paid_through TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT t.id, t.business_name, t.plan_code, t.subscription_status, t.billing_email, t.billing_contact_wa_id,
           t.billing_language, COALESCE(t.paid_through, t.billing_period_end)
    FROM tenants t WHERE t.id = p_tenant_id;
$$;

-- ---------------------------------------------------------------- ownership and grants
ALTER FUNCTION enqueue_billing_notices(TEXT, INT, INT)               OWNER TO wa_billing_owner;
ALTER FUNCTION claim_billing_notices(INT, INT)                       OWNER TO wa_billing_owner;
ALTER FUNCTION record_billing_notice_result(BIGINT, TEXT, TEXT, BOOLEAN) OWNER TO wa_billing_owner;
ALTER FUNCTION get_billing_checkout(UUID)                            OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION enqueue_billing_notices(TEXT, INT, INT)               FROM PUBLIC;
REVOKE ALL ON FUNCTION claim_billing_notices(INT, INT)                       FROM PUBLIC;
REVOKE ALL ON FUNCTION record_billing_notice_result(BIGINT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION get_billing_checkout(UUID)                            FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_billing_notices(TEXT, INT, INT)               TO wa_billing_webhook;
GRANT EXECUTE ON FUNCTION claim_billing_notices(INT, INT)                       TO wa_billing_webhook;
GRANT EXECUTE ON FUNCTION record_billing_notice_result(BIGINT, TEXT, TEXT, BOOLEAN) TO wa_billing_webhook;
GRANT EXECUTE ON FUNCTION get_billing_checkout(UUID)                            TO wa_billing_webhook;
-- enqueue_billing_notices calls claim_past_due_notice as its owner.
GRANT EXECUTE ON FUNCTION claim_past_due_notice(UUID, INT, TEXT, TEXT) TO wa_billing_owner;

COMMIT;
