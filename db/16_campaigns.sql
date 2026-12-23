-- Campaigns, phase 3: marketing consent, message templates, campaigns and their recipients.
-- Run as the table owner / superuser after 00-15. Idempotent. See docs/campaigns.md.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- consent
-- A campaign only ever goes to 'opted_in' contacts. 'unknown' = never asked, which is not consent.
ALTER TABLE wa_contacts
    ADD COLUMN IF NOT EXISTS marketing_status     TEXT NOT NULL DEFAULT 'unknown',
    ADD COLUMN IF NOT EXISTS marketing_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS custom_fields        JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE wa_contacts DROP CONSTRAINT IF EXISTS chk_wa_contacts_marketing_status;
ALTER TABLE wa_contacts ADD CONSTRAINT chk_wa_contacts_marketing_status CHECK (marketing_status IN ('unknown', 'opted_in', 'opted_out'));
CREATE INDEX IF NOT EXISTS idx_wa_contacts_opted_in ON wa_contacts (tenant_id) WHERE marketing_status = 'opted_in';

-- Proof of who agreed or refused, when and how. The app can add to it but never change it.
CREATE TABLE IF NOT EXISTS wa_consent_events (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id  UUID NOT NULL,
    contact_id UUID NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('opted_in', 'opted_out')),
    source     TEXT NOT NULL CHECK (source IN ('import', 'staff', 'customer', 'whatsapp')),
    detail     TEXT CHECK (length(detail) <= 300),
    user_id    UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_consent_events_contact_tenant FOREIGN KEY (contact_id, tenant_id)
        REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_consent_events_user_tenant FOREIGN KEY (user_id, tenant_id)
        REFERENCES portal_users (id, tenant_id) ON DELETE SET NULL (user_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_consent_events_contact ON wa_consent_events (contact_id, tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_consent_events_user ON wa_consent_events (user_id, tenant_id) WHERE user_id IS NOT NULL;

-- ---------------------------------------------------------------- templates: our copy of what Meta holds
CREATE TABLE IF NOT EXISTS wa_templates (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    meta_id         TEXT NOT NULL,
    name            TEXT NOT NULL,
    language        TEXT NOT NULL,
    category        TEXT NOT NULL,
    status          TEXT NOT NULL,
    components      JSONB NOT NULL,
    rejected_reason TEXT,
    synced_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_templates_name UNIQUE (tenant_id, name, language)
);

-- ---------------------------------------------------------------- campaigns
-- The template is copied into the campaign, so a later edit or deletion does not change what was sent.
-- daily_limit: how many different people Meta lets this business write to in 24 hours; NULL = no limit.
CREATE TABLE IF NOT EXISTS wa_campaigns (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    phone_number_id   TEXT NOT NULL,
    template_name     TEXT NOT NULL,
    template_language TEXT NOT NULL,
    components        JSONB NOT NULL,
    variables         JSONB NOT NULL DEFAULT '{}'::jsonb,
    audience          JSONB NOT NULL DEFAULT '{}'::jsonb,
    status            TEXT NOT NULL CHECK (status IN ('scheduled', 'running', 'paused', 'done', 'canceled')),
    pause_reason      TEXT CHECK (pause_reason IN ('staff', 'card', 'template', 'restricted', 'access')),
    scheduled_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    daily_limit       INT CHECK (daily_limit > 0),
    throttled_until   TIMESTAMPTZ,
    created_by        UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at        TIMESTAMPTZ,
    finished_at       TIMESTAMPTZ,
    CONSTRAINT uq_wa_campaigns_id_tenant UNIQUE (id, tenant_id),
    CONSTRAINT fk_wa_campaigns_created_by FOREIGN KEY (created_by, tenant_id)
        REFERENCES portal_users (id, tenant_id) ON DELETE SET NULL (created_by)
);
CREATE INDEX IF NOT EXISTS idx_wa_campaigns_tenant ON wa_campaigns (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_campaigns_active ON wa_campaigns (scheduled_at) WHERE status IN ('scheduled', 'running');
CREATE INDEX IF NOT EXISTS idx_wa_campaigns_created_by ON wa_campaigns (created_by, tenant_id) WHERE created_by IS NOT NULL;

-- One row per person and campaign, so nobody gets the same campaign twice.
--   pending -> sending (claimed) -> sent -> delivered -> read, or failed / skipped (no consent any more)
--   unknown = the app stopped or the connection dropped while sending: it may have arrived, so it is never sent again.
-- sent_at is set when the row is claimed, and counts towards daily_limit.
CREATE TABLE IF NOT EXISTS wa_campaign_recipients (
    campaign_id     UUID NOT NULL,
    contact_id      UUID NOT NULL,
    tenant_id       UUID NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'unknown', 'skipped')),
    attempts        SMALLINT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until    TIMESTAMPTZ,
    sent_at         TIMESTAMPTZ,
    message_id      BIGINT,
    error_code      INT,
    error           TEXT,
    PRIMARY KEY (campaign_id, contact_id),
    CONSTRAINT fk_wa_campaign_recipients_campaign_tenant FOREIGN KEY (campaign_id, tenant_id)
        REFERENCES wa_campaigns (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_campaign_recipients_contact_tenant FOREIGN KEY (contact_id, tenant_id)
        REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_campaign_recipients_message_tenant FOREIGN KEY (message_id, tenant_id)
        REFERENCES wa_messages (id, tenant_id) ON DELETE SET NULL (message_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_campaign_recipients_contact ON wa_campaign_recipients (contact_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_wa_campaign_recipients_message ON wa_campaign_recipients (message_id, tenant_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_campaign_recipients_pending ON wa_campaign_recipients (campaign_id, next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_wa_campaign_recipients_sending ON wa_campaign_recipients (locked_until) WHERE status = 'sending';
CREATE INDEX IF NOT EXISTS idx_wa_campaign_recipients_sent ON wa_campaign_recipients (tenant_id, sent_at) WHERE sent_at IS NOT NULL;

-- ---------------------------------------------------------------- isolation and grants
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wa_consent_events', 'wa_templates', 'wa_campaigns', 'wa_campaign_recipients'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO wa_bot_runtime
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, t || '_tenant_isolation', t);
    END LOOP;
END $$;
GRANT SELECT, INSERT ON wa_consent_events TO wa_bot_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_templates TO wa_bot_runtime;
GRANT SELECT, INSERT, UPDATE ON wa_campaigns, wa_campaign_recipients TO wa_bot_runtime;
GRANT SELECT (waba_id) ON tenant_wa_credentials TO wa_bot_runtime;   -- the account id, not a secret

GRANT SELECT, UPDATE ON wa_campaigns, wa_campaign_recipients, wa_contacts TO wa_portal_owner;
GRANT INSERT ON wa_consent_events TO wa_portal_owner;

-- ---------------------------------------------------------------- the client's own numbers
-- The app cannot read wa_phone_numbers. This returns only the numbers of the client set for this transaction.
CREATE OR REPLACE FUNCTION current_tenant_phone_numbers()
RETURNS TABLE (phone_number_id TEXT, display_phone_number TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT p.phone_number_id, p.display_phone_number FROM public.wa_phone_numbers p
    WHERE p.is_active AND p.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    ORDER BY p.created_at;
$$;

-- ---------------------------------------------------------------- Meta's answers
-- Errors that would hit every other recipient too: the campaign pauses instead of burning through the list.
CREATE OR REPLACE FUNCTION wa_campaign_pause_reason(p_code INT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT CASE
        WHEN p_code = 131042 THEN 'card'
        WHEN p_code IN (132000, 132001, 132005, 132007, 132012, 132015, 132016) THEN 'template'
        WHEN p_code IN (368, 131031, 131048, 131064) THEN 'restricted'
        WHEN p_code IN (10, 190, 200, 131005, 133010) THEN 'access'
    END;
$$;

-- Copies a campaign message's delivery status to its recipient row, which outlives the message (90 days).
CREATE OR REPLACE FUNCTION wa_campaign_track_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_code INT := CASE WHEN NEW.delivery_status = 'failed' THEN substring(NEW.delivery_error FROM '^\d{1,6}\y')::int END;
    v_campaign UUID;
    v_contact UUID;
BEGIN
    UPDATE public.wa_campaign_recipients r
    SET status = NEW.delivery_status, error_code = v_code,
        error = CASE WHEN NEW.delivery_status = 'failed' THEN NEW.delivery_error END
    WHERE r.message_id = NEW.id AND r.tenant_id = NEW.tenant_id
    RETURNING r.campaign_id, r.contact_id INTO v_campaign, v_contact;
    IF v_campaign IS NULL OR v_code IS NULL THEN RETURN NULL; END IF;

    IF v_code = 131050 THEN   -- the customer stopped this business's offers inside WhatsApp
        UPDATE public.wa_contacts c SET marketing_status = 'opted_out', marketing_updated_at = NOW()
        WHERE c.id = v_contact AND c.tenant_id = NEW.tenant_id AND c.marketing_status <> 'opted_out';
        IF FOUND THEN
            INSERT INTO public.wa_consent_events (tenant_id, contact_id, status, source, detail)
            VALUES (NEW.tenant_id, v_contact, 'opted_out', 'whatsapp', 'error 131050');
        END IF;
    ELSIF public.wa_campaign_pause_reason(v_code) IS NOT NULL THEN
        UPDATE public.wa_campaigns c SET status = 'paused', pause_reason = public.wa_campaign_pause_reason(v_code), finished_at = NULL
        WHERE c.id = v_campaign AND c.tenant_id = NEW.tenant_id AND c.status IN ('running', 'done');
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_messages_campaign_delivery ON wa_messages;
CREATE TRIGGER trg_wa_messages_campaign_delivery AFTER UPDATE OF delivery_status ON wa_messages
    FOR EACH ROW WHEN (NEW.sender_type = 'campaign' AND NEW.delivery_status IS DISTINCT FROM OLD.delivery_status)
    EXECUTE FUNCTION wa_campaign_track_delivery();

-- ---------------------------------------------------------------- claiming work
-- Starts due campaigns, closes finished ones, and hands out up to p_limit people to write to. One caller at a time
-- (advisory lock), so the daily limit holds even with several app processes. The sender then checks consent again and
-- does everything else under the client's own tenant context (ingress/campaign-sender.js).
-- p_from_hour / p_to_hour: Cameroon time; nobody gets an offer at night. p_plans: plans that include campaigns.
CREATE OR REPLACE FUNCTION claim_campaign_recipients(p_limit INT, p_plans TEXT[], p_from_hour INT DEFAULT 8, p_to_hour INT DEFAULT 20)
RETURNS TABLE (tenant_id UUID, campaign_id UUID, contact_id UUID)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_hour INT := extract(hour FROM clock_timestamp() AT TIME ZONE 'Africa/Douala');
    v_left INT := p_limit;
    v_room INT;
    v_got  INT;
    c      RECORD;
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'p_limit must be between 1 and 200'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtext('claim_campaign_recipients')) THEN RETURN; END IF;

    UPDATE public.wa_campaign_recipients r SET status = 'unknown', locked_until = NULL
    WHERE r.status = 'sending' AND r.locked_until < clock_timestamp();
    UPDATE public.wa_campaigns k SET status = 'done', finished_at = NOW()
    WHERE k.status = 'running' AND NOT EXISTS (
        SELECT 1 FROM public.wa_campaign_recipients r WHERE r.campaign_id = k.id AND r.status IN ('pending', 'sending'));

    IF v_hour < p_from_hour OR v_hour >= p_to_hour THEN RETURN; END IF;

    UPDATE public.wa_campaigns k SET status = 'running', started_at = COALESCE(k.started_at, NOW())
    WHERE k.status = 'scheduled' AND k.scheduled_at <= NOW();

    -- A small share per campaign and round, so one large campaign does not hold up the other clients.
    FOR c IN
        SELECT k.id, k.tenant_id, k.daily_limit FROM public.wa_campaigns k JOIN public.tenants t ON t.id = k.tenant_id
        WHERE k.status = 'running' AND (k.throttled_until IS NULL OR k.throttled_until < NOW())
          AND t.subscription_status IN ('trialing', 'active') AND t.plan_code = ANY (p_plans)
        ORDER BY random()
    LOOP
        EXIT WHEN v_left <= 0;
        v_room := LEAST(v_left, 20);
        IF c.daily_limit IS NOT NULL THEN
            v_room := LEAST(v_room, c.daily_limit - (
                SELECT count(DISTINCT r.contact_id)::int FROM public.wa_campaign_recipients r
                WHERE r.tenant_id = c.tenant_id AND r.sent_at > NOW() - INTERVAL '24 hours'));
        END IF;
        CONTINUE WHEN v_room <= 0;
        RETURN QUERY
        WITH cand AS (
            SELECT r.contact_id FROM public.wa_campaign_recipients r
            WHERE r.campaign_id = c.id AND r.status = 'pending' AND r.next_attempt_at <= NOW()
            ORDER BY r.next_attempt_at LIMIT v_room FOR UPDATE SKIP LOCKED
        )
        UPDATE public.wa_campaign_recipients r
        SET status = 'sending', attempts = r.attempts + 1, sent_at = clock_timestamp(), locked_until = clock_timestamp() + INTERVAL '3 minutes'
        FROM cand WHERE r.campaign_id = c.id AND r.contact_id = cand.contact_id
        RETURNING r.tenant_id, r.campaign_id, r.contact_id;
        GET DIAGNOSTICS v_got = ROW_COUNT;
        v_left := v_left - v_got;
    END LOOP;
END;
$$;

ALTER FUNCTION current_tenant_phone_numbers()                       OWNER TO wa_portal_owner;
ALTER FUNCTION wa_campaign_track_delivery()                         OWNER TO wa_portal_owner;
ALTER FUNCTION claim_campaign_recipients(INT, TEXT[], INT, INT)     OWNER TO wa_portal_owner;
REVOKE ALL ON FUNCTION current_tenant_phone_numbers(), wa_campaign_track_delivery(), wa_campaign_pause_reason(INT),
    claim_campaign_recipients(INT, TEXT[], INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_phone_numbers(), wa_campaign_pause_reason(INT),
    claim_campaign_recipients(INT, TEXT[], INT, INT) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION wa_campaign_pause_reason(INT) TO wa_portal_owner;

COMMIT;
