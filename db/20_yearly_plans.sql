-- Yearly plans for prepaid clients (Mobile Money, card through Flutterwave/Tranzak, cash). Run AFTER 14, as a
-- superuser/owner. Idempotent. Run it again after any re-run of 14, which restores an older advance_tenant_periods.
--
--   * apply_prepaid_payment() records one payment that buys 1 or 12 months. Billing periods stay monthly, so the AI
--     reply quota still refreshes every month; only tenants.paid_through moves further.
--   * A payment for ANOTHER plan while time is still paid for no longer turns all that time into the new plan (with a
--     year paid, one month of Pro would have given a year of Pro). The time left is converted at the monthly prices:
--     60 days of a 10,000 plan become 20 days of a 30,000 plan. The new plan starts at once with a full quota.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- next_prepaid_period_end
-- One month, or up to paid_through when only a few days would be left over: 12 single months from 31 January end on
-- the 28th, and those 3 days must not become a period of their own with a full quota.
CREATE OR REPLACE FUNCTION next_prepaid_period_end(p_start TIMESTAMPTZ, p_paid_through TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT CASE WHEN p_paid_through <= p_start + INTERVAL '1 month' + INTERVAL '4 days' THEN p_paid_through
                ELSE p_start + INTERVAL '1 month' END;
$$;

-- ---------------------------------------------------------------- advance_tenant_periods
-- As in 14, with next_prepaid_period_end().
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
                                      ELSE next_prepaid_period_end(t.billing_period_end, t.paid_through) END,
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

-- ---------------------------------------------------------------- apply_prepaid_payment
-- Deduplication, tenant checks and the audit row stay in apply_billing_transition(); this only sets how much time the
-- payment buys. p_month_prices: {"starter": 10000, ...}, the monthly prices used to convert time left on another plan.
-- A plan without a price there is converted by its reply quota.
CREATE OR REPLACE FUNCTION apply_prepaid_payment(
    p_provider TEXT, p_event_id TEXT, p_event_type TEXT, p_tenant_id UUID, p_event_ts TIMESTAMPTZ,
    p_plan_code TEXT, p_monthly_quota INT, p_months INT, p_month_prices JSONB DEFAULT '{}', p_payload_hash TEXT DEFAULT ''
)
RETURNS TABLE (applied BOOLEAN, reason TEXT, subscription_status TEXT, plan_code TEXT, ai_replies_used INT,
               monthly_quota INT, paid_through TIMESTAMPTZ)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_old    tenants%ROWTYPE;
    v_t      tenants%ROWTYPE;
    v_r      RECORD;
    v_left   BOOLEAN;
    v_ratio  NUMERIC;
    v_until  TIMESTAMPTZ;
BEGIN
    IF p_provider NOT IN ('flutterwave', 'tranzak', 'manual') OR p_months NOT IN (1, 12) OR p_months IS NULL
       OR p_plan_code IS NULL OR COALESCE(p_monthly_quota, 0) <= 0 THEN
        RAISE EXCEPTION 'apply_prepaid_payment: bad arguments';
    END IF;

    PERFORM advance_tenant_periods(p_tenant_id);
    SELECT * INTO v_old FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
    v_left := COALESCE(v_old.subscription_status = 'active' AND v_old.billing_period_end > NOW(), FALSE);

    SELECT * INTO v_r FROM apply_billing_transition(p_provider, p_event_id, p_event_type, 'renew', p_tenant_id, NULL,
        p_event_ts, p_plan_code, p_monthly_quota, NULL, NULL, p_payload_hash);
    IF NOT v_r.applied THEN
        RETURN QUERY SELECT v_r.applied, v_r.reason, v_r.subscription_status, v_r.plan_code, v_r.ai_replies_used,
                            v_r.monthly_quota, v_old.paid_through;
        RETURN;
    END IF;

    IF v_left AND v_old.plan_code = p_plan_code THEN
        -- Same plan, paid early: the running period and its usage stay.
        UPDATE tenants t
        SET paid_through = GREATEST(COALESCE(v_old.paid_through, v_old.billing_period_end), v_old.billing_period_end)
                           + make_interval(months => p_months)
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    ELSE
        v_until := NOW() + make_interval(months => p_months);
        IF v_left THEN
            v_ratio := COALESCE(
                NULLIF((p_month_prices ->> v_old.plan_code)::numeric, 0) / NULLIF((p_month_prices ->> p_plan_code)::numeric, 0),
                v_old.monthly_ai_reply_quota::numeric / p_monthly_quota);
            v_until := v_until + (GREATEST(COALESCE(v_old.paid_through, v_old.billing_period_end), v_old.billing_period_end)
                                  - NOW()) * v_ratio::float8;
        END IF;
        UPDATE tenants t
        SET ai_replies_used = 0, billing_period_start = NOW(), paid_through = v_until,
            billing_period_end = next_prepaid_period_end(NOW(), v_until)
        WHERE t.id = p_tenant_id RETURNING * INTO v_t;
    END IF;

    RETURN QUERY SELECT TRUE, 'applied'::text, v_t.subscription_status, v_t.plan_code, v_t.ai_replies_used,
                        v_t.monthly_ai_reply_quota, v_t.paid_through;
END;
$$;

-- ---------------------------------------------------------------- ownership and grants
ALTER FUNCTION next_prepaid_period_end(TIMESTAMPTZ, TIMESTAMPTZ) OWNER TO wa_billing_owner;
ALTER FUNCTION advance_tenant_periods(UUID)                      OWNER TO wa_billing_owner;
ALTER FUNCTION apply_prepaid_payment(TEXT, TEXT, TEXT, UUID, TIMESTAMPTZ, TEXT, INT, INT, JSONB, TEXT) OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION next_prepaid_period_end(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION advance_tenant_periods(UUID)                      FROM PUBLIC;
REVOKE ALL ON FUNCTION apply_prepaid_payment(TEXT, TEXT, TEXT, UUID, TIMESTAMPTZ, TEXT, INT, INT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_prepaid_payment(TEXT, TEXT, TEXT, UUID, TIMESTAMPTZ, TEXT, INT, INT, JSONB, TEXT) TO wa_billing_webhook;

COMMIT;
