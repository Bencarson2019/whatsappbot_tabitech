import crypto from 'node:crypto';
import express from 'express';
import { UUID_RE, createRateLimiter } from './lib/security.js';
import { cleanFileName } from './lib/inbox-files.js';
import { MAX_DOCUMENT_BYTES, MAX_DOCUMENT_CHARS, cleanText, documentKind, extractText, saveDocument } from './lib/documents.js';
import { cleanFlow, matchFlow } from './lib/flows.js';
import { BUSINESS_TYPES, flowSet, insertFlow } from './lib/flow-sets.js';
import { cleanVariables, describeTemplate } from './lib/templates.js';
import { readAccount } from './campaigns.js';
import { findNumber, readNumbers } from './lib/numbers.js';
import { salesSettings } from './lib/orders.js';

const MAX_DOCUMENTS = 50;
const MAX_FLOWS = 50;
const MAX_FOLLOWUPS = 20;
const WINDOW_MINUTES = 23 * 60; // text without a template only reaches a customer who wrote in the last 24 hours

const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};

/** Hosts events may be sent to. An open choice would let a client make this server call any address, its own network included. */
export function allowedEventUrl(value, hosts) {
  try {
    const url = new URL(String(value));
    const known = hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
    return url.protocol === 'https:' && known && !url.port && !url.username && !url.password && url.href.length <= 500 ? url.href : null;
  } catch { return null; }
}

/**
 * Documents, chat flows, follow-ups and settings (public/automation.html), for owners and managers. Called by
 * registerInboxRoutes with its own helpers, so sign-in, roles and the tenant context are the same as in the inbox.
 */
