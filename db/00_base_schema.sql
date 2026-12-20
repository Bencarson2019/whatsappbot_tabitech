-- Base schema for a fresh database. Safe on an existing one (CREATE ... IF NOT EXISTS, policies recreated).
-- Run first, as a superuser/owner role. Requires PostgreSQL 13+ (gen_random_uuid) and 15+ for later migrations.
BEGIN;

-- Runtime role used by the app (RLS-bound). Created NOLOGIN if missing; give it LOGIN/password or grant it to
-- your login role as appropriate for your environment.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_bot_runtime') THEN
        CREATE ROLE wa_bot_runtime NOLOGIN;
    END IF;
END $$;

-- ---------------------------------------------------------------- tenants
-- RLS, policy and billing columns are added in 03_tenants_quota_billing.sql.
CREATE TABLE IF NOT EXISTS tenants (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_name             TEXT NOT NULL,
    plan_code                 TEXT NOT NULL DEFAULT 'starter'
                              CHECK (plan_code IN ('starter', 'growth', 'pro', 'custom')),
    subscription_status       TEXT NOT NULL DEFAULT 'trialing'
                              CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled')),
    system_prompt             TEXT NOT NULL DEFAULT 'You are a concise, helpful WhatsApp assistant.',
    monthly_ai_reply_quota    INT NOT NULL DEFAULT 1000 CHECK (monthly_ai_reply_quota >= 0),
    ai_replies_used           INT NOT NULL DEFAULT 0 CHECK (ai_replies_used >= 0),
    billing_period_start      TIMESTAMPTZ NOT NULL DEFAULT DATE_TRUNC('month', NOW()),
    billing_period_end        TIMESTAMPTZ NOT NULL DEFAULT (DATE_TRUNC('month', NOW()) + INTERVAL '1 month'),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_tenants_billing_window CHECK (billing_period_end > billing_period_start)
);

-- ---------------------------------------------------------------- wa_phone_numbers
-- Not exposed to the runtime role: it is only read through resolve_wa_tenant() (SECURITY DEFINER).
CREATE TABLE IF NOT EXISTS wa_phone_numbers (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    phone_number_id      TEXT NOT NULL,
    display_phone_number TEXT NOT NULL,
    is_active            BOOLEAN NOT NULL DEFAULT TRUE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_phone_numbers_phone_number_id UNIQUE (phone_number_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_phone_numbers_tenant ON wa_phone_numbers (tenant_id);
REVOKE ALL ON wa_phone_numbers FROM PUBLIC;

-- ---------------------------------------------------------------- wa_contacts
CREATE TABLE IF NOT EXISTS wa_contacts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    wa_id            TEXT NOT NULL,
    profile_name     TEXT,
    bot_paused       BOOLEAN NOT NULL DEFAULT FALSE,
    paused_reason    TEXT,
    paused_until     TIMESTAMPTZ,
    last_user_msg_at TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_contacts_tenant_wa_id UNIQUE (tenant_id, wa_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_contacts_paused ON wa_contacts (tenant_id) WHERE bot_paused;

-- ---------------------------------------------------------------- wa_messages
-- contact_id uses the default single-column FK name (wa_messages_contact_id_fkey) that
-- 01_composite_fk_migration.sql replaces with the composite (contact_id, tenant_id) FK.
CREATE TABLE IF NOT EXISTS wa_messages (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    contact_id    UUID NOT NULL REFERENCES wa_contacts(id) ON DELETE CASCADE,
    wa_message_id TEXT,
    role          TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content       TEXT NOT NULL,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Dedupe key used by ON CONFLICT (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_messages_tenant_wamid
    ON wa_messages (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_messages_history ON wa_messages (contact_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_created_at ON wa_messages (created_at);

-- ---------------------------------------------------------------- wa_dead_letters
CREATE TABLE IF NOT EXISTS wa_dead_letters (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    contact_id       UUID REFERENCES wa_contacts(id) ON DELETE SET NULL,
    wa_message_id    TEXT,
    failed_stage     TEXT NOT NULL
                     CHECK (failed_stage IN ('db_context', 'claude_call', 'whatsapp_send', 'save_reply')),
    status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'retrying', 'resolved', 'exhausted')),
    retry_count      INT NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    max_retries      INT NOT NULL DEFAULT 5 CHECK (max_retries >= 0),
    error_message    TEXT,
    payload_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_error_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wa_dead_letters_tenant_last_error ON wa_dead_letters (tenant_id, last_error_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_dead_letters_retention ON wa_dead_letters (created_at) WHERE status IN ('resolved', 'exhausted');

-- ---------------------------------------------------------------- RLS and grants
REVOKE ALL ON wa_contacts, wa_messages, wa_dead_letters FROM PUBLIC;

ALTER TABLE wa_contacts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_contacts     FORCE ROW LEVEL SECURITY;
ALTER TABLE wa_messages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_messages     FORCE ROW LEVEL SECURITY;
ALTER TABLE wa_dead_letters ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_dead_letters FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wa_contacts_tenant_isolation ON wa_contacts;
CREATE POLICY wa_contacts_tenant_isolation ON wa_contacts FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS wa_messages_tenant_isolation ON wa_messages;
CREATE POLICY wa_messages_tenant_isolation ON wa_messages FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS wa_dead_letters_tenant_isolation ON wa_dead_letters;
CREATE POLICY wa_dead_letters_tenant_isolation ON wa_dead_letters FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON wa_contacts     TO wa_bot_runtime;
GRANT SELECT, INSERT         ON wa_messages     TO wa_bot_runtime;
GRANT SELECT, INSERT, UPDATE ON wa_dead_letters TO wa_bot_runtime;

COMMIT;
