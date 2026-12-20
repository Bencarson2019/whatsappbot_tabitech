-- Per-tenant WhatsApp Cloud API access tokens, for tenants whose WhatsApp Business Account (WABA) lives in their
-- own Meta Business portfolio. Tenants without a row keep using the global WHATSAPP_TOKEN.
-- Run AFTER 00 and 03, as a superuser/owner, in one transaction (psql -1 -f, or as-is: it has its own BEGIN/COMMIT).
--
-- Only ciphertext is stored. The app encrypts with AES-256-GCM using a key from WA_TOKEN_KEYS (env, never in the
-- database); key_id names the key so keys can be rotated. The GCM additional data binds each ciphertext to its
-- tenant_id, so a row copied to another tenant fails to decrypt. Nothing in the database can decrypt a token.
BEGIN;

CREATE TABLE IF NOT EXISTS tenant_wa_credentials (
    tenant_id          UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    key_id             TEXT  NOT NULL CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
    iv                 BYTEA NOT NULL CHECK (octet_length(iv) = 12),
    ciphertext         BYTEA NOT NULL CHECK (octet_length(ciphertext) BETWEEN 1 AND 4096),
    auth_tag           BYTEA NOT NULL CHECK (octet_length(auth_tag) = 16),
    -- First 12 hex chars of sha256(token): lets an admin confirm which token is stored without revealing it.
    token_fingerprint  TEXT  NOT NULL CHECK (token_fingerprint ~ '^[0-9a-f]{12}$'),
    waba_id            TEXT  CHECK (waba_id IS NULL OR waba_id ~ '^[0-9]{1,32}$'),
    last_verified_at   TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON tenant_wa_credentials FROM PUBLIC;

-- The runtime role reads only its current tenant's row (same pattern as wa_contacts / wa_messages).
ALTER TABLE tenant_wa_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_wa_credentials FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_wa_credentials_runtime_read_own ON tenant_wa_credentials;
CREATE POLICY tenant_wa_credentials_runtime_read_own
    ON tenant_wa_credentials FOR SELECT TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

GRANT SELECT (tenant_id, key_id, iv, ciphertext, auth_tag) ON tenant_wa_credentials TO wa_bot_runtime;

-- wa_admin (BYPASSRLS, see DEPLOY.md) sets, rotates and clears tokens through the admin API.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_admin') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_wa_credentials TO wa_admin;
        GRANT SELECT ON wa_phone_numbers TO wa_admin;
    ELSE
        RAISE NOTICE 'role wa_admin not found: grant SELECT, INSERT, UPDATE, DELETE ON tenant_wa_credentials to your admin role';
    END IF;
END $$;

COMMIT;
