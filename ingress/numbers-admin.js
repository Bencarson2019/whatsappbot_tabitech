import express from 'express';
import { UUID_RE, createRateLimiter, requireBearer } from './lib/security.js';
import { MAX_NUMBER_NAME, isNumberLimit } from './lib/numbers.js';
import { assertMetaUrl } from './lib/wa-tokens.js';

const ID_RE = /^[0-9]{1,32}$/;

/**
 * Admin API: the WhatsApp numbers of a client that Tabitech connects by hand.
 *   GET   /api/admin/tenants/:tenantId/phone-numbers                   { max, numbers }
 *   POST  /api/admin/tenants/:tenantId/phone-numbers                   { phone_number_id, display_phone_number, label? }
 *   PATCH /api/admin/tenants/:tenantId/phone-numbers/:phoneNumberId    { label?, is_active? }
 * How many a client may have depends on its plan; the database refuses the rest (db/24).
 * Guarded by ADMIN_API_TOKEN, like onboarding. adminPool is the wa_admin role, never the runtime role.
 * getToken (ingress/pipeline.js) gives the client's WhatsApp token: a number it cannot open could never answer.
 */
export function registerNumberAdminRoutes(app, adminPool, {
  getToken, graphVersion = 'v26.0', fetchImpl = fetch, timeoutMs = 15_000, limiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'numbers-admin' })
}) {
  const path = '/api/admin/tenants/:tenantId/phone-numbers';
  const guard = [limiter, requireBearer(() => process.env.ADMIN_API_TOKEN), (req, res, next) =>
    (UUID_RE.test(req.params.tenantId) ? next() : res.status(400).json({ error: 'Invalid tenantId' }))];
  const json = express.json({ limit: '4kb' });
  const COLUMNS = 'phone_number_id, display_phone_number, label, is_main, is_active, created_at';

  const planLimit = async (tenantId) => (await adminPool.query('SELECT plan_code, wa_number_limit(plan_code) AS max FROM tenants WHERE id = $1::uuid', [tenantId])).rows[0];
  const audit = (event, req, extra) => console.info(JSON.stringify({ audit: event, tenant_id: req.params.tenantId, ip: req.ip, ...extra }));
  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (isNumberLimit(err)) return res.status(409).json({ error: `Plan limit reached: ${err.message}` });
      console.error('phone number admin request failed', err.message);
      return res.status(500).json({ error: 'Internal error' });
    }
    return null;
  };
  /** The trimmed name, null for none, or undefined when it is not usable. */
  const readLabel = (v) => {
    const label = v == null ? '' : v;
    return typeof label === 'string' && label.trim().length <= MAX_NUMBER_NAME ? label.trim() || null : undefined;
  };

  /** Why Meta would not let this client use the number, or null when it would. */
  async function refusal(tenantId, id) {
    try {
      const res = await fetchImpl(assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${id}?fields=id`), {
        headers: { Authorization: `Bearer ${await getToken(tenantId)}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs)
      });
      await res.body?.cancel().catch(() => {});
      return res.ok ? null : `graph_status_${res.status}`;
    } catch (err) {
      return err.name === 'TokenError' ? 'no_usable_token' : 'graph_unreachable';
    }
  }

  app.get(path, ...guard, handle(async (req, res) => {
    const plan = await planLimit(req.params.tenantId);
    if (!plan) return res.status(404).json({ error: 'Tenant not found' });
    const { rows } = await adminPool.query(`SELECT ${COLUMNS} FROM wa_phone_numbers WHERE tenant_id = $1::uuid ORDER BY is_active DESC, is_main DESC, created_at`, [req.params.tenantId]);
    return res.json({ ...plan, numbers: rows });
  }));

  app.post(path, ...guard, json, handle(async (req, res) => {
    const { tenantId } = req.params;
    const id = String(req.body?.phone_number_id ?? '').trim();
    const display = String(req.body?.display_phone_number ?? '').trim();
    const label = readLabel(req.body?.label);
    if (!ID_RE.test(id) || !display || display.length > 32 || label === undefined) return res.status(400).json({ error: 'Invalid input' });
    if (id === display.replace(/\D/g, '')) return res.status(400).json({ error: 'phone_number_id must be the ID Meta shows under API Setup, not the phone number' });
    if (!(await planLimit(tenantId))) return res.status(404).json({ error: 'Tenant not found' });
    const reason = await refusal(tenantId, id);
    if (reason) return res.status(422).json({ error: "The client's WhatsApp token cannot open this number. It must be in the same WhatsApp Business Account", reason });
    const { rows: [number] } = await adminPool.query(
      `INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number, label) VALUES ($1::uuid, $2, $3, $4)
       ON CONFLICT (phone_number_id) DO NOTHING RETURNING ${COLUMNS}`, [tenantId, id, display, label]
    );
    if (!number) return res.status(409).json({ error: 'This number is already registered, for this client or another one' });
    audit('phone_number_added', req, { phone_number_id: id });
    return res.status(201).json({ number });
  }));

  app.patch(`${path}/:phoneNumberId`, ...guard, json, handle(async (req, res) => {
    const { tenantId, phoneNumberId } = req.params;
    const { is_active: isActive = null } = req.body ?? {};
    const renames = req.body?.label !== undefined;
    const label = readLabel(req.body?.label);
    if (label === undefined || (isActive !== null && typeof isActive !== 'boolean') || (!renames && isActive === null)) return res.status(400).json({ error: 'Invalid input' });
    const { rows: [number] } = await adminPool.query(
      `UPDATE wa_phone_numbers SET label = CASE WHEN $3 THEN $4 ELSE label END, is_active = COALESCE($5, is_active)
       WHERE tenant_id = $1::uuid AND phone_number_id = $2 RETURNING ${COLUMNS}`, [tenantId, phoneNumberId, renames, label, isActive]
    );
    if (!number) return res.status(404).json({ error: 'Number not found for this client' });
    audit('phone_number_changed', req, { phone_number_id: phoneNumberId, is_active: number.is_active });
    return res.json({ number });
  }));
}
