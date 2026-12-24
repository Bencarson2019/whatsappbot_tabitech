-- Forms customers fill in inside WhatsApp (Meta calls them "Flows"), and their answers.
-- Runs after db/18_automation.sql. Safe to run again. See docs/forms.md.
BEGIN;

-- Meta does not allow a published form to change, so neither do we: a corrected form is a new one.
-- fields: [{ id: 'f1', type, label, required, options? }], checked by ingress/lib/forms.js.
CREATE TABLE IF NOT EXISTS wa_forms (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
    intro        TEXT NOT NULL CHECK (length(intro) BETWEEN 1 AND 1024),
    button       TEXT NOT NULL CHECK (length(button) BETWEEN 1 AND 20),
    thanks       TEXT NOT NULL CHECK (length(thanks) BETWEEN 1 AND 1024),
    language     TEXT NOT NULL CHECK (language IN ('fr', 'en')),
    fields       JSONB NOT NULL CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) BETWEEN 1 AND 15),
    meta_flow_id TEXT NOT NULL,
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_forms_id_tenant UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_forms_tenant ON wa_forms (tenant_id);

-- answers: [{ id, label, value }], in the order of the form.
CREATE TABLE IF NOT EXISTS wa_form_answers (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id  UUID NOT NULL,
    form_id    UUID NOT NULL,
    contact_id UUID NOT NULL,
    answers    JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_form_answers_form_tenant FOREIGN KEY (form_id, tenant_id) REFERENCES wa_forms (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_form_answers_contact_tenant FOREIGN KEY (contact_id, tenant_id) REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_form_answers_form ON wa_form_answers (form_id, tenant_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_wa_form_answers_contact ON wa_form_answers (contact_id, tenant_id);

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wa_forms', 'wa_form_answers'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO wa_bot_runtime
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, t || '_tenant_isolation', t);
    END LOOP;
END $$;
GRANT SELECT, INSERT, DELETE ON wa_forms TO wa_bot_runtime;
GRANT UPDATE (is_active) ON wa_forms TO wa_bot_runtime;
GRANT SELECT, INSERT ON wa_form_answers TO wa_bot_runtime;
GRANT SELECT ON wa_forms TO wa_portal_owner;

-- The client's own Pabbly workflow can get the answers too, for example to fill in a spreadsheet.
CREATE OR REPLACE FUNCTION wa_queue_form_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    INSERT INTO public.wa_event_outbox (tenant_id, event, payload)
    SELECT NEW.tenant_id, 'form_filled', jsonb_strip_nulls(jsonb_build_object(
        'contact', jsonb_build_object('id', c.id, 'name', c.profile_name, 'phone', c.wa_id, 'offers', c.marketing_status),
        'form', f.name, 'answers', NEW.answers))
    FROM public.wa_contacts c
    JOIN public.wa_forms f ON f.id = NEW.form_id AND f.tenant_id = c.tenant_id
    JOIN public.wa_automation_settings s ON s.tenant_id = c.tenant_id AND s.events_url IS NOT NULL
    WHERE c.id = NEW.contact_id AND c.tenant_id = NEW.tenant_id;
    RETURN NULL;
END;
$$;
ALTER FUNCTION wa_queue_form_event() OWNER TO wa_portal_owner;
REVOKE ALL ON FUNCTION wa_queue_form_event() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_wa_form_answers_event ON wa_form_answers;
CREATE TRIGGER trg_wa_form_answers_event AFTER INSERT ON wa_form_answers
    FOR EACH ROW EXECUTE FUNCTION wa_queue_form_event();

COMMIT;
