-- Automation, phase 4: documents for the AI, chat flows, follow-ups, sharing chats among staff, events for Pabbly.
-- Run as the table owner / superuser after 00-16. Idempotent. See docs/automation.md.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- documents
-- Only the text is kept, cut into short pieces. The AI gets the pieces that match the customer's question.
CREATE TABLE IF NOT EXISTS wa_documents (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    chars      INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_documents_id_tenant UNIQUE (id, tenant_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_documents_name ON wa_documents (tenant_id, lower(name));

-- Customers often leave accents out, so both sides are compared without them. Same table as fold() in ingress/lib/words.js.
CREATE OR REPLACE FUNCTION wa_fold(p_text TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT translate(lower(p_text), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿ’', 'aaaaaaceeeeiiiinooooouuuuyy''');
$$;

CREATE TABLE IF NOT EXISTS wa_document_chunks (
    document_id UUID NOT NULL,
    position    INT NOT NULL,
    tenant_id   UUID NOT NULL,
    content     TEXT NOT NULL,
    words       TSVECTOR NOT NULL,
    PRIMARY KEY (document_id, position),
    CONSTRAINT fk_wa_document_chunks_document_tenant FOREIGN KEY (document_id, tenant_id)
        REFERENCES wa_documents (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_document_chunks_tenant ON wa_document_chunks (tenant_id);

-- ---------------------------------------------------------------- chat flows
-- steps: [{ id: 's1', text, label_id?, options: [{ title, next: 's2' | 'ai' | 'staff' }] }], checked by ingress/lib/flows.js.
CREATE TABLE IF NOT EXISTS wa_flows (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    keywords         TEXT[] NOT NULL DEFAULT '{}',
    match_anywhere   BOOLEAN NOT NULL DEFAULT FALSE,
    on_first_message BOOLEAN NOT NULL DEFAULT FALSE,
    steps            JSONB NOT NULL,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wa_flows_tenant ON wa_flows (tenant_id);

-- ---------------------------------------------------------------- follow-ups
-- trigger 'silence' = the customer did not answer the bot; 'label' = the contact got this label.
-- steps: [{ after_minutes, text }] or [{ after_minutes, template: { name, language, components, variables } }]
CREATE TABLE IF NOT EXISTS wa_followups (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    starts_on  TEXT NOT NULL CHECK (starts_on IN ('silence', 'label')),
    label_id   UUID,
    steps      JSONB NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) BETWEEN 1 AND 5),
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_followups_id_tenant UNIQUE (id, tenant_id),
    CONSTRAINT chk_wa_followups_label CHECK ((starts_on = 'label') = (label_id IS NOT NULL)),
    CONSTRAINT fk_wa_followups_label_tenant FOREIGN KEY (label_id, tenant_id) REFERENCES wa_labels (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_followups_tenant ON wa_followups (tenant_id);
CREATE INDEX IF NOT EXISTS idx_wa_followups_label ON wa_followups (label_id, tenant_id) WHERE label_id IS NOT NULL;

-- One person going through one follow-up. `step` is the next message to send, `sent` how many went out.
CREATE TABLE IF NOT EXISTS wa_followup_runs (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id    UUID NOT NULL,
    followup_id  UUID NOT NULL,
    contact_id   UUID NOT NULL,
    step         SMALLINT NOT NULL DEFAULT 0,
    sent         SMALLINT NOT NULL DEFAULT 0,
    attempts     SMALLINT NOT NULL DEFAULT 0,
    status       TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'done', 'stopped')),
    stop_reason  TEXT,
    next_at      TIMESTAMPTZ NOT NULL,
    locked_until TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_followup_runs_followup_tenant FOREIGN KEY (followup_id, tenant_id)
        REFERENCES wa_followups (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_followup_runs_contact_tenant FOREIGN KEY (contact_id, tenant_id)
        REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_followup_runs_open ON wa_followup_runs (followup_id, contact_id) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS idx_wa_followup_runs_followup ON wa_followup_runs (followup_id, tenant_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_followup_runs_contact ON wa_followup_runs (contact_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_wa_followup_runs_due ON wa_followup_runs (next_at) WHERE status IN ('waiting', 'sending');

-- ---------------------------------------------------------------- settings, and who is available
CREATE TABLE IF NOT EXISTS wa_automation_settings (
    tenant_id     UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    share_chats   BOOLEAN NOT NULL DEFAULT FALSE,
    events_url    TEXT CHECK (events_url ~ '^https://' AND length(events_url) <= 500),
    events_secret TEXT,
    events_error  TEXT
);
ALTER TABLE portal_users
    ADD COLUMN IF NOT EXISTS is_available     BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS last_chat_at     TIMESTAMPTZ;
ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS auto_assigned_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_wa_contacts_auto_assigned ON wa_contacts (auto_assigned_at) WHERE auto_assigned_at IS NOT NULL;

-- Events waiting to be sent to the client's own Pabbly Connect workflow.
CREATE TABLE IF NOT EXISTS wa_event_outbox (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    event      TEXT NOT NULL,
    payload    JSONB NOT NULL,
    attempts   SMALLINT NOT NULL DEFAULT 0,
    next_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wa_event_outbox_due ON wa_event_outbox (next_at);
CREATE INDEX IF NOT EXISTS idx_wa_event_outbox_tenant ON wa_event_outbox (tenant_id);

-- ---------------------------------------------------------------- isolation and grants
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wa_documents', 'wa_document_chunks', 'wa_flows', 'wa_followups', 'wa_followup_runs',
                             'wa_automation_settings', 'wa_event_outbox'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO wa_bot_runtime
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, t || '_tenant_isolation', t);
    END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_documents, wa_document_chunks, wa_flows, wa_followups, wa_automation_settings TO wa_bot_runtime;
GRANT SELECT, UPDATE ON wa_followup_runs TO wa_bot_runtime;
GRANT SELECT, UPDATE, DELETE ON wa_event_outbox TO wa_bot_runtime;
GRANT SELECT (is_available), UPDATE (is_available) ON portal_users TO wa_bot_runtime;
REVOKE ALL ON FUNCTION wa_fold(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wa_fold(TEXT) TO wa_bot_runtime;

GRANT SELECT ON wa_followups, wa_automation_settings, wa_contact_labels, wa_labels, wa_messages TO wa_portal_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_followup_runs TO wa_portal_owner;
GRANT SELECT, INSERT, UPDATE ON wa_event_outbox TO wa_portal_owner;

-- ---------------------------------------------------------------- starting and stopping follow-ups
-- A person goes through the same follow-up at most once in 30 days, so nobody is chased again after every chat.
CREATE OR REPLACE FUNCTION wa_followup_start(p_followup UUID, p_tenant UUID, p_contact UUID, p_minutes INT) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    INSERT INTO public.wa_followup_runs (tenant_id, followup_id, contact_id, next_at)
    SELECT p_tenant, p_followup, p_contact, NOW() + make_interval(mins => p_minutes)
    FROM public.wa_contacts c
    WHERE c.id = p_contact AND c.tenant_id = p_tenant AND c.marketing_status <> 'opted_out'
      AND NOT EXISTS (SELECT 1 FROM public.wa_followup_runs r WHERE r.followup_id = p_followup AND r.tenant_id = p_tenant
                        AND r.contact_id = p_contact AND r.created_at > NOW() - INTERVAL '30 days')
    ON CONFLICT DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION wa_followup_on_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    IF NEW.role = 'user' THEN
        -- They answered. Not reminded yet: the clock starts again with the bot's next reply. Otherwise it is over.
        DELETE FROM public.wa_followup_runs r USING public.wa_followups f
        WHERE r.contact_id = NEW.contact_id AND r.tenant_id = NEW.tenant_id AND r.status = 'waiting' AND r.sent = 0
          AND f.id = r.followup_id AND f.tenant_id = r.tenant_id AND f.starts_on = 'silence';
        UPDATE public.wa_followup_runs r SET status = 'stopped', stop_reason = 'answered', locked_until = NULL
        WHERE r.contact_id = NEW.contact_id AND r.tenant_id = NEW.tenant_id
          AND ((r.status = 'waiting' AND r.sent > 0) OR r.status = 'sending');
    ELSIF NEW.sender_type = 'bot' AND NOT (NEW.metadata ? 'followup_id' OR NEW.metadata ? 'consent')
          AND NEW.metadata->>'handoff_flagged' IS DISTINCT FROM 'true' THEN
        PERFORM public.wa_followup_start(f.id, f.tenant_id, NEW.contact_id, (f.steps->0->>'after_minutes')::int)
        FROM public.wa_followups f WHERE f.tenant_id = NEW.tenant_id AND f.starts_on = 'silence' AND f.is_active;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_messages_followup ON wa_messages;
CREATE TRIGGER trg_wa_messages_followup AFTER INSERT ON wa_messages
    FOR EACH ROW WHEN (NEW.sender_type IS DISTINCT FROM 'campaign') EXECUTE FUNCTION wa_followup_on_message();

CREATE OR REPLACE FUNCTION wa_followup_on_label() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    PERFORM public.wa_followup_start(f.id, f.tenant_id, NEW.contact_id, (f.steps->0->>'after_minutes')::int)
    FROM public.wa_followups f WHERE f.tenant_id = NEW.tenant_id AND f.label_id = NEW.label_id AND f.is_active;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_contact_labels_followup ON wa_contact_labels;
CREATE TRIGGER trg_wa_contact_labels_followup AFTER INSERT ON wa_contact_labels
    FOR EACH ROW EXECUTE FUNCTION wa_followup_on_label();

-- Hands out due follow-ups across clients; ids only. The sender does the rest under the client's own tenant context
-- (ingress/automation-runner.js). A run whose sender disappeared may have been sent, so it stops instead of repeating.
CREATE OR REPLACE FUNCTION claim_followup_runs(p_limit INT, p_plans TEXT[], p_from_hour INT DEFAULT 8, p_to_hour INT DEFAULT 20)
RETURNS TABLE (id BIGINT, tenant_id UUID)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_hour INT := extract(hour FROM clock_timestamp() AT TIME ZONE 'Africa/Douala');
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'p_limit must be between 1 and 200'; END IF;
    UPDATE public.wa_followup_runs r SET status = 'stopped', stop_reason = 'unknown', locked_until = NULL
    WHERE r.status = 'sending' AND r.locked_until < clock_timestamp();
    IF v_hour < p_from_hour OR v_hour >= p_to_hour THEN RETURN; END IF;
    RETURN QUERY
    WITH due AS (
        SELECT r.id FROM public.wa_followup_runs r
        JOIN public.wa_followups f ON f.id = r.followup_id AND f.tenant_id = r.tenant_id
        JOIN public.tenants t ON t.id = r.tenant_id
        WHERE r.status = 'waiting' AND r.next_at <= NOW() AND f.is_active
          AND t.subscription_status IN ('trialing', 'active') AND t.plan_code = ANY (p_plans)
        ORDER BY r.next_at LIMIT p_limit FOR UPDATE OF r SKIP LOCKED
    )
    UPDATE public.wa_followup_runs r SET status = 'sending', attempts = r.attempts + 1, locked_until = clock_timestamp() + INTERVAL '3 minutes'
    FROM due WHERE r.id = due.id RETURNING r.id, r.tenant_id;
END;
$$;

-- ---------------------------------------------------------------- sharing chats among staff
-- When the bot asks for a person, the available colleague who has waited longest gets the chat.
CREATE OR REPLACE FUNCTION wa_share_chat() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_user UUID;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.wa_automation_settings s WHERE s.tenant_id = NEW.tenant_id AND s.share_chats) THEN RETURN NEW; END IF;
    UPDATE public.portal_users u SET last_chat_at = clock_timestamp()
    WHERE u.id = (SELECT p.id FROM public.portal_users p
                  WHERE p.tenant_id = NEW.tenant_id AND p.is_active AND p.is_available AND p.password_hash IS NOT NULL
                  ORDER BY p.last_chat_at NULLS FIRST, p.id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING u.id INTO v_user;
    IF v_user IS NOT NULL THEN
        NEW.paused_by_user_id := v_user;
        NEW.auto_assigned_at := NOW();
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_contacts_share_chat ON wa_contacts;
CREATE TRIGGER trg_wa_contacts_share_chat BEFORE UPDATE OF bot_paused, paused_reason ON wa_contacts
    FOR EACH ROW WHEN (NEW.bot_paused AND NEW.paused_reason = 'claude_handoff' AND NEW.paused_by_user_id IS NULL
                       AND (NOT OLD.bot_paused OR OLD.paused_reason IS DISTINCT FROM 'claude_handoff'))
    EXECUTE FUNCTION wa_share_chat();

-- Nobody opened it in time: everyone is alerted again.
CREATE OR REPLACE FUNCTION release_unread_chats(p_minutes INT) RETURNS INT
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    WITH late AS (
        UPDATE public.wa_contacts c
        SET auto_assigned_at = NULL,
            paused_by_user_id = CASE WHEN c.bot_paused AND c.paused_reason = 'claude_handoff'
                                      AND (c.staff_read_at IS NULL OR c.staff_read_at < c.auto_assigned_at) THEN NULL ELSE c.paused_by_user_id END
        WHERE c.auto_assigned_at < NOW() - make_interval(mins => p_minutes)
        RETURNING 1
    ) SELECT count(*)::int FROM late;
$$;

-- ---------------------------------------------------------------- events for the client's own workflows
CREATE OR REPLACE FUNCTION wa_queue_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_event TEXT := TG_ARGV[0];
    v_contact UUID := CASE WHEN TG_TABLE_NAME = 'wa_contacts' THEN (to_jsonb(NEW)->>'id')::uuid ELSE (to_jsonb(NEW)->>'contact_id')::uuid END;
BEGIN
    INSERT INTO public.wa_event_outbox (tenant_id, event, payload)
    SELECT NEW.tenant_id, v_event, jsonb_strip_nulls(jsonb_build_object(
        'contact', jsonb_build_object('id', c.id, 'name', c.profile_name, 'phone', c.wa_id, 'offers', c.marketing_status),
        'label', (SELECT l.name FROM public.wa_labels l WHERE l.id = (to_jsonb(NEW)->>'label_id')::uuid AND l.tenant_id = NEW.tenant_id),
        'last_message', CASE WHEN v_event = 'needs_person' THEN (SELECT left(m.content, 1000) FROM public.wa_messages m
             WHERE m.tenant_id = NEW.tenant_id AND m.contact_id = c.id AND m.role = 'user' ORDER BY m.created_at DESC, m.id DESC LIMIT 1) END))
    FROM public.wa_contacts c JOIN public.wa_automation_settings s ON s.tenant_id = c.tenant_id AND s.events_url IS NOT NULL
    WHERE c.id = v_contact AND c.tenant_id = NEW.tenant_id;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_contacts_event_new ON wa_contacts;
CREATE TRIGGER trg_wa_contacts_event_new AFTER INSERT ON wa_contacts
    FOR EACH ROW WHEN (NEW.last_user_msg_at IS NOT NULL) EXECUTE FUNCTION wa_queue_event('new_contact');
DROP TRIGGER IF EXISTS trg_wa_contacts_event_person ON wa_contacts;
CREATE TRIGGER trg_wa_contacts_event_person AFTER UPDATE OF bot_paused, paused_reason ON wa_contacts
    FOR EACH ROW WHEN (NEW.bot_paused AND NEW.paused_reason = 'claude_handoff'
                       AND (NOT OLD.bot_paused OR OLD.paused_reason IS DISTINCT FROM 'claude_handoff'))
    EXECUTE FUNCTION wa_queue_event('needs_person');
DROP TRIGGER IF EXISTS trg_wa_contacts_event_offers ON wa_contacts;
CREATE TRIGGER trg_wa_contacts_event_offers AFTER UPDATE OF marketing_status ON wa_contacts
    FOR EACH ROW WHEN (NEW.marketing_status IS DISTINCT FROM OLD.marketing_status) EXECUTE FUNCTION wa_queue_event('offers_changed');
DROP TRIGGER IF EXISTS trg_wa_contact_labels_event ON wa_contact_labels;
CREATE TRIGGER trg_wa_contact_labels_event AFTER INSERT ON wa_contact_labels
    FOR EACH ROW EXECUTE FUNCTION wa_queue_event('label_added');

-- Each claim moves next_at on (1, 4, 9, ... minutes), so a failed or lost delivery comes back by itself; after 6 tries it is dropped.
CREATE OR REPLACE FUNCTION claim_outbox_events(p_limit INT) RETURNS TABLE (id UUID, tenant_id UUID)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    WITH due AS (
        SELECT o.id FROM public.wa_event_outbox o WHERE o.next_at <= NOW() ORDER BY o.next_at LIMIT LEAST(p_limit, 200) FOR UPDATE SKIP LOCKED
    )
    UPDATE public.wa_event_outbox o SET attempts = o.attempts + 1, next_at = NOW() + make_interval(mins => (o.attempts + 1) * (o.attempts + 1))
    FROM due WHERE o.id = due.id RETURNING o.id, o.tenant_id;
$$;

DO $$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['wa_followup_start(uuid,uuid,uuid,int)', 'wa_followup_on_message()', 'wa_followup_on_label()',
        'claim_followup_runs(int,text[],int,int)', 'wa_share_chat()', 'release_unread_chats(int)', 'wa_queue_event()', 'claim_outbox_events(int)'] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO wa_portal_owner', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    END LOOP;
END $$;
DO $$ BEGIN   -- /onboarding adds the ready-made menus (wa_admin: see DEPLOY.md)
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_admin') THEN GRANT SELECT, INSERT ON wa_flows TO wa_admin; END IF;
END $$;
GRANT EXECUTE ON FUNCTION claim_followup_runs(INT, TEXT[], INT, INT), release_unread_chats(INT), claim_outbox_events(INT) TO wa_bot_runtime;

COMMIT;
