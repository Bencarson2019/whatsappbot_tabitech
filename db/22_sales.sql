-- Selling in WhatsApp: the client's catalogue, the orders customers send from it, and payment links.
-- Runs after db/21_forms.sql. Safe to run again. See docs/sales.md.
-- The money goes from the customer straight to the client's own payment account. It never passes through us.
BEGIN;

CREATE TABLE IF NOT EXISTS wa_sales_settings (
    tenant_id    UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    catalogue_on BOOLEAN NOT NULL DEFAULT FALSE,
    provider     TEXT NOT NULL DEFAULT 'none' CHECK (provider IN ('none', 'manual', 'tranzak')),
    instructions TEXT CHECK (length(instructions) BETWEEN 1 AND 500),
    -- The client's own Tranzak keys. The secret one is encrypted by the app (ingress/lib/wa-tokens.js) before it gets here.
    app_id       TEXT CHECK (length(app_id) BETWEEN 1 AND 100),
    key_id       TEXT,
    iv           BYTEA,
    ciphertext   BYTEA,
    auth_tag     BYTEA,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_wa_sales_manual CHECK (provider <> 'manual' OR instructions IS NOT NULL),
    CONSTRAINT chk_wa_sales_tranzak CHECK (provider <> 'tranzak' OR (app_id IS NOT NULL AND ciphertext IS NOT NULL))
);

-- items: [{ sku, name, quantity, price }]; empty for a payment a colleague asks for. amount is in whole units.
CREATE TABLE IF NOT EXISTS wa_orders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL,
    contact_id          UUID NOT NULL,
    number              BIGINT GENERATED ALWAYS AS IDENTITY,
    source              TEXT NOT NULL CHECK (source IN ('catalogue', 'staff')),
    items               JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array'),
    note                TEXT CHECK (length(note) <= 500),
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
    currency            TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    status              TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'awaiting_payment', 'paid', 'cancelled')),
    provider_request_id TEXT,
    payment_url         TEXT CHECK (length(payment_url) <= 1000),
    link_created_at     TIMESTAMPTZ,
    next_check_at       TIMESTAMPTZ,
    check_count         INT NOT NULL DEFAULT 0,
    paid_at             TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_orders_contact_tenant FOREIGN KEY (contact_id, tenant_id) REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_orders_tenant ON wa_orders (tenant_id, number DESC);
CREATE INDEX IF NOT EXISTS idx_wa_orders_contact ON wa_orders (contact_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_wa_orders_due ON wa_orders (next_check_at) WHERE next_check_at IS NOT NULL;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wa_sales_settings', 'wa_orders'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO wa_bot_runtime
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, t || '_tenant_isolation', t);
    END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON wa_sales_settings TO wa_bot_runtime;
GRANT SELECT, INSERT, UPDATE ON wa_orders TO wa_bot_runtime;
GRANT SELECT, UPDATE ON wa_orders TO wa_portal_owner;

-- Hands out the payment links to look up, across clients; ids only. Looked up more and more rarely, for two days.
-- A cancelled order is still looked up: a link already sent can still be paid, and the client must know.
CREATE OR REPLACE FUNCTION claim_payment_checks(p_limit INT)
RETURNS TABLE (id UUID, tenant_id UUID)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'p_limit must be between 1 and 200'; END IF;
    RETURN QUERY
    WITH due AS (
        SELECT o.id FROM public.wa_orders o
        WHERE o.next_check_at <= NOW() AND o.status IN ('awaiting_payment', 'cancelled') AND o.provider_request_id IS NOT NULL
        ORDER BY o.next_check_at LIMIT p_limit FOR UPDATE SKIP LOCKED
    )
    UPDATE public.wa_orders o SET check_count = o.check_count + 1,
        next_check_at = CASE WHEN o.link_created_at > NOW() - INTERVAL '48 hours'
                             THEN NOW() + LEAST(o.check_count + 1, 30) * INTERVAL '1 minute' END
    FROM due WHERE o.id = due.id RETURNING o.id, o.tenant_id;
END;
$$;

-- The client's own Pabbly workflow hears of new and paid orders, for example to fill in a spreadsheet.
CREATE OR REPLACE FUNCTION wa_queue_order_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_event TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN v_event := 'order_new';
    ELSIF NEW.status = 'paid' AND OLD.status <> 'paid' THEN v_event := 'order_paid';
    ELSE RETURN NULL;
    END IF;
    INSERT INTO public.wa_event_outbox (tenant_id, event, payload)
    SELECT NEW.tenant_id, v_event, jsonb_strip_nulls(jsonb_build_object(
        'contact', jsonb_build_object('id', c.id, 'name', c.profile_name, 'phone', c.wa_id, 'offers', c.marketing_status),
        'order', jsonb_build_object('number', NEW.number, 'items', NEW.items, 'amount', NEW.amount, 'currency', NEW.currency, 'note', NEW.note)))
    FROM public.wa_contacts c
    JOIN public.wa_automation_settings s ON s.tenant_id = c.tenant_id AND s.events_url IS NOT NULL
    WHERE c.id = NEW.contact_id AND c.tenant_id = NEW.tenant_id;
    RETURN NULL;
END;
$$;

DO $$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['claim_payment_checks(int)', 'wa_queue_order_event()'] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO wa_portal_owner', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION claim_payment_checks(INT) TO wa_bot_runtime;

DROP TRIGGER IF EXISTS trg_wa_orders_event ON wa_orders;
CREATE TRIGGER trg_wa_orders_event AFTER INSERT OR UPDATE OF status ON wa_orders
    FOR EACH ROW EXECUTE FUNCTION wa_queue_order_event();

COMMIT;
