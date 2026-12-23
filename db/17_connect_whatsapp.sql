-- "Connect WhatsApp" in a few clicks (Meta Embedded Signup): a client's owner links their own number from /connect.
-- Run as the table owner / superuser after 00-16. Idempotent. See docs/connect-whatsapp.md.
BEGIN;

SET LOCAL lock_timeout = '5s';

-- NULL = the token does not expire (system user tokens made by hand, or a signup configuration set to "never").
ALTER TABLE tenant_wa_credentials ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
GRANT SELECT (token_expires_at) ON tenant_wa_credentials TO wa_bot_runtime;

GRANT SELECT, INSERT, UPDATE ON tenant_wa_credentials, wa_phone_numbers TO wa_portal_owner;

-- Saves a number and its (already encrypted) token for the client set for this transaction. The client is never a
-- parameter, so a caller cannot name another one. The app has no direct write access to either table.
-- p_account_numbers: every number Meta lists in the account the token opens. One token serves all of a client's
-- numbers, so a number outside that account would stop working: refused instead.
-- Returns 'saved', or why nothing was saved: 'taken' (another client has the number), 'switched_off' (Tabitech
-- turned this number off), 'other_account' (the client already has a number in another account).
CREATE OR REPLACE FUNCTION connect_current_tenant_whatsapp(
    p_waba_id TEXT, p_phone_number_id TEXT, p_display_phone_number TEXT, p_account_numbers TEXT[],
    p_key_id TEXT, p_iv BYTEA, p_ciphertext BYTEA, p_auth_tag BYTEA, p_token_fingerprint TEXT, p_token_expires_at TIMESTAMPTZ
) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_tenant UUID := NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
    v_number public.wa_phone_numbers%ROWTYPE;
BEGIN
    IF v_tenant IS NULL THEN RAISE EXCEPTION 'no client set'; END IF;
    IF p_waba_id IS NULL OR p_phone_number_id IS NULL OR NOT p_phone_number_id = ANY (COALESCE(p_account_numbers, '{}')) THEN
        RAISE EXCEPTION 'the number must be in the account';
    END IF;
    -- Two connections at once for one client: the second sees what the first saved.
    PERFORM pg_advisory_xact_lock(hashtextextended('connect_whatsapp:' || v_tenant::text, 0));

    IF EXISTS (SELECT 1 FROM public.wa_phone_numbers p
               WHERE p.tenant_id = v_tenant AND p.is_active AND NOT p.phone_number_id = ANY (p_account_numbers)) THEN
        RETURN 'other_account';
    END IF;
    INSERT INTO public.wa_phone_numbers (tenant_id, phone_number_id, display_phone_number)
    VALUES (v_tenant, p_phone_number_id, p_display_phone_number) ON CONFLICT (phone_number_id) DO NOTHING;
    SELECT * INTO v_number FROM public.wa_phone_numbers p WHERE p.phone_number_id = p_phone_number_id;
    IF v_number.tenant_id IS DISTINCT FROM v_tenant THEN RETURN 'taken'; END IF;
    IF NOT v_number.is_active THEN RETURN 'switched_off'; END IF;
    UPDATE public.wa_phone_numbers p SET display_phone_number = p_display_phone_number WHERE p.id = v_number.id;

    INSERT INTO public.tenant_wa_credentials
        (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id, last_verified_at, token_expires_at)
    VALUES (v_tenant, p_key_id, p_iv, p_ciphertext, p_auth_tag, p_token_fingerprint, p_waba_id, NOW(), p_token_expires_at)
    ON CONFLICT (tenant_id) DO UPDATE SET
        key_id = EXCLUDED.key_id, iv = EXCLUDED.iv, ciphertext = EXCLUDED.ciphertext, auth_tag = EXCLUDED.auth_tag,
        token_fingerprint = EXCLUDED.token_fingerprint, waba_id = EXCLUDED.waba_id,
        last_verified_at = EXCLUDED.last_verified_at, token_expires_at = EXCLUDED.token_expires_at, updated_at = NOW();
    RETURN 'saved';
END;
$$;

ALTER FUNCTION connect_current_tenant_whatsapp(TEXT, TEXT, TEXT, TEXT[], TEXT, BYTEA, BYTEA, BYTEA, TEXT, TIMESTAMPTZ) OWNER TO wa_portal_owner;
REVOKE ALL ON FUNCTION connect_current_tenant_whatsapp(TEXT, TEXT, TEXT, TEXT[], TEXT, BYTEA, BYTEA, BYTEA, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION connect_current_tenant_whatsapp(TEXT, TEXT, TEXT, TEXT[], TEXT, BYTEA, BYTEA, BYTEA, TEXT, TIMESTAMPTZ) TO wa_bot_runtime;

COMMIT;
