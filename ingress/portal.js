import express from 'express';
import { readNumbers } from './lib/numbers.js';
import { UUID_RE, createRateLimiter, requireBearer, withTenant } from './lib/security.js';

/**
 * Internal/admin portal API. It is guarded by the shared ADMIN_API_TOKEN, so it is NOT safe to expose to
 * tenants: a tenant-facing portal needs a per-tenant credential and must take tenant_id from that credential.
 * All data access goes through the RLS-bound runtime pool with app.current_tenant_id set.
 */
export function registerPortalRoutes(app, runtimePool, { limiter = createRateLimiter({ windowMs: 60_000, max: 60, name: 'portal' }) } = {}) {
  const guard = [limiter, requireBearer(() => process.env.ADMIN_API_TOKEN)];

  const tenantFromRequest = (req, res, next) => {
    const tenantId = String(req.query.tenant_id || req.body?.tenant_id || '').trim();
    if (!UUID_RE.test(tenantId)) return res.status(400).json({ error: 'Valid tenant_id required' });
    req.portalTenantId = tenantId;
    return next();
  };

  app.get('/api/portal/summary', ...guard, tenantFromRequest, async (req, res) => {
    try {
      const data = await withTenant(runtimePool, req.portalTenantId, async (client) => {
        const tenant = (await client.query(
          'SELECT id, business_name, plan_code, subscription_status, ai_replies_used, monthly_ai_reply_quota, billing_period_end, trial_ends_at FROM tenants WHERE id = $1::uuid',
          [req.portalTenantId]
        )).rows[0];
        if (!tenant) return null;
        const paused = (await client.query(
          'SELECT id, wa_id, profile_name, paused_reason, paused_until, last_user_msg_at FROM wa_contacts WHERE tenant_id = $1::uuid AND bot_paused = TRUE',
          [req.portalTenantId]
        )).rows;
        const dlq = (await client.query(
          'SELECT id, wa_message_id, failed_stage, status, retry_count, max_retries, left(error_message, 200) AS error_message, last_error_at FROM wa_dead_letters WHERE tenant_id = $1::uuid ORDER BY last_error_at DESC LIMIT 25',
          [req.portalTenantId]
        )).rows;
        return { tenant, phone_numbers: await readNumbers(client, { all: true }), paused_contacts: paused, dead_letters: dlq };
      });
      if (!data) return res.status(404).json({ error: 'Tenant not found' });
      return res.json(data);
    } catch (err) {
      console.error('portal summary failed', err);
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  app.post('/api/portal/contacts/:contactId/resume', ...guard, express.json({ limit: '4kb' }), tenantFromRequest, async (req, res) => {
    if (!UUID_RE.test(req.params.contactId)) return res.status(400).json({ error: 'Invalid contactId' });
    try {
      const updated = await withTenant(runtimePool, req.portalTenantId, async (client) =>
        (await client.query(
          'UPDATE wa_contacts SET bot_paused = FALSE, paused_reason = NULL, paused_until = NULL, updated_at = NOW() WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING id, bot_paused',
          [req.params.contactId, req.portalTenantId]
        )).rows[0]
      );
      if (!updated) return res.status(404).json({ ok: false, error: 'Contact not found' });
      console.info(JSON.stringify({ audit: 'contact_resumed', tenant_id: req.portalTenantId, contact_id: updated.id, ip: req.ip }));
      return res.json({ ok: true, contact: updated });
    } catch (err) {
      console.error('portal resume failed', err);
      return res.status(500).json({ error: 'Internal error' });
    }
  });
}
