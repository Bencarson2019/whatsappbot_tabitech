-- Pay-per-period billing for Flutterwave and Tranzak (Cameroon / CEMAC, XAF mobile money and cards).
-- Run AFTER 03_tenants_quota_billing.sql (and 05 if you use pg_cron), as a superuser/owner, in one transaction.
--
-- Why this exists: Flutterwave and Tranzak mobile-money payments are one-off charges, not subscriptions. Nothing
-- tells us when a period was not paid, so:
--   * every successful payment buys one month, stacked after any time already paid for (tenants.paid_through);
--   * rollover_tenant_billing_periods() only opens a new period for these tenants while paid_through covers it,
--     and marks them past_due once the period has ended (+ grace) without a payment;
--   * a tenant may pay with either prepaid provider from one month to the next.
-- Stripe / Paystack behaviour is unchanged.
BEGIN;

-- ---------------------------------------------------------------- billing_events.provider
-- 03 created the CHECK inline (unnamed); drop whichever CHECK constrains provider, then add a named one.
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT c.conname FROM pg_constraint c
        WHERE c.conrelid = 'public.billing_events'::regclass AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%provider%'
    LOOP
        EXECUTE format('ALTER TABLE public.billing_events DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;
ALTER TABLE billing_events ADD CONSTRAINT chk_billing_events_provider
    CHECK (provider IN ('stripe', 'paystack', 'flutterwave', 'tranzak', 'manual'));

-- ---------------------------------------------------------------- tenants.paid_through
-- End of the time a prepaid tenant has paid for. NULL for subscription providers.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paid_through TIMESTAMPTZ;

-- ---------------------------------------------------------------- rollover
-- PLACEHOLDER (to be confirmed): c_grace = how long a prepaid tenant stays 'active' after its period ends unpaid
-- before it becomes 'past_due'.
-- SUPERSEDED by db/11_free_trial_end.sql, which holds the current version: change the constant there. If you run
-- this file again, run 11 after it, or free trials never end.
-- AI replies stop at billing_period_end anyway (consume_tenant_ai_quota checks NOW() < billing_period_end);
-- the grace only delays the past_due status and its notice.
CREATE OR REPLACE FUNCTION rollover_tenant_billing_periods()
RETURNS BIGINT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_updated BIGINT := 0;
    v_n       BIGINT;
    c_grace   CONSTANT INTERVAL := INTERVAL '3 days';   -- PLACEHOLDER grace period
BEGIN
    -- Subscription providers (and trials): roll forward as before; the provider's own renew events correct it.
    UPDATE tenants t
    SET ai_replies_used = 0,
        billing_period_start = t.billing_period_end,
        billing_period_end = t.billing_period_end + INTERVAL '1 month',
        updated_at = NOW()
    WHERE t.subscription_status IN ('trialing', 'active') AND t.billing_period_end <= NOW()
      AND t.billing_provider IS DISTINCT FROM 'flutterwave'
      AND t.billing_provider IS DISTINCT FROM 'tranzak';
    GET DIAGNOSTICS v_n = ROW_COUNT; v_updated := v_updated + v_n;

    -- Prepaid tenants that already paid for the next period: open it.
    UPDATE tenants t
    SET ai_replies_used = 0,
        billing_period_start = t.billing_period_end,
        billing_period_end = LEAST(t.billing_period_end + INTERVAL '1 month', t.paid_through),
        updated_at = NOW()
    WHERE t.subscription_status = 'active' AND t.billing_period_end <= NOW()
      AND t.billing_provider IN ('flutterwave', 'tranzak')
      AND t.paid_through > t.billing_period_end;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_updated := v_updated + v_n;

    -- Prepaid tenants whose paid time ran out: past_due after the grace period.
    UPDATE tenants t
    SET subscription_status = 'past_due', updated_at = NOW()
    WHERE t.subscription_status = 'active' AND t.billing_period_end + c_grace <= NOW()
      AND t.billing_provider IN ('flutterwave', 'tranzak')
      AND (t.paid_through IS NULL OR t.paid_through <= t.billing_period_end);
    GET DIAGNOSTICS v_n = ROW_COUNT; v_updated := v_updated + v_n;

    RETURN v_updated;
END;
$$;

-- ---------------------------------------------------------------- apply_billing_transition
-- Same contract as in 03. Differences, for p_provider IN ('flutterwave', 'tranzak') only:
--   * renew sets plan_code / monthly_ai_reply_quota from the amount paid (the payment is the plan choice),
--     immediately even when paid early (PLACEHOLDER behaviour, to be confirmed; alternative: apply at next period);
--   * renew stacks: paying during a running active period extends paid_through by one month and keeps the
--     current period and usage; otherwise a new one-month period starts now with usage reset;
--   * switching between the two prepaid providers is not a subscription_mismatch.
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
    v_prepaid BOOLEAN := p_provider IN ('flutterwave', 'tranzak');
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
       OR (v_t.billing_provider IS NOT NULL AND v_t.billing_provider <> p_provider
            AND NOT (v_prepaid AND v_t.billing_provider IN ('flutterwave', 'tranzak'))) THEN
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

-- CREATE OR REPLACE keeps owner and grants; restated so this file is correct on its own.
ALTER FUNCTION rollover_tenant_billing_periods() OWNER TO wa_billing_owner;
ALTER FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT)
    OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION rollover_tenant_billing_periods() FROM PUBLIC;
REVOKE ALL ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rollover_tenant_billing_periods() TO wa_maintenance;
GRANT EXECUTE ON FUNCTION apply_billing_transition(TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, TEXT, INT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO wa_billing_webhook;

COMMIT;

-- ---------------------------------------------------------------- schedule (pg_cron)
-- Nothing scheduled rollover before. Prepaid tenants need it to become past_due. Hourly, as wa_maintenance.
-- Skip this block if pg_cron is not installed.
-- By job id: unschedule(name) only finds jobs owned by the current user, so a second run would fail.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'wa_billing_rollover';

SELECT cron.alter_job(
    job_id   => cron.schedule('wa_billing_rollover', '15 * * * *', 'SELECT public.rollover_tenant_billing_periods();'),
    username => 'wa_maintenance'
);
