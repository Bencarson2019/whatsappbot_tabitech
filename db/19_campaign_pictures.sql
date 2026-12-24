-- Pictures in campaigns, and who answered a campaign.
-- Runs after db/18_automation.sql. Safe to run again.
BEGIN;

-- Pictures managers upload for their templates and campaigns. media_id is Meta's copy for one sending number; Meta
-- deletes it after 30 days, so it is uploaded again when needed (ingress/lib/images.js).
CREATE TABLE IF NOT EXISTS wa_images (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    sha256       BYTEA NOT NULL,
    mime_type    TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png')),
    data         BYTEA NOT NULL CHECK (octet_length(data) <= 5242880),
    media_id     TEXT,
    media_number TEXT,
    media_at     TIMESTAMPTZ,
    used_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_images_id_tenant UNIQUE (id, tenant_id),
    CONSTRAINT uq_wa_images_content UNIQUE (tenant_id, sha256)
);
REVOKE ALL ON wa_images FROM PUBLIC;
ALTER TABLE wa_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_images FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_images_tenant_isolation ON wa_images;
CREATE POLICY wa_images_tenant_isolation ON wa_images FOR ALL TO wa_bot_runtime
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_images TO wa_bot_runtime;

ALTER TABLE wa_templates ADD COLUMN IF NOT EXISTS image_id UUID;
ALTER TABLE wa_campaigns ADD COLUMN IF NOT EXISTS image_id UUID;
ALTER TABLE wa_templates DROP CONSTRAINT IF EXISTS fk_wa_templates_image_tenant;
ALTER TABLE wa_templates ADD CONSTRAINT fk_wa_templates_image_tenant FOREIGN KEY (image_id, tenant_id)
    REFERENCES wa_images (id, tenant_id) ON DELETE SET NULL (image_id);
ALTER TABLE wa_campaigns DROP CONSTRAINT IF EXISTS fk_wa_campaigns_image_tenant;
ALTER TABLE wa_campaigns ADD CONSTRAINT fk_wa_campaigns_image_tenant FOREIGN KEY (image_id, tenant_id)
    REFERENCES wa_images (id, tenant_id) ON DELETE SET NULL (image_id);
CREATE INDEX IF NOT EXISTS idx_wa_templates_image ON wa_templates (image_id, tenant_id) WHERE image_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_campaigns_image ON wa_campaigns (image_id, tenant_id) WHERE image_id IS NOT NULL;

-- First message from the person within 7 days of the campaign (ingress/pipeline.js). A refusal of offers is not a reply.
ALTER TABLE wa_campaign_recipients
    ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS refused_at TIMESTAMPTZ;

COMMIT;
