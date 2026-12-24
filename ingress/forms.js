import express from 'express';
import { UUID_RE, createRateLimiter } from './lib/security.js';
import { answersCsv, cleanForm, flowJson, formMessage, formText } from './lib/forms.js';
import { MetaError, createGraph, metaHandler } from './lib/graph.js';
import { readAccount } from './campaigns.js';

const MAX_FORMS = 50;
const PAGE = 50;
const MAX_EXPORT = 10_000;
const COLUMNS = 'id, name, intro, button, thanks, language, fields, meta_flow_id, is_active, created_at';

/**
 * Forms inside WhatsApp and their answers (tab of public/automation.html), on every plan. Called by registerInboxRoutes
 * with its own helpers. sendAsStaff: how a colleague's message goes out, so a form follows the same rules.
 */
export function registerFormRoutes(router, { staff, managers, idParam, handle, inTenant, audit, sendAsStaff }, { sendWhatsAppMessage, ...meta }) {
  const json = express.json({ limit: '64kb' });
  const metaLimiter = createRateLimiter({ windowMs: 60_000, max: 10, name: 'forms-meta', keyFn: (req) => req.staff.tenant_id });
  const graph = createGraph(meta);
  const withMeta = metaHandler(handle);
  const readForm = async (client, tenantId, id) => (await client.query(`SELECT ${COLUMNS} FROM wa_forms WHERE tenant_id = $1::uuid AND id = $2::uuid`, [tenantId, id])).rows[0];

  router.get('/forms', ...managers, handle(async (req, res) => {
    res.json(await inTenant(req, async (client) => ({
      blocked: (await readAccount(client, req.staff.tenant_id)).blocked,
      forms: (await client.query(
        `SELECT f.id, f.name, f.intro, f.button, f.thanks, f.language, f.fields, f.is_active, f.created_at, n.*
         FROM wa_forms f CROSS JOIN LATERAL (SELECT count(*)::int AS answers, max(a.created_at) AS last_answer_at FROM wa_form_answers a WHERE a.form_id = f.id AND a.tenant_id = f.tenant_id) n
         WHERE f.tenant_id = $1::uuid ORDER BY f.created_at DESC, f.id`, [req.staff.tenant_id]
      )).rows
    })));
  }));

  /** Creates the form at Meta and publishes it. If Meta refuses it, its draft is removed again. */
  async function publish(tenantId, wabaId, form) {
    const name = `${form.name} ${Date.now().toString(36)}`; // Meta wants a different name each time
    const created = await graph(tenantId, `${encodeURIComponent(wabaId)}/flows`, { method: 'POST', body: { name, categories: ['OTHER'], flow_json: JSON.stringify(flowJson(form)) } });
    const id = String(created?.id ?? '');
    if (!/^\d+$/.test(id)) throw new MetaError(502, { message: 'Meta did not create the form' });
    try {
      const problem = created.validation_errors?.[0];
      if (problem) throw new MetaError(400, { message: problem.message ?? problem.error });
      await graph(tenantId, `${id}/publish`, { method: 'POST' });
    } catch (err) {
      await graph(tenantId, id, { method: 'DELETE' }).catch((e) => console.error('form draft not removed', { tenantId, error: e.message }));
      throw err;
    }
    return id;
  }
  router.post('/forms', ...managers, metaLimiter, json, withMeta(async (req, res) => {
    const tenantId = req.staff.tenant_id;
    const form = cleanForm(req.body);
    if (form.error) return res.status(400).json(form);
    const { account, n } = await inTenant(req, async (client) => ({
      account: await readAccount(client, tenantId), n: (await client.query('SELECT count(*)::int AS n FROM wa_forms WHERE tenant_id = $1::uuid', [tenantId])).rows[0].n
    }));
    if (account.blocked) return res.status(403).json({ error: 'forms_blocked', reason: account.blocked });
    if (n >= MAX_FORMS) return res.status(409).json({ error: 'limit' });
    const metaId = await publish(tenantId, account.wabaId, form);
    const { id } = await inTenant(req, async (client) => (await client.query(
      `INSERT INTO wa_forms (tenant_id, name, intro, button, thanks, language, fields, meta_flow_id) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8) RETURNING id`,
      [tenantId, form.name, form.intro, form.button, form.thanks, form.language, JSON.stringify(form.fields), metaId]
    )).rows[0]);
    audit('form_added', req, { id });
    return res.status(201).json({ id });
  }));

  // Switched off, it is not sent any more; people who already have it can still answer.
  router.post('/forms/:id/active', ...managers, idParam, json, handle(async (req, res) => {
    if (typeof req.body?.on !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    const { rowCount } = await inTenant(req, (client) => client.query('UPDATE wa_forms SET is_active = $3 WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id, req.body.on]));
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    audit('form_switched', req, { id: req.params.id, on: req.body.on });
    return res.json({ ok: true });
  }));
  router.delete('/forms/:id', ...managers, idParam, metaLimiter, handle(async (req, res) => {
    const { rows: [form] } = await inTenant(req, (client) => client.query('DELETE FROM wa_forms WHERE tenant_id = $1::uuid AND id = $2::uuid RETURNING meta_flow_id', [req.staff.tenant_id, req.params.id]));
    if (!form) return res.status(404).json({ error: 'not_found' });
    audit('form_removed', req, { id: req.params.id });
    // Meta keeps published forms; this stops the ones already in customers' chats from opening.
    await graph(req.staff.tenant_id, `${encodeURIComponent(form.meta_flow_id)}/deprecate`, { method: 'POST' })
      .catch((err) => console.error('form not retired at Meta', { tenantId: req.staff.tenant_id, error: err.message }));
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- answers
  const readRows = (client, tenantId, formId, before, limit) => client.query(
    `SELECT a.id, a.answers, a.created_at, c.profile_name, c.wa_id FROM wa_form_answers a JOIN wa_contacts c ON c.id = a.contact_id AND c.tenant_id = a.tenant_id
     WHERE a.tenant_id = $1::uuid AND a.form_id = $2::uuid AND ($3::bigint IS NULL OR a.id < $3::bigint) ORDER BY a.id DESC LIMIT $4`, [tenantId, formId, before, limit]
  ).then((r) => r.rows);
  router.get('/forms/:id/answers', ...managers, idParam, handle(async (req, res) => {
    const before = /^\d{1,18}$/.test(String(req.query.before ?? '')) ? req.query.before : null;
    const rows = await inTenant(req, (client) => readRows(client, req.staff.tenant_id, req.params.id, before, PAGE + 1));
    res.json({ answers: rows.slice(0, PAGE), next: rows.length > PAGE ? rows[PAGE - 1].id : null });
  }));
  router.get('/forms/:id/answers.csv', ...managers, idParam, handle(async (req, res) => {
    const found = await inTenant(req, async (client) => {
      const form = await readForm(client, req.staff.tenant_id, req.params.id);
      return form && { form, rows: await readRows(client, req.staff.tenant_id, form.id, null, MAX_EXPORT) };
    });
    if (!found) return res.status(404).json({ error: 'not_found' });
    audit('form_answers_exported', req, { id: found.form.id, rows: found.rows.length });
    const heads = found.form.language === 'en' ? ['Date (UTC)', 'Name', 'Phone'] : ['Date (UTC)', 'Nom', 'Téléphone'];
    return res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="answers.csv"', 'Cache-Control': 'no-store' })
      .send(answersCsv(found.form.fields, found.rows, heads));
  }));

  // ---------------------------------------------------------------- sent by a colleague from a conversation
  router.post('/conversations/:id/form', ...staff, idParam, json, handle(async (req, res) => {
    const { form_id: formId, client_ref: clientRef, seen_assignee: seenAssignee } = req.body ?? {};
    if (!UUID_RE.test(String(formId)) || !UUID_RE.test(String(clientRef))) return res.status(400).json({ error: 'bad_request' });
    const form = await inTenant(req, (client) => readForm(client, req.staff.tenant_id, formId));
    if (!form?.is_active) return res.status(404).json({ error: 'not_found' });
    return sendAsStaff(req, res, {
      clientRef, seenAssignee, content: formText(form), type: 'form', send: (tenantId, from, to) => sendWhatsAppMessage(tenantId, from, to, formMessage(form))
    });
  }));
}
