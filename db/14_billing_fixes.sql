-- Billing fixes from the December 2026 audit. Run AFTER 11, as a superuser/owner. Idempotent.
--
--   1. A client's bot no longer goes silent between the end of a paid period and the next hourly rollover: the next
--      period is opened on the first message (consume_tenant_ai_quota) when it is already paid for.
--   2. A payment that lands in that same gap is added to the time already paid for. Before, it replaced it, so the
--      client lost a month.
--   3. 'active' clients with no payment provider are no longer renewed free for ever. They work like mobile-money
--      clients: reminder before the period ends, then past_due after the 3-day grace.
--   4. Cash and bank payments can be recorded (provider 'manual', see docs/manual-payments.md), and such a client can
--      later pay by mobile money or card without a subscription_mismatch.
--
-- This file now holds the current resolve_wa_tenant, consume_tenant_ai_quota, rollover_tenant_billing_periods,
-- apply_billing_transition and enqueue_billing_notices. Run it again after any re-run of 03, 07, 08 or 11.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- advance_tenant_periods
-- Opens every period that is due and covered: subscription providers always (their own events correct it), everyone
-- else only while paid_through reaches past the period end. NULL = all tenants. Internal: no EXECUTE grants.
CREATE OR REPLACE FUNCTION advance_tenant_periods(p_tenant_id UUID DEFAULT NULL)
RETURNS BIGINT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_total BIGINT := 0;
    v_n     BIGINT;
BEGIN
    FOR i IN 1..24 LOOP   -- one month per pass, so a server that was down for a while catches up at once
        UPDATE tenants t
        SET ai_replies_used = 0,
            billing_period_start = t.billing_period_end,
            billing_period_end = CASE WHEN t.billing_provider IN ('stripe', 'paystack')
                                      THEN t.billing_period_end + INTERVAL '1 month'
                                      ELSE LEAST(t.billing_period_end + INTERVAL '1 month', t.paid_through) END,
            updated_at = NOW()
        WHERE (p_tenant_id IS NULL OR t.id = p_tenant_id)
          AND t.subscription_status = 'active' AND t.billing_period_end <= NOW()
          AND (t.billing_provider IN ('stripe', 'paystack') OR t.paid_through > t.billing_period_end);
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_total := v_total + v_n;
        EXIT WHEN v_n = 0;
    END LOOP;
    RETURN v_total;
END;
$$;

