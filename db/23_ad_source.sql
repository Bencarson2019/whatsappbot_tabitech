-- Which "click to WhatsApp" ad on Facebook or Instagram a customer came from. Runs after db/22_sales.sql. Safe to run again.
BEGIN;

-- One row per customer and ad: the first message that came through it.
CREATE TABLE IF NOT EXISTS wa_ad_referrals (
    tenant_id  UUID NOT NULL,
    contact_id UUID NOT NULL,
    ad_id      TEXT NOT NULL CHECK (length(ad_id) BETWEEN 1 AND 100),
    headline   TEXT CHECK (length(headline) <= 200),
    ad_url     TEXT CHECK (length(ad_url) <= 500 AND ad_url LIKE 'https://%'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT pk_wa_ad_referrals PRIMARY KEY (tenant_id, contact_id, ad_id),
    CONSTRAINT fk_wa_ad_referrals_contact_tenant FOREIGN KEY (contact_id, tenant_id) REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_ad_referrals_contact ON wa_ad_referrals (contact_id, tenant_id);

REVOKE ALL ON wa_ad_referrals FROM PUBLIC;
ALTER TABLE wa_ad_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_ad_referrals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_ad_referrals_tenant_isolation ON wa_ad_referrals;
CREATE POLICY wa_ad_referrals_tenant_isolation ON wa_ad_referrals FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON wa_ad_referrals TO wa_bot_runtime;

COMMIT;
