-- PRE-FLIGHT AUDIT for 01_composite_fk_migration.sql
-- Run as the table owner or a BYPASSRLS role: FORCE ROW LEVEL SECURITY hides other tenants' rows otherwise,
-- and the audit would under-report. Expect ZERO rows. Any tenant_mismatch rows must be repaired before the
-- FKs are validated, or VALIDATE CONSTRAINT will fail.
WITH audit_findings AS (
    SELECT 'wa_messages' AS table_name, 'orphaned_contact_id' AS issue_type,
           m.id::text AS row_id, m.tenant_id AS row_tenant_id, m.contact_id,
           NULL::uuid AS contact_tenant_id, m.created_at
    FROM wa_messages m
    LEFT JOIN wa_contacts c ON c.id = m.contact_id
    WHERE m.contact_id IS NOT NULL AND c.id IS NULL

    UNION ALL

    SELECT 'wa_messages', 'tenant_mismatch',
           m.id::text, m.tenant_id, m.contact_id, c.tenant_id, m.created_at
    FROM wa_messages m
    JOIN wa_contacts c ON c.id = m.contact_id
    WHERE m.tenant_id IS DISTINCT FROM c.tenant_id

    UNION ALL

    SELECT 'wa_dead_letters', 'orphaned_contact_id',
           d.id::text, d.tenant_id, d.contact_id, NULL::uuid, d.created_at
    FROM wa_dead_letters d
    LEFT JOIN wa_contacts c ON c.id = d.contact_id
    WHERE d.contact_id IS NOT NULL AND c.id IS NULL

    UNION ALL

    SELECT 'wa_dead_letters', 'tenant_mismatch',
           d.id::text, d.tenant_id, d.contact_id, c.tenant_id, d.created_at
    FROM wa_dead_letters d
    JOIN wa_contacts c ON c.id = d.contact_id
    WHERE d.tenant_id IS DISTINCT FROM c.tenant_id
)
SELECT table_name, issue_type, COUNT(*) AS affected_rows,
       MIN(created_at) AS oldest_row_at, MAX(created_at) AS newest_row_at
FROM audit_findings
GROUP BY table_name, issue_type
ORDER BY table_name, issue_type;
