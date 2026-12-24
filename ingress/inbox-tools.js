import express from 'express';
import { readNumbers } from './lib/numbers.js';
import { salesSettings } from './lib/orders.js';

const COLORS = ['grey', 'green', 'blue', 'amber', 'red', 'violet'];
const MAX_LABELS = 50;
const MAX_QUICK_REPLIES = 200;
const MAX_NOTE = 2000;

const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};

/**
 * Labels, notes and quick replies of the staff inbox. Called by registerInboxRoutes with its own helpers, so sign-in,
 * roles and the tenant context are the same as for every other inbox route.
 */
export function registerInboxTools(router, { staff, managers, idParam, handle, inTenant, audit }) {
  const json = express.json({ limit: '32kb' });

  // Everything the page needs besides conversations: colleagues to assign to, labels, quick replies, and the client's
  // numbers, switched-off ones included because older conversations still show them.
  router.get('/setup', ...staff, handle(async (req, res) => {
    const tenantId = [req.staff.tenant_id];
    res.json(await inTenant(req, async (client) => {
      const sales = await salesSettings(client, req.staff.tenant_id);
      return {
      numbers: await readNumbers(client, { all: true }),
      team: (await client.query('SELECT id, display_name FROM portal_users WHERE tenant_id = $1::uuid AND is_active ORDER BY display_name', tenantId)).rows,
      labels: (await client.query('SELECT id, name, color FROM wa_labels WHERE tenant_id = $1::uuid ORDER BY lower(name)', tenantId)).rows,
      quick_replies: (await client.query('SELECT id, shortcut, body FROM wa_quick_replies WHERE tenant_id = $1::uuid ORDER BY shortcut', tenantId)).rows,
      forms: (await client.query('SELECT id, name FROM wa_forms WHERE tenant_id = $1::uuid AND is_active ORDER BY lower(name)', tenantId)).rows,
      catalogue: sales.catalogue_on, payments: sales.provider !== 'none'
      };
    }));
  }));

  /** Adds a row unless the client is at its limit or the name is taken. `table` is a constant from this file. */
  const add = (table, max, columns, read) => handle(async (req, res) => {
    const values = read(req.body ?? {});
    if (values.some((v) => v === null)) return res.status(400).json({ error: 'bad_request' });
    const result = await inTenant(req, async (client) => {
      const { rows: [{ n }] } = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1::uuid`, [req.staff.tenant_id]);
      if (n >= max) return { error: 'limit' };
      const { rows } = await client.query(
        `INSERT INTO ${table} (tenant_id, ${columns}) VALUES ($1::uuid, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [req.staff.tenant_id, ...values]
      );
      return rows[0] ?? { error: 'name_taken' };
    });
    if (result.error) return res.status(409).json(result);
    audit(`${table}_added`, req, { id: result.id });
    return res.status(201).json(result);
  });
  const remove = (table) => handle(async (req, res) => {
    const { rowCount } = await inTenant(req, (client) => client.query(
      `DELETE FROM ${table} WHERE tenant_id = $1::uuid AND id = $2::uuid`, [req.staff.tenant_id, req.params.id]
    ));
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    audit(`${table}_removed`, req, { id: req.params.id });
    return res.json({ ok: true });
  });

  router.post('/labels', ...managers, json, add('wa_labels', MAX_LABELS, 'name, color',
    (b) => [clean(b.name, 40), COLORS.includes(b.color) ? b.color : null]));
  router.delete('/labels/:id', ...managers, idParam, remove('wa_labels'));
  router.post('/quick-replies', ...managers, json, add('wa_quick_replies', MAX_QUICK_REPLIES, 'shortcut, body', (b) => {
    const shortcut = clean(String(b.shortcut ?? '').trim().replace(/^\//, '').toLowerCase(), 30);
    return [shortcut && !/[\s/]/.test(shortcut) ? shortcut : null, clean(b.body, 4096)];
  }));
  router.delete('/quick-replies/:id', ...managers, idParam, remove('wa_quick_replies'));

  // ---------------------------------------------------------------- on one conversation
  router.post('/conversations/:id/labels', ...staff, idParam, json, handle(async (req, res) => {
    const { label_id: labelId, on } = req.body ?? {};
    if (typeof labelId !== 'string' || !/^[0-9a-f-]{36}$/i.test(labelId) || typeof on !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    const args = [req.staff.tenant_id, req.params.id, labelId];
    const found = await inTenant(req, async (client) => {
      const { rows } = await client.query(
        `SELECT 1 FROM wa_contacts c JOIN wa_labels l ON l.tenant_id = c.tenant_id
         WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid AND l.id = $3::uuid`, args
      );
      if (!rows[0]) return false;
      await client.query(on
        ? 'INSERT INTO wa_contact_labels (tenant_id, contact_id, label_id) VALUES ($1::uuid, $2::uuid, $3::uuid) ON CONFLICT DO NOTHING'
        : 'DELETE FROM wa_contact_labels WHERE tenant_id = $1::uuid AND contact_id = $2::uuid AND label_id = $3::uuid', args);
      return true;
    });
    return found ? res.json({ ok: true }) : res.status(404).json({ error: 'not_found' });
  }));

  router.post('/conversations/:id/notes', ...staff, idParam, json, handle(async (req, res) => {
    const body = clean(req.body?.body, MAX_NOTE);
    if (!body) return res.status(400).json({ error: 'bad_request' });
    const { rowCount } = await inTenant(req, (client) => client.query(
      `INSERT INTO wa_contact_notes (tenant_id, contact_id, author_user_id, body)
       SELECT c.tenant_id, c.id, $3::uuid, $4 FROM wa_contacts c WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`,
      [req.staff.tenant_id, req.params.id, req.staff.user_id, body]
    ));
    return rowCount ? res.status(201).json({ ok: true }) : res.status(404).json({ error: 'not_found' });
  }));

  // People delete their own notes; managers and owners delete any.
  router.delete('/notes/:id', ...staff, idParam, handle(async (req, res) => {
    const { rowCount } = await inTenant(req, (client) => client.query(
      'DELETE FROM wa_contact_notes WHERE tenant_id = $1::uuid AND id = $2::uuid AND ($3 OR author_user_id = $4::uuid)',
      [req.staff.tenant_id, req.params.id, req.staff.role !== 'agent', req.staff.user_id]
    ));
    return rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'not_found' });
  }));
}
