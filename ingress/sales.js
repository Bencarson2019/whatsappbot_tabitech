import express from 'express';
import { UUID_RE, createRateLimiter } from './lib/security.js';
import { encryptToken } from './lib/wa-tokens.js';
import {
  CATALOGUE_TEXT, MAX_REQUEST, MIN_REQUEST, SECRET_PURPOSE, catalogueMessage, markPaid, money, paymentText, salesSettings
} from './lib/orders.js';

const PAGE = 50;
const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};

/**
 * Catalogue, orders and payments: the Sales tab of public/automation.html, and what colleagues send from a
 * conversation. Called by registerInboxRoutes with its own helpers. Only the owner sets where money goes.
 */
export function registerSalesRoutes(router, { staff, managers, owner, idParam, handle, inTenant, audit, sendAsStaff }, { pool, payments, keyRing, sendWhatsAppMessage }) {
  const json = express.json({ limit: '32kb' });
  const linkLimiter = createRateLimiter({ windowMs: 60_000, max: 20, name: 'sales-link', keyFn: (req) => req.staff.tenant_id });
  const readOrder = async (req) => (await inTenant(req, (client) => client.query(
    'SELECT id, number, status, amount, currency, items, note, source FROM wa_orders WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id]
  ))).rows[0];

  router.get('/sales', ...managers, handle(async (req, res) => {
    const before = /^\d{1,18}$/.test(String(req.query.before ?? '')) ? req.query.before : null;
    const { settings, rows } = await inTenant(req, async (client) => ({
      settings: await salesSettings(client, req.staff.tenant_id),
      rows: (await client.query(
        `SELECT o.id, o.number::text, o.source, o.items, o.note, o.amount::float, o.currency, o.status, o.payment_url IS NOT NULL AS has_link,
                o.created_at, o.paid_at, o.contact_id, c.profile_name, c.wa_id
         FROM wa_orders o JOIN wa_contacts c ON c.id = o.contact_id AND c.tenant_id = o.tenant_id
         WHERE o.tenant_id = $1::uuid AND ($2::bigint IS NULL OR o.number < $2::bigint) ORDER BY o.number DESC LIMIT ${PAGE + 1}`,
        [req.staff.tenant_id, before]
      )).rows
    }));
    // The secret key is never sent back, only whether there is one.
    res.json({
      settings: {
        catalogue_on: settings.catalogue_on, provider: settings.provider, instructions: settings.instructions, app_id: settings.app_id,
        has_key: Boolean(settings.ciphertext)
      },
      online_payments: payments.available, can_edit: req.staff.role === 'owner',
      orders: rows.slice(0, PAGE), next: rows.length > PAGE ? rows[PAGE - 1].number : null
    });
  }));

  // Which ads bring customers, and how many of those then paid.
  router.get('/sales/ads', ...managers, handle(async (req, res) => {
    const { rows } = await inTenant(req, (client) => client.query(
      `SELECT a.ad_id, max(a.headline) AS headline, max(a.ad_url) AS url, count(*)::int AS customers, max(a.created_at) AS last_at,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM wa_orders o WHERE o.tenant_id = a.tenant_id AND o.contact_id = a.contact_id
                AND o.status = 'paid' AND o.paid_at >= a.created_at))::int AS paid
       FROM wa_ad_referrals a WHERE a.tenant_id = $1::uuid GROUP BY a.ad_id ORDER BY max(a.created_at) DESC LIMIT 100`, [req.staff.tenant_id]
    ));
    res.json({ ads: rows });
  }));

  router.put('/sales/settings', ...owner, json, handle(async (req, res) => {
    const tenantId = req.staff.tenant_id;
    const { catalogue_on: catalogueOn, provider, app_key: rawKey } = req.body ?? {};
    if (typeof catalogueOn !== 'boolean' || !['none', 'manual', 'tranzak'].includes(provider)) return res.status(400).json({ error: 'bad_request' });
    const instructions = clean(req.body.instructions, 500);
    const appId = clean(req.body.app_id, 100);
    const appKey = clean(rawKey, 300);
    if (provider === 'manual' && !instructions) return res.status(400).json({ error: 'need_instructions' });
    if (provider === 'tranzak' && !payments.available) return res.status(409).json({ error: 'online_off' });
    const saved = await inTenant(req, async (client) => {
      const current = await salesSettings(client, tenantId);
      // A new app id without its key would pair it with another app's.
      if (provider === 'tranzak' && !appKey && !(current.ciphertext && current.app_id === appId)) return false;
      const secret = appKey && keyRing ? encryptToken(keyRing, tenantId, appKey, SECRET_PURPOSE) : null;
      const keep = secret ?? (current.app_id === appId ? { keyId: current.key_id, iv: current.iv, ciphertext: current.ciphertext, authTag: current.auth_tag } : {});
      await client.query(
        `INSERT INTO wa_sales_settings (tenant_id, catalogue_on, provider, instructions, app_id, key_id, iv, ciphertext, auth_tag)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (tenant_id) DO UPDATE SET catalogue_on = $2, provider = $3, instructions = $4, app_id = $5, key_id = $6, iv = $7, ciphertext = $8, auth_tag = $9, updated_at = NOW()`,
        [tenantId, catalogueOn, provider, instructions, appId, keep.keyId ?? null, keep.iv ?? null, keep.ciphertext ?? null, keep.authTag ?? null]
      );
      return true;
    });
    if (!saved) return res.status(400).json({ error: 'need_keys' });
    audit('sales_settings_changed', req, { provider, catalogue_on: catalogueOn, new_key: Boolean(appKey) });
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- orders
  router.post('/orders/:id/paid', ...managers, idParam, handle(async (req, res) => {
    if (!(await markPaid({ pool, sendWhatsAppMessage }, req.staff.tenant_id, req.params.id))) return res.status(404).json({ error: 'not_found' });
    audit('order_marked_paid', req, { id: req.params.id });
    return res.json({ ok: true });
  }));
  router.post('/orders/:id/cancel', ...managers, idParam, handle(async (req, res) => {
    const { rowCount } = await inTenant(req, (client) => client.query(
      `UPDATE wa_orders SET status = 'cancelled' WHERE tenant_id = $1::uuid AND id = $2::uuid AND status IN ('new', 'awaiting_payment')`, [req.staff.tenant_id, req.params.id]
    ));
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    audit('order_cancelled', req, { id: req.params.id });
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- sent by a colleague from a conversation
  const refs = (req) => (UUID_RE.test(String(req.body?.client_ref)) ? { clientRef: req.body.client_ref, seenAssignee: req.body.seen_assignee } : null);

  router.post('/conversations/:id/catalogue', ...staff, idParam, json, handle(async (req, res) => {
    const ref = refs(req);
    if (!ref) return res.status(400).json({ error: 'bad_request' });
    if (!(await inTenant(req, (client) => salesSettings(client, req.staff.tenant_id))).catalogue_on) return res.status(404).json({ error: 'not_found' });
    return sendAsStaff(req, res, {
      ...ref, content: `[catalogue]\n${CATALOGUE_TEXT}`, type: 'interactive',
      send: (tenantId, from, to) => sendWhatsAppMessage(tenantId, from, to, catalogueMessage(CATALOGUE_TEXT))
    });
  }));

  router.post('/conversations/:id/payment', ...staff, linkLimiter, idParam, json, handle(async (req, res) => {
    const ref = refs(req);
    const amount = Number(req.body?.amount);
    const note = clean(req.body?.description, 200);
    if (!ref || !note || !Number.isInteger(amount) || amount < MIN_REQUEST || amount > MAX_REQUEST) return res.status(400).json({ error: 'bad_request' });
    const tenantId = req.staff.tenant_id;
    const settings = await inTenant(req, (client) => salesSettings(client, tenantId));
    if (settings.provider === 'none') return res.status(409).json({ error: 'no_payments' });
    return sendAsStaff(req, res, {
      ...ref, content: `[payment] ${note} : ${money(amount, 'XAF')}`,
      // Made only now, once the message is allowed to go. If the link fails, nothing reaches the customer.
      send: async (_tenant, from, to) => {
        let order;
        let url = null;
        try {
          order = (await inTenant(req, (client) => client.query(
            `INSERT INTO wa_orders (tenant_id, contact_id, source, note, amount, currency) VALUES ($1::uuid, $2::uuid, 'staff', $3, $4, 'XAF')
             RETURNING id, number, amount::float, currency, note`, [tenantId, req.params.id, note, amount]
          ))).rows[0];
          if (settings.provider === 'tranzak') {
            url = await payments.linkFor(tenantId, order.id);
            if (!url) throw new Error('online payment is not set up on this server');
          }
        } catch (err) {
          if (order) await inTenant(req, (client) => client.query(`UPDATE wa_orders SET status = 'cancelled' WHERE tenant_id = $1::uuid AND id = $2::uuid`, [tenantId, order.id]));
          throw Object.assign(err, { notSent: true });
        }
        return sendWhatsAppMessage(tenantId, from, to, {
          type: 'text', text: { preview_url: false, body: paymentText(order, { url, instructions: settings.provider === 'manual' ? settings.instructions : null }) }
        });
      }
    });
  }));

  // Sends the answer to an order again, or for the first time when it could not go out.
  router.post('/orders/:id/send', ...managers, linkLimiter, idParam, json, handle(async (req, res) => {
    const ref = refs(req);
    const order = ref && await readOrder(req);
    if (!ref) return res.status(400).json({ error: 'bad_request' });
    if (!order || !['new', 'awaiting_payment'].includes(order.status)) return res.status(404).json({ error: 'not_found' });
    const tenantId = req.staff.tenant_id;
    const { settings, contactId } = await inTenant(req, async (client) => ({
      settings: await salesSettings(client, tenantId),
      contactId: (await client.query('SELECT contact_id FROM wa_orders WHERE tenant_id = $1::uuid AND id = $2::uuid', [tenantId, order.id])).rows[0].contact_id
    }));
    req.params.id = contactId; // from here on it is an ordinary message in that conversation
    return sendAsStaff(req, res, {
      ...ref, content: `[payment] n° ${order.number} : ${money(order.amount, order.currency)}`,
      send: async (_tenant, from, to) => {
        const url = await payments.linkFor(tenantId, order.id).catch((err) => { throw Object.assign(err, { notSent: true }); });
        const body = paymentText({ ...order, amount: Number(order.amount) },
          { url, instructions: settings.provider === 'manual' ? settings.instructions : null, fromCatalogue: order.source === 'catalogue' });
        return sendWhatsAppMessage(tenantId, from, to, { type: 'text', text: { preview_url: false, body } });
      }
    });
  }));
}