-- ---------------------------------------------------------------- resolve_wa_tenant
-- As in 03, but has_quota is also true when the next period is due and already covered (it opens on the first reply).
CREATE OR REPLACE FUNCTION resolve_wa_tenant(p_phone_number_id TEXT)
RETURNS TABLE (
    tenant_id UUID, phone_row_id UUID, subscription_status TEXT, system_prompt TEXT,
    monthly_ai_reply_quota INT, ai_replies_used INT, has_quota BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT t.id, p.id, t.subscription_status, t.system_prompt,
           t.monthly_ai_reply_quota, t.ai_replies_used,
           CASE WHEN NOW() < t.billing_period_end
                THEN t.subscription_status IN ('trialing', 'active') AND t.ai_replies_used < t.monthly_ai_reply_quota
                ELSE t.subscription_status = 'active' AND t.monthly_ai_reply_quota > 0
                     AND COALESCE(t.billing_provider IN ('stripe', 'paystack') OR t.paid_through > NOW(), FALSE)
           END
    FROM wa_phone_numbers p
    JOIN tenants t ON t.id = p.tenant_id
    WHERE p_phone_number_id IS NOT NULL
      AND p.phone_number_id = p_phone_number_id AND p.is_active = TRUE
    LIMIT 1;
$$;

-- ---------------------------------------------------------------- consume_tenant_ai_quota
-- As in 03, but opens a due and covered period first.
CREATE OR REPLACE FUNCTION consume_tenant_ai_quota(p_tenant_id UUID, p_delta INT DEFAULT 1)
RETURNS TABLE (allowed BOOLEAN, ai_replies_used INT, monthly_ai_reply_quota INT, subscription_status TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
    IF p_delta IS NULL OR p_delta <= 0 THEN
        RAISE EXCEPTION 'p_delta must be positive, got %', p_delta;
    END IF;
    IF EXISTS (SELECT 1 FROM tenants t WHERE t.id = p_tenant_id AND t.billing_period_end <= NOW()) THEN
        PERFORM advance_tenant_periods(p_tenant_id);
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

-- ---------------------------------------------------------------- rollover (hourly, wa_billing_rollover)
CREATE OR REPLACE FUNCTION rollover_tenant_billing_periods()
RETURNS BIGINT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_updated     BIGINT := 0;
    v_n           BIGINT;
    c_grace       CONSTANT INTERVAL := INTERVAL '3 days';   -- PLACEHOLDER: prepaid tenant whose paid time ran out
    c_trial_grace CONSTANT INTERVAL := INTERVAL '0';        -- none: a trial gets no reminder before it ends, so the
                                                            -- notice must go out as soon as the replies stop
BEGIN
    -- Trial over without a payment.
    UPDATE tenants t
    SET subscription_status = 'past_due', updated_at = NOW()
    WHERE t.subscription_status = 'trialing' AND t.trial_ends_at + c_trial_grace <= NOW();
    GET DIAGNOSTICS v_n = ROW_COUNT; v_updated := v_updated + v_n;

    -- Everyone whose next period is covered.
    v_updated := v_updated + advance_tenant_periods(NULL);

    -- Paid time ran out (mobile money, cash, or no payment recorded at all): past_due after the grace period.
    UPDATE tenants t
    SET subscription_status = 'past_due', updated_at = NOW()
    WHERE t.subscription_status = 'active' AND t.billing_period_end + c_grace <= NOW()
      AND COALESCE(t.billing_provider, 'manual') NOT IN ('stripe', 'paystack')
      AND (t.paid_through IS NULL OR t.paid_through <= t.billing_period_end);
    GET DIAGNOSTICS v_n = ROW_COUNT; v_updated := v_updated + v_n;

    RETURN v_updated;
END;
$$;

-- ---------------------------------------------------------------- apply_billing_transition
-- As in 07, plus: provider 'manual' buys one month like the mobile-money providers, and due periods are opened first.
CREATE OR REPLACE FUNCTION apply_billing_transition(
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
    v_id      BIGINT;
    v_t       tenants%ROWTYPE;
    v_prepaid BOOLEAN := p_provider IN ('flutterwave', 'tranzak', 'manual');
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

    -- Open a period that is already paid for first, so a payment made just after a period ended is added on top of the
    -- remaining paid time instead of replacing it.
    PERFORM advance_tenant_periods(p_tenant_id);

    SELECT * INTO v_t FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
        UPDATE billing_events b SET status = 'failed', error_message = 'tenant_not_found', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'tenant_not_found'::text, NULL::text, NULL::text, NULL::int, NULL::int;
        RETURN;
    END IF;

    -- A mis-routed webhook must not touch another tenant: when both sides carry an id, they must match.
    IF (p_provider_sub_id IS NOT NULL AND v_t.provider_subscription_id IS NOT NULL
            AND p_provider_sub_id <> v_t.provider_subscription_id)
       OR (v_t.billing_provider IS NOT NULL AND v_t.billing_provider <> p_provider
            AND NOT (v_prepaid AND v_t.billing_provider IN ('flutterwave', 'tranzak', 'manual'))
            AND NOT (p_action = 'renew' AND v_t.billing_provider = 'manual')) THEN   -- cash client moving to a subscription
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

    -- A prepaid payment is never stale: each one buys time, whatever order the webhooks arrive in.
    IF p_event_ts < v_t.billing_event_ts
       AND NOT (p_action = 'renew' AND (v_prepaid OR (p_period_end IS NOT NULL AND p_period_end > v_t.billing_period_end))) THEN
        UPDATE billing_events b SET status = 'ignored', error_message = 'stale_event_ts', processed_at = NOW() WHERE b.id = v_id;
        RETURN QUERY SELECT FALSE, 'stale_event_ts'::text, v_t.subscription_status, v_t.plan_code,
                            v_t.ai_replies_used, v_t.monthly_ai_reply_quota;
        RETURN;
    END IF;

    IF p_action = 'renew' AND v_prepaid THEN
        IF v_t.subscription_status = 'active' AND v_t.billing_period_end > NOW() THEN
            -- Paid early: keep the running period and its usage, add one month of prepaid time.
            UPDATE tenants t SET
                billing_provider = p_provider,
                plan_code = COALESCE(p_new_plan_code, t.plan_code),
                monthly_ai_reply_quota = COALESCE(p_new_monthly_quota, t.monthly_ai_reply_quota),
                paid_through = GREATEST(COALESCE(t.paid_through, t.billing_period_end), t.billing_period_end) + INTERVAL '1 month',
                billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
            WHERE t.id = p_tenant_id RETURNING * INTO v_t;
        ELSE
            -- Trial, lapsed, past_due or canceled: a fresh one-month period starts now.
            UPDATE tenants t SET subscription_status = 'active',
                billing_provider = p_provider,
                plan_code = COALESCE(p_new_plan_code, t.plan_code),
                monthly_ai_reply_quota = COALESCE(p_new_monthly_quota, t.monthly_ai_reply_quota),
                ai_replies_used = 0,
                billing_period_start = NOW(),
                billing_period_end = NOW() + INTERVAL '1 month',
                paid_through = NOW() + INTERVAL '1 month',
                billing_event_ts = GREATEST(t.billing_event_ts, p_event_ts), updated_at = NOW()
            WHERE t.id = p_tenant_id RETURNING * INTO v_t;
        END IF;
    ELSIF p_action = 'renew' THEN
        UPDATE tenants t SET subscription_status = 'active',
            billing_provider = COALESCE(NULLIF(t.billing_provider, 'manual'), p_provider),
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

-- ---------------------------------------------------------------- enqueue_billing_notices
-- As in 08, but for every client that is not on a subscription provider, not only those who already paid by mobile money.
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
      AND COALESCE(t.billing_provider, 'manual') NOT IN ('stripe', 'paystack')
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
          AND COALESCE(t.billing_provider, 'manual') NOT IN ('stripe', 'paystack')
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

-- ---------------------------------------------------------------- ownership and grants
-- CREATE OR REPLACE keeps owner and grants; restated so this file is correct on its own.
ALTER FUNCTION advance_tenant_periods(UUID)               OWNER TO wa_billing_owner;
ALTER FUNCTION resolve_wa_tenant(TEXT)                    OWNER TO wa_billing_owner;
ALTER FUNCTION consume_tenant_ai_quota(UUID, INT)         OWNER TO wa_billing_owner;
ALTER FUNCTION rollover_tenant_billing_periods()          OWNER TO wa_billing_owner;
ALTER FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) OWNER TO wa_billing_owner;
ALTER FUNCTION enqueue_billing_notices(TEXT, INT, INT)    OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION advance_tenant_periods(UUID)       FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_wa_tenant(TEXT)            FROM PUBLIC;
REVOKE ALL ON FUNCTION consume_tenant_ai_quota(UUID, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION rollover_tenant_billing_periods()  FROM PUBLIC;
REVOKE ALL ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION enqueue_billing_notices(TEXT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_wa_tenant(TEXT)            TO wa_bot_runtime, wa_ingress_router;
GRANT EXECUTE ON FUNCTION consume_tenant_ai_quota(UUID, INT) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION rollover_tenant_billing_periods()  TO wa_maintenance;
GRANT EXECUTE ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO wa_billing_webhook;
GRANT EXECUTE ON FUNCTION enqueue_billing_notices(TEXT, INT, INT) TO wa_billing_webhook;

COMMIT;
