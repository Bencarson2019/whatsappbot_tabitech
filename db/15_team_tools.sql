-- Staff inbox, phase 2: labels, notes, quick replies and stored files. Run as the table owner / superuser after 00-14.
-- Idempotent. See docs/inbox.md. Chat assignment needs no new column: wa_contacts.paused_by_user_id is the person who
-- has the conversation.
BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_messages_id_tenant ON wa_messages (id, tenant_id);

-- ---------------------------------------------------------------- labels
CREATE TABLE IF NOT EXISTS wa_labels (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
    color      TEXT NOT NULL DEFAULT 'grey' CHECK (color IN ('grey', 'green', 'blue', 'amber', 'red', 'violet')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_labels_id_tenant UNIQUE (id, tenant_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_labels_name ON wa_labels (tenant_id, lower(name));

CREATE TABLE IF NOT EXISTS wa_contact_labels (
    contact_id UUID NOT NULL,
    label_id   UUID NOT NULL,
    tenant_id  UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (contact_id, label_id),
    CONSTRAINT fk_wa_contact_labels_contact_tenant FOREIGN KEY (contact_id, tenant_id)
        REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_contact_labels_label_tenant FOREIGN KEY (label_id, tenant_id)
        REFERENCES wa_labels (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wa_contact_labels_label ON wa_contact_labels (label_id, tenant_id);

-- ---------------------------------------------------------------- notes
-- Seen by staff only: never sent to the customer or to Claude. Kept as long as the contact, unlike messages.
CREATE TABLE IF NOT EXISTS wa_contact_notes (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      UUID NOT NULL,
    contact_id     UUID NOT NULL,
    author_user_id UUID,
    body           TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_contact_notes_contact_tenant FOREIGN KEY (contact_id, tenant_id)
        REFERENCES wa_contacts (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_wa_contact_notes_author_tenant FOREIGN KEY (author_user_id, tenant_id)
        REFERENCES portal_users (id, tenant_id) ON DELETE SET NULL (author_user_id)
);
CREATE INDEX IF NOT EXISTS idx_wa_contact_notes_contact ON wa_contact_notes (contact_id, tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_contact_notes_author ON wa_contact_notes (author_user_id, tenant_id) WHERE author_user_id IS NOT NULL;

-- ---------------------------------------------------------------- quick replies
CREATE TABLE IF NOT EXISTS wa_quick_replies (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    shortcut   TEXT NOT NULL CHECK (shortcut = lower(shortcut) AND length(shortcut) BETWEEN 1 AND 30 AND shortcut !~ '[[:space:]/]'),
    body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_wa_quick_replies_shortcut UNIQUE (tenant_id, shortcut)
);

-- ---------------------------------------------------------------- stored files
-- A file staff sent, or one a customer sent, saved the first time staff open it (Meta deletes it after 7 days).
-- Goes away with its message, so the 90-day clean-up covers it.
CREATE TABLE IF NOT EXISTS wa_message_media (
    message_id BIGINT PRIMARY KEY,
    tenant_id  UUID NOT NULL,
    mime_type  TEXT NOT NULL,
    file_name  TEXT CHECK (length(file_name) <= 200),
    size_bytes INT GENERATED ALWAYS AS (octet_length(data)) STORED,
    data       BYTEA NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 16777216),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_wa_message_media_message_tenant FOREIGN KEY (message_id, tenant_id)
        REFERENCES wa_messages (id, tenant_id) ON DELETE CASCADE
);
ALTER TABLE wa_message_media ALTER COLUMN data SET STORAGE EXTERNAL;   -- photos and PDFs do not compress further
CREATE INDEX IF NOT EXISTS idx_wa_message_media_tenant ON wa_message_media (tenant_id) INCLUDE (size_bytes);

-- ---------------------------------------------------------------- isolation and grants
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['wa_labels', 'wa_contact_labels', 'wa_contact_notes', 'wa_quick_replies', 'wa_message_media'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO wa_bot_runtime
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, t || '_tenant_isolation', t);
    END LOOP;
END $$;
GRANT SELECT, INSERT, DELETE ON wa_labels, wa_contact_labels, wa_contact_notes, wa_quick_replies TO wa_bot_runtime;
GRANT SELECT, INSERT ON wa_message_media TO wa_bot_runtime;

COMMIT;
