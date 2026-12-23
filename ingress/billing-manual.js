import express from 'express';
import { UUID_RE, createRateLimiter, requireBearer } from './lib/security.js';
import { PLAN_QUOTAS } from './billing-webhook.js';

const REFERENCE_RE = /^[\p{L}\p{N} ._/#:-]{3,80}$/u;

/**
 * Records a payment received outside the payment providers (cash, bank transfer, direct Mobile Money): one month
 * or one year, under the same rules as an online payment. The reference (receipt or transfer number) makes it safe to send twice.
 *   POST /api/admin/tenants/:id/manual-payment  { plan_code, reference, months: 1 | 12 (default 1) }
 * @param pool billing pool (wa_billing_webhook member)
 */
export function registerManualPaymentRoute(app, pool, {
  limiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'manual-payment' }),
  getToken = () => process.env.ADMIN_API_TOKEN,
  monthPrices = {}
} = {}) {
  app.post('/api/admin/tenants/:id/manual-payment', limiter, requireBearer(getToken), express.json({ limit: '4kb' }), async (req, res) => {
    const tenantId = req.params.id.toLowerCase();
    const plan = req.body?.plan_code;
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
    if (!UUID_RE.test(tenantId)) return res.status(400).json({ error: 'Invalid tenant id' });
    if (typeof plan !== 'string' || !Object.hasOwn(PLAN_QUOTAS, plan)) return res.status(400).json({ error: 'plan_code must be starter, growth or pro' });
    if (!REFERENCE_RE.test(reference)) return res.status(400).json({ error: 'reference is required: receipt or transfer number, 3 to 80 characters' });
    const months = req.body?.months ?? 1;
    if (months !== 1 && months !== 12) return res.status(400).json({ error: 'months must be 1 or 12' });
    try {
      const row = (await pool.query(
        "SELECT * FROM apply_prepaid_payment('manual', $1, 'manual_payment', $2::uuid, NOW(), $3, $4::int, $5::int, $6::jsonb)",
        [`${tenantId}:${reference.toLowerCase()}`, tenantId, plan, PLAN_QUOTAS[plan], months, JSON.stringify(monthPrices)]
      )).rows[0];
      if (!row?.applied) {
        const status = row?.reason === 'tenant_not_found' ? 404 : 409;
        return res.status(status).json({ applied: false, reason: row?.reason ?? 'unknown' });
      }
      console.info(JSON.stringify({ audit: 'manual_payment', tenant_id: tenantId, plan, months, reference, ip: req.ip }));
      return res.json({ applied: true, subscription_status: row.subscription_status, plan_code: row.plan_code, paid_through: row.paid_through ?? null });
    } catch (err) {
      console.error('manual payment failed', { tenantId, error: err.message });
      return res.status(500).json({ error: 'Internal error' });
    }
  });
}
