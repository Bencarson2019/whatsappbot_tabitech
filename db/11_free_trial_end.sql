-- 14-day free trial that ends on its own. Run AFTER 07 and 08, as a superuser/owner. Idempotent.
--
--   * tenants.trial_ends_at is set when a tenant starts a trial (trigger below), 14 days ahead unless given.
--   * A trial is one single billing period that ends at trial_ends_at, so consume_tenant_ai_quota() and
--     resolve_wa_tenant() stop AI replies at that moment, without waiting for the hourly job.
--   * rollover_tenant_billing_periods() (hourly, wa_billing_rollover) no longer rolls trials forward: it marks a
--     finished trial past_due, which queues the existing past-due notice with its "Pay now" link (db/08).
--   * A payment at any time makes the tenant 'active' as before (apply_billing_transition, unchanged).
--
-- This file now holds the current rollover_tenant_billing_periods(). Running 03 or 07 again restores an older
-- version in which trials never end: always run this file after them.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- tenants.trial_ends_at
-- NULL for tenants that never had a trial. Kept after the trial as history.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;

-- Fires when a tenant is created, and when its status or trial end is written. Touches only the row being written.
--   * To extend a trial, update trial_ends_at: billing_period_end follows.
--   * A tenant whose trial is over does not get a second one by being set back to 'trialing' alone; give it a new
--     trial_ends_at as well.
CREATE OR REPLACE FUNCTION set_tenant_trial_window()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    c_trial CONSTANT INTERVAL := INTERVAL '14 days';   -- free trial length
BEGIN
    IF NEW.subscription_status = 'trialing' THEN
        NEW.trial_ends_at := COALESCE(NEW.trial_ends_at, NOW() + c_trial);
        IF TG_OP = 'INSERT' THEN
            NEW.billing_period_start := NOW();         -- not the first of the month (the column default)
        END IF;
        -- Keeps chk_tenants_billing_window true when the trial end is moved before the period start.
        IF NEW.billing_period_start >= NEW.trial_ends_at THEN
            NEW.billing_period_start := NEW.trial_ends_at - c_trial;
        END IF;
        NEW.billing_period_end := NEW.trial_ends_at;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION set_tenant_trial_window() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_tenants_trial_window ON tenants;
CREATE TRIGGER trg_tenants_trial_window
    BEFORE INSERT OR UPDATE OF subscription_status, trial_ends_at ON tenants
    FOR EACH ROW EXECUTE FUNCTION set_tenant_trial_window();

-- Trials that already exist: 14 days from creation, but never less than 3 days from now, so nobody is cut off by
-- the migration itself. The trigger moves billing_period_end to match.
UPDATE tenants t
SET trial_ends_at = GREATEST(t.created_at + INTERVAL '14 days', NOW() + INTERVAL '3 days'), updated_at = NOW()
WHERE t.subscription_status = 'trialing' AND t.trial_ends_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tenants_trial_end ON tenants (trial_ends_at) WHERE subscription_status = 'trialing';

-- ---------------------------------------------------------------- rollover
-- Same as in 07 except for trials. Both graces only delay the past_due status and its notice: AI replies stop at
-- billing_period_end in every case. To change one, edit the constant and run this file again.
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

    -- Subscription providers: roll forward; the provider's own renew events correct it.
    UPDATE tenants t
    SET ai_replies_used = 0,
        billing_period_start = t.billing_period_end,
        billing_period_end = t.billing_period_end + INTERVAL '1 month',
        updated_at = NOW()
    WHERE t.subscription_status = 'active' AND t.billing_period_end <= NOW()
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

-- CREATE OR REPLACE keeps owner and grants; restated so this file is correct on its own.
ALTER FUNCTION rollover_tenant_billing_periods() OWNER TO wa_billing_owner;
REVOKE ALL ON FUNCTION rollover_tenant_billing_periods() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rollover_tenant_billing_periods() TO wa_maintenance;

COMMIT;
