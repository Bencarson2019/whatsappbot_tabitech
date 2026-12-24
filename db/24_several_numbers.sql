-- Several WhatsApp numbers per client: how many each plan includes, a name for each, the main one, and which number each message went through.
-- Run as the table owner / superuser after 00-23. Idempotent. See docs/several-numbers.md.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- label: what staff call the number, e.g. "Sales". is_main: used when nothing says which number to write from.
-- With no main number chosen, the oldest one counts as main.
ALTER TABLE wa_phone_numbers
    ADD COLUMN IF NOT EXISTS label   TEXT,
    ADD COLUMN IF NOT EXISTS is_main BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE wa_phone_numbers DROP CONSTRAINT IF EXISTS chk_wa_phone_numbers_label;
ALTER TABLE wa_phone_numbers ADD CONSTRAINT chk_wa_phone_numbers_label CHECK (length(label) BETWEEN 1 AND 40);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_phone_numbers_main ON wa_phone_numbers (tenant_id) WHERE is_main;

-- ---------------------------------------------------------------- how many a plan includes
-- The only place with these figures. They are part of the plan's price. Also shown in public/help.html.
CREATE OR REPLACE FUNCTION wa_number_limit(p_plan TEXT) RETURNS INT
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT CASE p_plan WHEN 'starter' THEN 2 WHEN 'growth' THEN 4 ELSE 25 END;
$$;

-- Refuses a number too many, however it is added. A client that moves to a smaller plan keeps the numbers it has (none
-- is ever cut off by this) but cannot add another. Runs after the insert, so ON CONFLICT DO NOTHING does not count.
CREATE OR REPLACE FUNCTION wa_check_number_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_limit INT;
BEGIN
    -- Two numbers added at once for one client: the second one counts the first. Same lock as in db/17.
    PERFORM pg_advisory_xact_lock(hashtextextended('connect_whatsapp:' || NEW.tenant_id::text, 0));
    SELECT public.wa_number_limit(t.plan_code) INTO v_limit FROM public.tenants t WHERE t.id = NEW.tenant_id;
    IF (SELECT count(*) FROM public.wa_phone_numbers p WHERE p.tenant_id = NEW.tenant_id AND p.is_active) > v_limit THEN
        RAISE EXCEPTION 'the plan includes % WhatsApp numbers', v_limit USING ERRCODE = 'check_violation', CONSTRAINT = 'wa_number_limit';
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_phone_numbers_limit_insert ON wa_phone_numbers;
CREATE TRIGGER trg_wa_phone_numbers_limit_insert AFTER INSERT ON wa_phone_numbers
    FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION wa_check_number_limit();
DROP TRIGGER IF EXISTS trg_wa_phone_numbers_limit_update ON wa_phone_numbers;
CREATE TRIGGER trg_wa_phone_numbers_limit_update AFTER UPDATE ON wa_phone_numbers
    FOR EACH ROW WHEN (NEW.is_active AND (NOT OLD.is_active OR NEW.tenant_id <> OLD.tenant_id)) EXECUTE FUNCTION wa_check_number_limit();

-- The client's number a message came to or left from. NULL = not known (older than this file).
ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS phone_number_id TEXT;
-- Only certain when the client has ever had a single number.
UPDATE wa_messages m SET phone_number_id = p.phone_number_id
FROM (SELECT tenant_id, min(phone_number_id) AS phone_number_id FROM wa_phone_numbers GROUP BY tenant_id HAVING count(*) = 1) p
WHERE p.tenant_id = m.tenant_id AND m.phone_number_id IS NULL;

-- NULL = the chatbot answers on every number.
ALTER TABLE wa_flows ADD COLUMN IF NOT EXISTS phone_number_id TEXT;

-- 'number': the number the campaign goes out from was switched off.
ALTER TABLE wa_campaigns DROP CONSTRAINT IF EXISTS wa_campaigns_pause_reason_check;
ALTER TABLE wa_campaigns ADD CONSTRAINT wa_campaigns_pause_reason_check
    CHECK (pause_reason IN ('staff', 'card', 'template', 'restricted', 'access', 'number'));

-- ---------------------------------------------------------------- the client's own numbers
-- The app cannot read wa_phone_numbers. This returns only the numbers of the client set for this transaction, the main
-- one first. Replaces current_tenant_phone_numbers() (db/16), which cannot say which number is which.
CREATE OR REPLACE FUNCTION current_tenant_numbers()
RETURNS TABLE (phone_number_id TEXT, display_phone_number TEXT, label TEXT, is_main BOOLEAN, is_active BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT p.phone_number_id, p.display_phone_number, p.label,
           p.is_active AND row_number() OVER (ORDER BY p.is_active DESC, p.is_main DESC, p.created_at, p.id) = 1, p.is_active
    FROM public.wa_phone_numbers p
    WHERE p.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    ORDER BY p.is_active DESC, p.is_main DESC, p.created_at, p.id;
$$;

-- Names a number of the client set for this transaction, or makes it the main one. The client is never a parameter.
-- Returns false when it is not an active number of this client.
CREATE OR REPLACE FUNCTION update_current_tenant_number(p_phone_number_id TEXT, p_label TEXT, p_main BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_tenant UUID := NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
BEGIN
    IF v_tenant IS NULL THEN RAISE EXCEPTION 'no client set'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('connect_whatsapp:' || v_tenant::text, 0));
    UPDATE public.wa_phone_numbers p SET label = NULLIF(btrim(p_label), '')
    WHERE p.tenant_id = v_tenant AND p.phone_number_id = p_phone_number_id AND p.is_active;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    IF p_main THEN
        -- Two steps, so there is never a moment with two main numbers.
        UPDATE public.wa_phone_numbers p SET is_main = FALSE WHERE p.tenant_id = v_tenant AND p.is_main;
        UPDATE public.wa_phone_numbers p SET is_main = TRUE WHERE p.tenant_id = v_tenant AND p.phone_number_id = p_phone_number_id;
    END IF;
    RETURN TRUE;
END;
$$;

ALTER FUNCTION wa_check_number_limit() OWNER TO wa_portal_owner;
ALTER FUNCTION current_tenant_numbers() OWNER TO wa_portal_owner;
ALTER FUNCTION update_current_tenant_number(TEXT, TEXT, BOOLEAN) OWNER TO wa_portal_owner;
REVOKE ALL ON FUNCTION wa_number_limit(TEXT), wa_check_number_limit(), current_tenant_numbers(), update_current_tenant_number(TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_numbers(), update_current_tenant_number(TEXT, TEXT, BOOLEAN), wa_number_limit(TEXT) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION wa_number_limit(TEXT) TO wa_portal_owner;

-- Tabitech adds a number by hand and switches it on or off (ingress/numbers-admin.js).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_admin') THEN
        GRANT SELECT, INSERT ON wa_phone_numbers TO wa_admin;
        GRANT EXECUTE ON FUNCTION wa_number_limit(TEXT) TO wa_admin;
        GRANT UPDATE (label, is_active) ON wa_phone_numbers TO wa_admin;
    ELSE
        RAISE NOTICE 'role wa_admin not found: grant SELECT, INSERT, UPDATE (label, is_active) ON wa_phone_numbers to your admin role';
    END IF;
END $$;

COMMIT;
