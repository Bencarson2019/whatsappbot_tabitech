-- Staff inbox, phase 1: per-client staff logins and sessions, who sent each message, delivery status, read marker.
-- Run as the table owner / superuser after 00-11. Idempotent. See docs/inbox.md.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- owner role
-- Owns the SECURITY DEFINER functions below, which must work before a tenant is known (login, session lookup,
-- delivery statuses). FORCE RLS applies to them too, so the owner is BYPASSRLS; it is NOLOGIN and holds only the
-- privileges listed here. Reject it in pg_hba.conf like wa_billing_owner.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_portal_owner') THEN
        CREATE ROLE wa_portal_owner NOLOGIN BYPASSRLS;
    END IF;
END $$;
GRANT USAGE ON SCHEMA public TO wa_portal_owner;

-- ---------------------------------------------------------------- portal_users
-- One login belongs to one client. Email is unique across clients so that login needs no client id.
-- password_hash is NULL until the person opens their invite link and chooses a password.
CREATE TABLE IF NOT EXISTS portal_users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email               TEXT NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
    display_name        TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
    role                TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('owner', 'manager', 'agent')),
    language            TEXT CHECK (language IN ('fr', 'en')),   -- chosen on screen; NULL until the first sign-in
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    password_hash       TEXT,
    invite_token_hash   BYTEA CHECK (invite_token_hash IS NULL OR octet_length(invite_token_hash) = 32),
    invite_expires_at   TIMESTAMPTZ,
    sessions_valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_portal_users_email UNIQUE (email),
    CONSTRAINT uq_portal_users_id_tenant UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS idx_portal_users_tenant ON portal_users (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_users_invite ON portal_users (invite_token_hash) WHERE invite_token_hash IS NOT NULL;

-- ---------------------------------------------------------------- portal_sessions
-- Only sha256(cookie token) is stored, so a leaked table cannot be used to sign in.
CREATE TABLE IF NOT EXISTS portal_sessions (
    token_hash   BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    user_id      UUID NOT NULL,
    tenant_id    UUID NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL,
    CONSTRAINT fk_portal_sessions_user_tenant FOREIGN KEY (user_id, tenant_id)
        REFERENCES portal_users (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_user ON portal_sessions (user_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_expires ON portal_sessions (expires_at);

-- ---------------------------------------------------------------- portal_password_resets
-- "Forgot password": one row per code sent by email. request_hash = sha256(a random id only the browser that asked
-- holds). code_hash covers that id and the 6 digits together, so the table alone does not reveal a code, and a code
-- works only in the browser that asked for it.
CREATE TABLE IF NOT EXISTS portal_password_resets (
    request_hash BYTEA PRIMARY KEY CHECK (octet_length(request_hash) = 32),
    user_id      UUID NOT NULL,
    tenant_id    UUID NOT NULL,
    code_hash    BYTEA NOT NULL CHECK (octet_length(code_hash) = 32),
    attempts     INT NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL,
    CONSTRAINT fk_portal_password_resets_user_tenant FOREIGN KEY (user_id, tenant_id)
        REFERENCES portal_users (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_portal_password_resets_user ON portal_password_resets (user_id, tenant_id, created_at);

REVOKE ALL ON portal_users, portal_sessions, portal_password_resets FROM PUBLIC;
ALTER TABLE portal_users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_users    FORCE ROW LEVEL SECURITY;
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE portal_password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_password_resets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS portal_users_tenant_isolation ON portal_users;
CREATE POLICY portal_users_tenant_isolation ON portal_users FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
-- portal_sessions and portal_password_resets have no policy: the runtime role reaches them only through the functions below.

-- The app never reads or writes password_hash directly, and cannot move a login to another client.
GRANT SELECT (id, tenant_id, email, display_name, role, language, is_active, invite_expires_at, sessions_valid_from, last_login_at, created_at)
    ON portal_users TO wa_bot_runtime;
GRANT INSERT (tenant_id, email, display_name, role, invite_token_hash, invite_expires_at) ON portal_users TO wa_bot_runtime;
GRANT UPDATE (display_name, role, language, is_active, invite_token_hash, invite_expires_at, sessions_valid_from)
    ON portal_users TO wa_bot_runtime;

GRANT SELECT, UPDATE ON portal_users TO wa_portal_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON portal_sessions, portal_password_resets TO wa_portal_owner;
GRANT SELECT ON tenants, wa_phone_numbers TO wa_portal_owner;

-- ---------------------------------------------------------------- wa_contacts
-- wa_user_id: Meta's business-scoped user id. Meta leaves the phone number out of webhooks for some customers who
-- use a WhatsApp username, so wa_id may now be NULL as long as wa_user_id is set.
-- last_phone_number_id: which of the client's numbers the customer last wrote to; staff replies go out from it.
-- last_message_id has no foreign key on purpose: retention deletes messages, and the preview then just goes empty.
ALTER TABLE wa_contacts
    ADD COLUMN IF NOT EXISTS wa_user_id           TEXT,
    ADD COLUMN IF NOT EXISTS last_phone_number_id TEXT,
    ADD COLUMN IF NOT EXISTS last_message_id      BIGINT,
    ADD COLUMN IF NOT EXISTS last_message_at      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS staff_read_at        TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS paused_by_user_id    UUID;
ALTER TABLE wa_contacts ALTER COLUMN wa_id DROP NOT NULL;

ALTER TABLE wa_contacts DROP CONSTRAINT IF EXISTS chk_wa_contacts_identity;
ALTER TABLE wa_contacts ADD CONSTRAINT chk_wa_contacts_identity CHECK (wa_id IS NOT NULL OR wa_user_id IS NOT NULL);
ALTER TABLE wa_contacts DROP CONSTRAINT IF EXISTS fk_wa_contacts_paused_by;
ALTER TABLE wa_contacts ADD CONSTRAINT fk_wa_contacts_paused_by FOREIGN KEY (paused_by_user_id, tenant_id)
    REFERENCES portal_users (id, tenant_id) ON DELETE SET NULL (paused_by_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_contacts_tenant_user_id ON wa_contacts (tenant_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_contacts_inbox ON wa_contacts (tenant_id, last_message_at DESC, id DESC) WHERE last_message_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_contacts_paused_by ON wa_contacts (paused_by_user_id, tenant_id) WHERE paused_by_user_id IS NOT NULL;

-- ---------------------------------------------------------------- wa_messages
-- role stays user/assistant (what Claude sees); sender_type says who really wrote it. NULL sender_type = a row from
-- before this migration: user -> customer, assistant -> bot.
-- client_ref: id made by the browser for each staff reply, so a double tap or a network retry sends once.
ALTER TABLE wa_messages
    ADD COLUMN IF NOT EXISTS sender_type       TEXT,
    ADD COLUMN IF NOT EXISTS sent_by_user_id   UUID,
    ADD COLUMN IF NOT EXISTS message_type      TEXT NOT NULL DEFAULT 'text',
    ADD COLUMN IF NOT EXISTS client_ref        UUID,
    ADD COLUMN IF NOT EXISTS delivery_status   TEXT,
    ADD COLUMN IF NOT EXISTS delivery_error    TEXT,
    ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;

ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS chk_wa_messages_sender;
ALTER TABLE wa_messages ADD CONSTRAINT chk_wa_messages_sender CHECK (
    sender_type IS NULL OR (role = 'user' AND sender_type = 'customer') OR (role = 'assistant' AND sender_type IN ('bot', 'staff', 'campaign')));
ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS chk_wa_messages_delivery_status;
ALTER TABLE wa_messages ADD CONSTRAINT chk_wa_messages_delivery_status CHECK (
    delivery_status IS NULL OR delivery_status IN ('sending', 'unknown', 'sent', 'delivered', 'read', 'failed'));
ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS fk_wa_messages_sent_by;
ALTER TABLE wa_messages ADD CONSTRAINT fk_wa_messages_sent_by FOREIGN KEY (sent_by_user_id, tenant_id)
    REFERENCES portal_users (id, tenant_id) ON DELETE SET NULL (sent_by_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_messages_client_ref ON wa_messages (tenant_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_messages_sent_by ON wa_messages (sent_by_user_id, tenant_id) WHERE sent_by_user_id IS NOT NULL;

-- The app records the result of a staff send. Text, author and role of a stored message stay read-only for it.
GRANT UPDATE (wa_message_id, delivery_status, delivery_error, status_updated_at) ON wa_messages TO wa_bot_runtime;
GRANT SELECT, UPDATE ON wa_messages TO wa_portal_owner;

-- Keeps the inbox order current whoever writes the message (app, retry worker). Runs with the writer's own rights.
CREATE OR REPLACE FUNCTION wa_messages_touch_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
    UPDATE public.wa_contacts c
    SET last_message_id = NEW.id, last_message_at = NEW.created_at
    WHERE c.id = NEW.contact_id AND c.tenant_id = NEW.tenant_id
      AND (c.last_message_at IS NULL OR (c.last_message_at, COALESCE(c.last_message_id, 0)) <= (NEW.created_at, NEW.id));
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_wa_messages_touch_contact ON wa_messages;
-- A campaign (db/16) shows in each conversation, but must not push thousands of silent ones to the top of the list.
CREATE TRIGGER trg_wa_messages_touch_contact AFTER INSERT ON wa_messages
    FOR EACH ROW WHEN (NEW.sender_type IS DISTINCT FROM 'campaign') EXECUTE FUNCTION wa_messages_touch_contact();
REVOKE ALL ON FUNCTION wa_messages_touch_contact() FROM PUBLIC;

-- Backfill for conversations that already exist.
UPDATE wa_contacts c SET last_message_id = m.id, last_message_at = m.created_at
FROM (SELECT DISTINCT ON (contact_id) contact_id, tenant_id, id, created_at
      FROM wa_messages ORDER BY contact_id, created_at DESC, id DESC) m
WHERE m.contact_id = c.id AND m.tenant_id = c.tenant_id AND c.last_message_at IS NULL;
-- Only certain when the client has a single number; the others are filled by the customer's next message.
UPDATE wa_contacts c SET last_phone_number_id = p.phone_number_id
FROM (SELECT tenant_id, min(phone_number_id) AS phone_number_id
      FROM wa_phone_numbers WHERE is_active GROUP BY tenant_id HAVING count(*) = 1) p
WHERE p.tenant_id = c.tenant_id AND c.last_phone_number_id IS NULL;

-- ---------------------------------------------------------------- login and sessions
DROP FUNCTION IF EXISTS portal_login_lookup(TEXT);
CREATE FUNCTION portal_login_lookup(p_email TEXT)
RETURNS TABLE (user_id UUID, password_hash TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    SELECT u.id, u.password_hash FROM public.portal_users u
    WHERE u.email = lower(p_email) AND u.is_active AND u.password_hash IS NOT NULL;
$$;

-- Uses an invite once: sets the password, ends older sessions and burns the link.
DROP FUNCTION IF EXISTS portal_accept_invite(BYTEA, TEXT);
CREATE FUNCTION portal_accept_invite(p_invite_hash BYTEA, p_password_hash TEXT)
RETURNS TABLE (user_id UUID)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    UPDATE public.portal_users u
    SET password_hash = p_password_hash, invite_token_hash = NULL, invite_expires_at = NULL,
        sessions_valid_from = clock_timestamp()
    WHERE u.invite_token_hash = p_invite_hash AND u.invite_expires_at > NOW() AND u.is_active
      AND length(p_password_hash) BETWEEN 40 AND 400
    RETURNING u.id;
$$;

DROP FUNCTION IF EXISTS portal_create_session(UUID, BYTEA);
CREATE FUNCTION portal_create_session(p_user_id UUID, p_token_hash BYTEA)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_expires TIMESTAMPTZ;
BEGIN
    -- Opportunistic cleanup, so no extra scheduled job is needed.
    DELETE FROM public.portal_sessions WHERE token_hash IN (
        SELECT s.token_hash FROM public.portal_sessions s WHERE s.expires_at < NOW() LIMIT 200 FOR UPDATE SKIP LOCKED);
    INSERT INTO public.portal_sessions (token_hash, user_id, tenant_id, created_at, expires_at)
    SELECT p_token_hash, u.id, u.tenant_id, clock_timestamp(), NOW() + INTERVAL '30 days'
    FROM public.portal_users u WHERE u.id = p_user_id AND u.is_active
    RETURNING expires_at INTO v_expires;
    UPDATE public.portal_users SET last_login_at = NOW() WHERE id = p_user_id AND v_expires IS NOT NULL;
    RETURN v_expires;
END;
$$;

-- Cookie -> who is asking and for which client. A session ends after 30 days, after 7 idle days, when the login is
-- switched off, or when sessions_valid_from moves past it (password change, "sign out everywhere").
DROP FUNCTION IF EXISTS portal_resolve_session(BYTEA);
CREATE FUNCTION portal_resolve_session(p_token_hash BYTEA)
RETURNS TABLE (user_id UUID, tenant_id UUID, email TEXT, display_name TEXT, role TEXT, language TEXT, business_name TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
    UPDATE public.portal_sessions s SET last_seen_at = NOW()
    WHERE s.token_hash = p_token_hash AND s.last_seen_at < NOW() - INTERVAL '5 minutes'
      AND s.last_seen_at > NOW() - INTERVAL '7 days';
    RETURN QUERY
    SELECT u.id, u.tenant_id, u.email, u.display_name, u.role, u.language, t.business_name
    FROM public.portal_sessions s
    JOIN public.portal_users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
    JOIN public.tenants t ON t.id = u.tenant_id
    WHERE s.token_hash = p_token_hash AND u.is_active AND s.expires_at > NOW()
      AND s.last_seen_at > NOW() - INTERVAL '7 days' AND s.created_at >= u.sessions_valid_from;
END;
$$;

DROP FUNCTION IF EXISTS portal_delete_session(BYTEA);
CREATE FUNCTION portal_delete_session(p_token_hash BYTEA) RETURNS VOID
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
    DELETE FROM public.portal_sessions WHERE token_hash = p_token_hash;
$$;

-- Records a reset code and says where to send it. No row = unknown or switched-off login, or too many codes lately
-- (3 an hour, 6 a day); the app answers the visitor the same way in every case.
DROP FUNCTION IF EXISTS portal_start_reset(TEXT, BYTEA, BYTEA);
CREATE FUNCTION portal_start_reset(p_email TEXT, p_request_hash BYTEA, p_code_hash BYTEA)
RETURNS TABLE (user_id UUID, email TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_user public.portal_users%ROWTYPE;
BEGIN
    -- The row lock makes the limits hold when requests arrive together.
    SELECT u.* INTO v_user FROM public.portal_users u WHERE u.email = lower(p_email) AND u.is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    DELETE FROM public.portal_password_resets r WHERE r.user_id = v_user.id AND r.created_at < NOW() - INTERVAL '1 day';
    IF (SELECT count(*) >= 6 OR count(*) FILTER (WHERE r.created_at > NOW() - INTERVAL '1 hour') >= 3
        FROM public.portal_password_resets r WHERE r.user_id = v_user.id) THEN
        RETURN;
    END IF;
    INSERT INTO public.portal_password_resets (request_hash, user_id, tenant_id, code_hash, expires_at)
    VALUES (p_request_hash, v_user.id, v_user.tenant_id, p_code_hash, NOW() + INTERVAL '15 minutes');
    RETURN QUERY SELECT v_user.id, v_user.email;
END;
$$;

-- Checks a code: 15 minutes, 5 tries, one use. Success sets the password, ends every session and voids other codes
-- and any open invite link.
DROP FUNCTION IF EXISTS portal_finish_reset(BYTEA, BYTEA, TEXT);
CREATE FUNCTION portal_finish_reset(p_request_hash BYTEA, p_code_hash BYTEA, p_password_hash TEXT)
RETURNS TABLE (user_id UUID, email TEXT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_user UUID;
    v_ok   BOOLEAN;
BEGIN
    -- Counting the try and reading the row in one UPDATE means parallel guesses cannot share an attempt.
    UPDATE public.portal_password_resets r SET attempts = r.attempts + 1
    WHERE r.request_hash = p_request_hash AND r.expires_at > NOW() AND r.attempts < 5
    RETURNING r.user_id, r.code_hash = p_code_hash INTO v_user, v_ok;
    IF v_ok IS NOT TRUE OR length(p_password_hash) NOT BETWEEN 40 AND 400 THEN RETURN; END IF;

    -- Expired rather than deleted, so they still count towards the hourly and daily limits.
    UPDATE public.portal_password_resets r SET expires_at = NOW() WHERE r.user_id = v_user AND r.expires_at > NOW();
    RETURN QUERY
    UPDATE public.portal_users u
    SET password_hash = p_password_hash, invite_token_hash = NULL, invite_expires_at = NULL,
        sessions_valid_from = clock_timestamp()
    WHERE u.id = v_user AND u.is_active
    RETURNING u.id, u.email;
END;
$$;

-- ---------------------------------------------------------------- delivery statuses
-- Statuses can arrive late or out of order, so a message only ever moves forward; 'failed' never replaces a message
-- that was already delivered. Returns false when no message with that id exists for the number's client.
DROP FUNCTION IF EXISTS apply_wa_message_status(TEXT, TEXT, TEXT, TEXT);
CREATE FUNCTION apply_wa_message_status(p_phone_number_id TEXT, p_wamid TEXT, p_status TEXT, p_error TEXT DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_tenant UUID;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
        RETURN FALSE;
    END IF;
    SELECT p.tenant_id INTO v_tenant FROM public.wa_phone_numbers p WHERE p.phone_number_id = p_phone_number_id;
    IF v_tenant IS NULL THEN RETURN FALSE; END IF;

    UPDATE public.wa_messages m
    SET delivery_status = p_status, status_updated_at = NOW(),
        delivery_error = CASE WHEN p_status = 'failed' THEN left(p_error, 300) END
    WHERE m.tenant_id = v_tenant AND m.wa_message_id = p_wamid AND m.role = 'assistant'
      AND CASE p_status
            WHEN 'sent'      THEN COALESCE(m.delivery_status, 'sending') IN ('sending', 'unknown')
            WHEN 'delivered' THEN COALESCE(m.delivery_status, 'sending') NOT IN ('delivered', 'read')
            WHEN 'read'      THEN m.delivery_status IS DISTINCT FROM 'read'
            ELSE COALESCE(m.delivery_status, 'sending') NOT IN ('delivered', 'read', 'failed')
          END;
    RETURN FOUND OR EXISTS (
        SELECT 1 FROM public.wa_messages m WHERE m.tenant_id = v_tenant AND m.wa_message_id = p_wamid);
END;
$$;

-- ---------------------------------------------------------------- ownership and grants
ALTER FUNCTION portal_login_lookup(TEXT)                       OWNER TO wa_portal_owner;
ALTER FUNCTION portal_accept_invite(BYTEA, TEXT)               OWNER TO wa_portal_owner;
ALTER FUNCTION portal_create_session(UUID, BYTEA)              OWNER TO wa_portal_owner;
ALTER FUNCTION portal_resolve_session(BYTEA)                   OWNER TO wa_portal_owner;
ALTER FUNCTION portal_delete_session(BYTEA)                    OWNER TO wa_portal_owner;
ALTER FUNCTION portal_start_reset(TEXT, BYTEA, BYTEA)          OWNER TO wa_portal_owner;
ALTER FUNCTION portal_finish_reset(BYTEA, BYTEA, TEXT)         OWNER TO wa_portal_owner;
ALTER FUNCTION apply_wa_message_status(TEXT, TEXT, TEXT, TEXT) OWNER TO wa_portal_owner;

REVOKE ALL ON FUNCTION portal_login_lookup(TEXT), portal_accept_invite(BYTEA, TEXT), portal_create_session(UUID, BYTEA),
    portal_resolve_session(BYTEA), portal_delete_session(BYTEA), portal_start_reset(TEXT, BYTEA, BYTEA),
    portal_finish_reset(BYTEA, BYTEA, TEXT), apply_wa_message_status(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_login_lookup(TEXT), portal_accept_invite(BYTEA, TEXT), portal_create_session(UUID, BYTEA),
    portal_resolve_session(BYTEA), portal_delete_session(BYTEA), portal_start_reset(TEXT, BYTEA, BYTEA),
    portal_finish_reset(BYTEA, BYTEA, TEXT) TO wa_bot_runtime;
GRANT EXECUTE ON FUNCTION apply_wa_message_status(TEXT, TEXT, TEXT, TEXT) TO wa_ingress_router, wa_bot_runtime;

COMMIT;
