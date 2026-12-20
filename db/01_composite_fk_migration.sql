-- Composite (contact_id, tenant_id) foreign keys on wa_messages and wa_dead_letters.
-- Requires PostgreSQL 15+ (ON DELETE SET NULL (column_list)).
-- Run OUTSIDE a transaction block (CREATE INDEX CONCURRENTLY). Run as the migration/owner role, not the runtime role.

-- Step 0: pre-flight. Run 02_pre_migration_audit.sql first, as owner/BYPASSRLS role (FORCE RLS hides
--   other tenants otherwise). It must return zero rows; repair any tenant_mismatch rows before Step 4 (VALIDATE).

-- Step 1: unique index on the parent without blocking writes, then promote it.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_wa_contacts_id_tenant ON wa_contacts (id, tenant_id);

-- Step 2: supporting indexes on child tables so cascades / SET NULL don't seq scan.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wa_messages_contact_tenant     ON wa_messages (contact_id, tenant_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wa_dead_letters_contact_tenant ON wa_dead_letters (contact_id, tenant_id);

-- Step 3: constraints, short lock only. FKs added NOT VALID.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE wa_contacts
    ADD CONSTRAINT uq_wa_contacts_id_tenant UNIQUE USING INDEX uq_wa_contacts_id_tenant;

ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS wa_messages_contact_id_fkey;
ALTER TABLE wa_messages
    ADD CONSTRAINT fk_wa_messages_contact_tenant
    FOREIGN KEY (contact_id, tenant_id) REFERENCES wa_contacts (id, tenant_id)
    ON DELETE CASCADE NOT VALID;

ALTER TABLE wa_dead_letters DROP CONSTRAINT IF EXISTS wa_dead_letters_contact_id_fkey;
ALTER TABLE wa_dead_letters
    ADD CONSTRAINT fk_wa_dead_letters_contact_tenant
    FOREIGN KEY (contact_id, tenant_id) REFERENCES wa_contacts (id, tenant_id)
    ON DELETE SET NULL (contact_id) NOT VALID;   -- keeps tenant_id so RLS still sees the row

-- The original CHECK was a tautology; replaced by a real rule: dead letters always carry a tenant.
ALTER TABLE wa_dead_letters DROP CONSTRAINT IF EXISTS chk_wa_dlq_contact_tenant_pair;
ALTER TABLE wa_dead_letters
    ADD CONSTRAINT chk_wa_dlq_tenant_present CHECK (tenant_id IS NOT NULL) NOT VALID;
COMMIT;

-- Step 4: validate (only takes SHARE UPDATE EXCLUSIVE, writes continue).
ALTER TABLE wa_messages     VALIDATE CONSTRAINT fk_wa_messages_contact_tenant;
ALTER TABLE wa_dead_letters VALIDATE CONSTRAINT fk_wa_dead_letters_contact_tenant;
ALTER TABLE wa_dead_letters VALIDATE CONSTRAINT chk_wa_dlq_tenant_present;