export function registerAutomationRoutes(router, { staff, managers, idParam, handle, inTenant, audit }, { plans, hours, eventHosts }) {
  const json = express.json({ limit: '256kb' });
  const uploadLimiter = createRateLimiter({ windowMs: 60_000, max: 10, name: 'automation-upload', keyFn: (req) => req.staff.tenant_id });

  router.get('/automation', ...managers, handle(async (req, res) => {
    const id = [req.staff.tenant_id];
    res.json(await inTenant(req, async (client) => {
      const settings = (await client.query('SELECT share_chats, events_url, events_secret, events_error FROM wa_automation_settings WHERE tenant_id = $1::uuid', id)).rows[0];
      return {
        documents: (await client.query('SELECT id, name, chars, created_at FROM wa_documents WHERE tenant_id = $1::uuid ORDER BY lower(name)', id)).rows,
        flows: (await client.query('SELECT id, name, keywords, match_anywhere, on_first_message, steps, is_active, phone_number_id FROM wa_flows WHERE tenant_id = $1::uuid ORDER BY created_at, id', id)).rows,
        followups: (await client.query(
          `SELECT f.id, f.name, f.starts_on, f.label_id, f.steps, f.is_active, n.*
           FROM wa_followups f CROSS JOIN LATERAL (
             SELECT count(*) FILTER (WHERE r.status IN ('waiting', 'sending'))::int AS waiting, COALESCE(sum(r.sent), 0)::int AS sent,
                    count(*) FILTER (WHERE r.stop_reason = 'answered')::int AS answered, count(*) FILTER (WHERE r.stop_reason IN ('failed', 'unknown'))::int AS failed
             FROM wa_followup_runs r WHERE r.followup_id = f.id AND r.tenant_id = f.tenant_id) n
           WHERE f.tenant_id = $1::uuid ORDER BY f.created_at, f.id`, id)).rows,
        team: (await client.query('SELECT id, display_name, is_available FROM portal_users WHERE tenant_id = $1::uuid AND is_active ORDER BY display_name', id)).rows,
        settings: settings ?? { share_chats: false, events_url: null, events_secret: null, events_error: null },
        blocked: (await readAccount(client, req.staff.tenant_id, plans)).blocked, hours, business_types: BUSINESS_TYPES
      };
    }));
  }));

  /** Deletes or switches a row. `table` is a constant from this file. */
  const remove = (table) => handle(async (req, res) => {
    const { rowCount } = await inTenant(req, (client) => client.query(`DELETE FROM ${table} WHERE tenant_id = $1::uuid AND id = $2::uuid`, [req.staff.tenant_id, req.params.id]));
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    audit(`${table}_removed`, req, { id: req.params.id });
    return res.json({ ok: true });
  });
  const turn = (table) => handle(async (req, res) => {
    if (typeof req.body?.on !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    const { rowCount } = await inTenant(req, (client) => client.query(
      `UPDATE ${table} SET is_active = $3 WHERE tenant_id = $1::uuid AND id = $2::uuid`, [req.staff.tenant_id, req.params.id, req.body.on]
    ));
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    audit(`${table}_switched`, req, { id: req.params.id, on: req.body.on });
    return res.json({ ok: true });
  });
  const count = async (client, table, req) => (await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1::uuid`, [req.staff.tenant_id])).rows[0].n;

  // ---------------------------------------------------------------- documents
  async function store(req, res, name, raw) {
    const text = cleanText(raw);
    if (!text) return res.status(400).json({ error: 'document_empty' });
    if (text.length > MAX_DOCUMENT_CHARS) return res.status(400).json({ error: 'document_long' });
    const result = await inTenant(req, async (client) => (await count(client, 'wa_documents', req) >= MAX_DOCUMENTS ? { error: 'limit' }
      : { id: await saveDocument(client, req.staff.tenant_id, name, text) }));
    if (result.error || !result.id) return res.status(409).json({ error: result.error ?? 'name_taken' });
    audit('document_added', req, { id: result.id, chars: text.length });
    return res.status(201).json({ id: result.id, chars: text.length });
  }
  router.post('/documents', ...managers, json, handle(async (req, res) => {
    const name = clean(req.body?.name, 120);
    if (!name || typeof req.body?.text !== 'string') return res.status(400).json({ error: 'bad_request' });
    return store(req, res, name, req.body.text);
  }));
  // The body is the file itself; its name comes in the address, percent-encoded. Only the text is kept.
  router.post('/documents/file', ...managers, uploadLimiter, express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES }), handle(async (req, res) => {
    const name = cleanFileName(req.query.name);
    if (!name || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'bad_request' });
    const kind = documentKind(req.body, name);
    if (!kind) return res.status(400).json({ error: 'document_type' });
    let text;
    try {
      text = await extractText(req.body, kind);
    } catch (err) {
      console.error('document not read', { tenantId: req.staff.tenant_id, kind, error: err.message });
      return res.status(400).json({ error: 'document_unreadable' });
    }
    return store(req, res, name, text);
  }));
  router.get('/documents/:id', ...managers, idParam, handle(async (req, res) => {
    const { rows } = await inTenant(req, (client) => client.query(
      'SELECT content FROM wa_document_chunks WHERE tenant_id = $1::uuid AND document_id = $2::uuid ORDER BY position', [req.staff.tenant_id, req.params.id]
    ));
    return rows.length ? res.json({ text: rows.map((r) => r.content).join('\n') }) : res.status(404).json({ error: 'not_found' });
  }));
  router.delete('/documents/:id', ...managers, idParam, remove('wa_documents'));

  // ---------------------------------------------------------------- chat flows
  /** The number a flow is for: null = every number. False when it is not one of the client's numbers in use. */
  async function flowNumber(req, client) {
    const id = req.body.phone_number_id || null;
    return id === null || findNumber(await readNumbers(client), id) ? id : false;
  }
  router.post('/flows', ...managers, json, handle(async (req, res) => {
    const flow = cleanFlow(req.body);
    if (flow.error) return res.status(400).json(flow);
    const row = await inTenant(req, async (client) => {
      const number = await flowNumber(req, client);
      if (number === false) return { error: 'flow_number', status: 400 };
      if (await count(client, 'wa_flows', req) >= MAX_FLOWS) return { error: 'limit', status: 409 };
      return (await insertFlow(client, req.staff.tenant_id, flow, req.body.is_active !== false, number)).rows[0];
    });
    if (row.error) return res.status(row.status).json({ error: row.error });
    audit('flow_added', req, { id: row.id });
    return res.status(201).json(row);
  }));
  // The phone preview of the builder: runs an unsaved flow with the bot's own code. Sends and stores nothing.
  router.post('/flows/try', ...managers, json, handle(async (req, res) => {
    const flow = cleanFlow(req.body?.flow);
    if (flow.error) return res.status(400).json(flow);
    const { text, option, step, fields, labels } = req.body;
    const id = '00000000-0000-0000-0000-000000000000';
    const plain = Object.fromEntries(Object.entries(fields ?? {}).filter(([, v]) => typeof v === 'string').slice(0, 50));
    const { rows: forms } = await inTenant(req, (client) => client.query('SELECT id, name, intro, button, thanks FROM wa_forms WHERE tenant_id = $1::uuid AND is_active', [req.staff.tenant_id]));
    const { catalogue_on: catalogue } = await inTenant(req, (client) => salesSettings(client, req.staff.tenant_id));
    const filled = req.body.filled === true ? flow.steps.find((s) => s.id === step && s.type === 'form') : null;
    const thanks = filled && forms.find((f) => f.id === filled.form_id)?.thanks;
    const found = matchFlow([{ id, ...flow }], {
      forms, catalogue, after: filled ? { flow_id: id, step } : null,
      text: String(text ?? '').slice(0, 4096), replyId: Number.isInteger(option) ? `flow:${id}:${step}:${option}` : undefined,
      last: typeof step === 'string' ? { flow_id: id, flow_step: step } : undefined, isFirst: req.body.first === true,
      contact: { name: req.staff.display_name, fields: plain, labels: Array.isArray(labels) ? labels.slice(0, 50) : [] }
    });
    const messages = (found?.steps ?? []).map((s) => ({ step: s.id, text: s.text, options: (s.options ?? []).map((o) => o.title), form: s.form?.button, catalogue: s.type === 'catalogue' }));
    return res.json({ messages: [...(thanks ? [{ text: thanks, options: [] }] : []), ...messages],
      labels: found?.labels ?? [], save: found?.save ?? null, staff: found?.staff ?? false, ai: !found?.staff && !messages.length });
  }));
  // Added switched off, so nothing changes for customers until the manager has read them.
  router.post('/flows/set', ...managers, json, handle(async (req, res) => {
    const set = flowSet(req.body?.business_type);
    if (!set) return res.status(400).json({ error: 'bad_request' });
    const added = await inTenant(req, async (client) => {
      if (await count(client, 'wa_flows', req) + set.length > MAX_FLOWS) return false;
      for (const flow of set) await insertFlow(client, req.staff.tenant_id, flow, false);
      return true;
    });
    if (!added) return res.status(409).json({ error: 'limit' });
    audit('flow_set_added', req, { business_type: req.body.business_type });
    return res.status(201).json({ ok: true });
  }));
  router.put('/flows/:id', ...managers, idParam, json, handle(async (req, res) => {
    const f = cleanFlow(req.body);
    if (f.error) return res.status(400).json(f);
    const changed = await inTenant(req, async (client) => {
      const number = await flowNumber(req, client);
      return number === false ? null : client.query(
        `UPDATE wa_flows SET name = $3, keywords = $4::text[], match_anywhere = $5, on_first_message = $6, steps = $7::jsonb, phone_number_id = $8, updated_at = NOW()
         WHERE tenant_id = $1::uuid AND id = $2::uuid`,
        [req.staff.tenant_id, req.params.id, f.name, f.keywords, f.match_anywhere, f.on_first_message, JSON.stringify(f.steps), number]
      );
    });
    if (!changed) return res.status(400).json({ error: 'flow_number' });
    if (!changed.rowCount) return res.status(404).json({ error: 'not_found' });
    audit('flow_changed', req, { id: req.params.id });
    return res.json({ ok: true });
  }));
  router.post('/flows/:id/active', ...managers, idParam, json, turn('wa_flows'));
  router.delete('/flows/:id', ...managers, idParam, remove('wa_flows'));

  // ---------------------------------------------------------------- follow-ups
  /** Checks the messages of a follow-up. Templates are copied in, like in a campaign. */
  async function readSteps(req, client) {
    const input = req.body?.steps;
    if (!Array.isArray(input) || !input.length || input.length > 5) return { error: 'bad_request' };
    const steps = [];
    let total = 0;
    for (const s of input) {
      const after = s?.after_minutes;
      if (!Number.isInteger(after) || after < 10 || after > 90 * 24 * 60) return { error: 'followup_delay' };
      total += after;
      if (!s.template_id) {
        const text = clean(s.text, 2000);
        if (!text) return { error: 'bad_request' };
        if (total > WINDOW_MINUTES) return { error: 'followup_needs_template' };
        steps.push({ after_minutes: after, text });
        continue;
      }
      const t = UUID_RE.test(String(s.template_id))
        ? (await client.query('SELECT * FROM wa_templates WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, s.template_id])).rows[0] : null;
      const about = t && describeTemplate(t.components);
      if (!about?.supported || t.status !== 'APPROVED' || (about.image && !t.image_id)) return { error: 'template_not_ready' };
      const variables = cleanVariables(about.params, s.variables);
      if (!variables) return { error: 'missing_values' };
      steps.push({ after_minutes: after, template: { name: t.name, language: t.language, components: t.components, variables } });
    }
    return { steps };
  }
  router.post('/followups', ...managers, json, handle(async (req, res) => {
    const name = clean(req.body?.name, 80);
    const onLabel = req.body?.starts_on === 'label';
    const labelId = req.body?.label_id;
    if (!name || !['silence', 'label'].includes(req.body?.starts_on) || (onLabel && !UUID_RE.test(String(labelId)))) return res.status(400).json({ error: 'bad_request' });
    const result = await inTenant(req, async (client) => {
      const { blocked } = await readAccount(client, req.staff.tenant_id, plans);
      if (blocked === 'plan' || blocked === 'unpaid') return { error: 'campaigns_blocked', reason: blocked, status: 403 };
      if (onLabel && !(await client.query('SELECT 1 FROM wa_labels WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, labelId])).rows[0]) return { error: 'not_found', status: 404 };
      const read = await readSteps(req, client);
      if (read.error) return { ...read, status: 400 };
      if (await count(client, 'wa_followups', req) >= MAX_FOLLOWUPS) return { error: 'limit', status: 409 };
      return (await client.query(
        `INSERT INTO wa_followups (tenant_id, name, starts_on, label_id, steps) VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb) RETURNING id`,
        [req.staff.tenant_id, name, req.body.starts_on, onLabel ? labelId : null, JSON.stringify(read.steps)]
      )).rows[0];
    });
    if (result.error) return res.status(result.status).json({ error: result.error, reason: result.reason });
    audit('followup_added', req, { id: result.id });
    return res.status(201).json(result);
  }));
  router.post('/followups/:id/active', ...managers, idParam, json, turn('wa_followups'));
  router.delete('/followups/:id', ...managers, idParam, remove('wa_followups'));

  // ---------------------------------------------------------------- settings
  router.post('/automation/settings', ...managers, json, handle(async (req, res) => {
    const share = req.body?.share_chats;
    const wanted = clean(req.body?.events_url, 500);
    const url = wanted && allowedEventUrl(wanted, eventHosts);
    if (typeof share !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    if (wanted && !url) return res.status(400).json({ error: 'events_url' });
    await inTenant(req, (client) => client.query(
      `INSERT INTO wa_automation_settings AS s (tenant_id, share_chats, events_url, events_secret) VALUES ($1::uuid, $2, $3, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET share_chats = EXCLUDED.share_chats, events_url = EXCLUDED.events_url, events_error = NULL,
         events_secret = COALESCE(s.events_secret, EXCLUDED.events_secret)`,
      [req.staff.tenant_id, share, url, crypto.randomBytes(24).toString('hex')]
    ));
    audit('automation_settings_changed', req, { share_chats: share, events: Boolean(url) });
    return res.json({ ok: true });
  }));

  // Each person switches themselves; managers can switch anyone, e.g. a colleague who went home.
  router.get('/me/available', ...staff, handle(async (req, res) => {
    const row = (await inTenant(req, (client) => client.query(
      `SELECT u.is_available, COALESCE(s.share_chats, FALSE) AS share_chats FROM portal_users u LEFT JOIN wa_automation_settings s ON s.tenant_id = u.tenant_id
       WHERE u.tenant_id = $1::uuid AND u.id = $2::uuid`, [req.staff.tenant_id, req.staff.user_id]
    ))).rows[0];
    res.json(row);
  }));
  router.post('/staff/:id/available', ...staff, idParam, json, handle(async (req, res) => {
    if (typeof req.body?.on !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    if (req.staff.role === 'agent' && req.params.id !== req.staff.user_id) return res.status(403).json({ error: 'forbidden' });
    const { rowCount } = await inTenant(req, (client) => client.query(
      'UPDATE portal_users SET is_available = $3 WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id, req.body.on]
    ));
    return rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'not_found' });
  }));
}
