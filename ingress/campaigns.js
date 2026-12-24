import express from 'express';
import qrcode from 'qrcode-generator';
import { saveImage } from './lib/images.js';
import { inspectUpload, serveFile } from './lib/inbox-files.js';
import { MetaError, createGraph, metaHandler } from './lib/graph.js';
import { UUID_RE, createRateLimiter } from './lib/security.js';
import { setConsent } from './lib/consent.js';
import { normalizePhone, readContacts } from './lib/contacts-csv.js';
import { cleanVariables, describeTemplate, newTemplate, renderTemplate, templateMessage, valuesFor } from './lib/templates.js';

const PAGE = 50;
const SENDABLE = 'APPROVED';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // WhatsApp's limit
const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};
const uuids = (v) => (Array.isArray(v) && v.length <= 50 && v.every((id) => UUID_RE.test(String(id))) ? v : null);

const COUNTS = `count(*)::int AS total,
  count(*) FILTER (WHERE r.status IN ('pending', 'sending'))::int AS waiting,
  count(*) FILTER (WHERE r.status IN ('sent', 'delivered', 'read'))::int AS sent,
  count(*) FILTER (WHERE r.status IN ('delivered', 'read'))::int AS delivered,
  count(*) FILTER (WHERE r.status = 'read')::int AS read,
  count(*) FILTER (WHERE r.replied_at IS NOT NULL)::int AS replied,
  count(*) FILTER (WHERE r.refused_at IS NOT NULL)::int AS refused,
  count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
  count(*) FILTER (WHERE r.status = 'unknown')::int AS unknown,
  count(*) FILTER (WHERE r.status = 'skipped')::int AS skipped`;

// Everyone who agreed, optionally with one of the chosen labels ($2) and without any of the excluded ones ($3).
const AUDIENCE = `c.tenant_id = $1::uuid AND c.marketing_status = 'opted_in' AND (c.wa_id IS NOT NULL OR c.wa_user_id IS NOT NULL)
  AND (cardinality($2::uuid[]) = 0 OR EXISTS (
    SELECT 1 FROM wa_contact_labels l WHERE l.contact_id = c.id AND l.tenant_id = c.tenant_id AND l.label_id = ANY ($2::uuid[])))
  AND NOT EXISTS (
    SELECT 1 FROM wa_contact_labels l WHERE l.contact_id = c.id AND l.tenant_id = c.tenant_id AND l.label_id = ANY ($3::uuid[]))`;

/** Whether this client may use its own WhatsApp account, on one of `plans` when given, and why not. Runs on a client already in tenant context. */
export async function readAccount(client, tenantId, plans = null) {
  const row = (await client.query(
    `SELECT t.plan_code, t.subscription_status, w.waba_id FROM tenants t
     LEFT JOIN tenant_wa_credentials w ON w.tenant_id = t.id WHERE t.id = $1::uuid`, [tenantId]
  )).rows[0];
  const numbers = (await client.query('SELECT * FROM current_tenant_phone_numbers()')).rows;
  const blocked = plans && !plans.includes(row?.plan_code) ? 'plan' : !['trialing', 'active'].includes(row?.subscription_status) ? 'unpaid'
    : !row.waba_id || !numbers.length ? 'no_account' : null;
  return { wabaId: row?.waba_id, numbers, blocked };
}

/**
 * Contacts, consent, templates and campaigns, for owners and managers (public/campaigns.html). Called by
 * registerInboxRoutes with its own helpers, so sign-in, roles and the tenant context are the same as in the inbox.
 * Campaigns need a client with its own WhatsApp Business Account, because Meta charges the account that sends.
 * mediaFor (lib/images.js) turns a stored picture into Meta's id. appId: our Meta app, needed to submit templates with a picture.
 * writeTemplate (lib/template-writer.js) drafts a template with Claude; without it that route does not exist.
 */
export function registerCampaignRoutes(router, { staff, managers, idParam, handle, inTenant, audit }, {
  getToken, sendWhatsAppMessage, mediaFor, writeTemplate = null, appId = null, graphVersion = 'v26.0', fetchImpl = fetch, plans, hours, priceXaf = null, timeoutMs = 20_000
}) {
  const json = express.json({ limit: '32kb' });
  const metaLimiter = createRateLimiter({ windowMs: 60_000, max: 20, name: 'campaign-meta', keyFn: (req) => req.staff.tenant_id });
  const testLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 10, name: 'campaign-test', keyFn: (req) => req.staff.tenant_id });

  const graph = createGraph({ getToken, graphVersion, fetchImpl, timeoutMs });
  const withMeta = metaHandler(handle);

  const account = (client, tenantId) => readAccount(client, tenantId, plans);
  // For everything that touches Meta: the client must have its own account, a plan with campaigns, and be paid up.
  const ready = [...managers, (req, res, next) => handle(async () => {
    req.account = await inTenant(req, (client) => account(client, req.staff.tenant_id));
    return req.account.blocked ? res.status(403).json({ error: 'campaigns_blocked', reason: req.account.blocked }) : next();
  })(req, res)];

  // ---------------------------------------------------------------- contacts and consent
  router.get('/contacts', ...managers, handle(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const status = ['opted_in', 'opted_out', 'unknown'].includes(req.query.status) ? req.query.status : null;
    const after = UUID_RE.test(String(req.query.after ?? '')) ? req.query.after : null;
    const digits = q.replace(/\D/g, '');
    const data = await inTenant(req, async (client) => ({
      contacts: (await client.query(
        `SELECT c.id, c.profile_name, c.wa_id, c.marketing_status, c.marketing_updated_at, c.custom_fields,
                ARRAY(SELECT l.label_id FROM wa_contact_labels l WHERE l.contact_id = c.id AND l.tenant_id = c.tenant_id) AS label_ids
         FROM wa_contacts c WHERE c.tenant_id = $1::uuid AND ($2::text IS NULL OR c.marketing_status = $2) AND ($3::uuid IS NULL OR c.id > $3::uuid)
           AND ($4 = '' OR c.profile_name ILIKE $5 OR c.wa_id LIKE $6)
         ORDER BY c.id LIMIT ${PAGE + 1}`,
        [req.staff.tenant_id, status, after, q, `%${q.replace(/[\\%_]/g, '\\$&')}%`, digits.length >= 3 ? `%${digits}%` : null]
      )).rows,
      counts: (await client.query(
        `SELECT count(*)::int AS all, count(*) FILTER (WHERE marketing_status = 'opted_in')::int AS opted_in,
                count(*) FILTER (WHERE marketing_status = 'opted_out')::int AS opted_out
         FROM wa_contacts WHERE tenant_id = $1::uuid`, [req.staff.tenant_id]
      )).rows[0]
    }));
    const contacts = data.contacts.slice(0, PAGE);
    res.json({ contacts, counts: data.counts, next: data.contacts.length > PAGE ? contacts.at(-1).id : null });
  }));

  // One person told a staff member yes or no. Every role may record it; "yes" needs to say how it was given.
  router.post('/contacts/:id/consent', ...staff, idParam, json, handle(async (req, res) => {
    const { status } = req.body ?? {};
    const detail = clean(req.body?.detail, 300);
    if (!['opted_in', 'opted_out'].includes(status) || (status === 'opted_in' && !detail)) return res.status(400).json({ error: 'bad_request' });
    const found = await inTenant(req, async (client) => {
      if (!(await client.query('SELECT 1 FROM wa_contacts WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id])).rows[0]) return false;
      await setConsent(client, req.staff.tenant_id, req.params.id, status, { source: 'staff', detail, userId: req.staff.user_id });
      return true;
    });
    if (!found) return res.status(404).json({ error: 'not_found' });
    audit('consent_changed', req, { contact_id: req.params.id, status });
    return res.json({ ok: true });
  }));

  // People who opted out stay out, whatever the file says.
  router.post('/contacts/import', ...managers, express.json({ limit: '2mb' }), handle(async (req, res) => {
    const consent = clean(req.body?.consent, 300);
    const labelId = req.body?.label_id || null;
    if (typeof req.body?.csv !== 'string' || !consent || req.body?.confirmed !== true || (labelId && !UUID_RE.test(String(labelId)))) {
      return res.status(400).json({ error: 'bad_request' });
    }
    const list = readContacts(req.body.csv);
    if (list.error) return res.status(400).json({ error: `import_${list.error}` });
    const result = await inTenant(req, async (client) => {
      if (labelId && !(await client.query('SELECT 1 FROM wa_labels WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, labelId])).rows[0]) return null;
      const { rows } = await client.query(
        `INSERT INTO wa_contacts AS c (tenant_id, wa_id, profile_name, custom_fields)
         SELECT $1::uuid, i.phone, i.name, i.fields FROM jsonb_to_recordset($2::jsonb) AS i(phone text, name text, fields jsonb)
         ON CONFLICT (tenant_id, wa_id) DO UPDATE
         SET profile_name = COALESCE(c.profile_name, EXCLUDED.profile_name), custom_fields = c.custom_fields || EXCLUDED.custom_fields, updated_at = NOW()
         RETURNING c.id, c.marketing_status, (xmax = 0) AS added`, [req.staff.tenant_id, JSON.stringify(list.contacts)]
      );
      const ids = rows.filter((r) => r.marketing_status === 'unknown').map((r) => r.id);
      await client.query(
        `WITH changed AS (
           UPDATE wa_contacts SET marketing_status = 'opted_in', marketing_updated_at = NOW()
           WHERE tenant_id = $1::uuid AND id = ANY ($2::uuid[]) AND marketing_status = 'unknown' RETURNING id, tenant_id
         ) INSERT INTO wa_consent_events (tenant_id, contact_id, status, source, detail, user_id)
         SELECT tenant_id, id, 'opted_in', 'import', $3, $4::uuid FROM changed`, [req.staff.tenant_id, ids, consent, req.staff.user_id]
      );
      if (labelId) {
        await client.query(
          `INSERT INTO wa_contact_labels (tenant_id, contact_id, label_id)
           SELECT $1::uuid, id, $3::uuid FROM unnest($2::uuid[]) AS id ON CONFLICT DO NOTHING`, [req.staff.tenant_id, rows.map((r) => r.id), labelId]
        );
      }
      return { added: rows.filter((r) => r.added).length, updated: rows.filter((r) => !r.added).length, opted_out: rows.filter((r) => r.marketing_status === 'opted_out').length };
    });
    if (!result) return res.status(404).json({ error: 'not_found' });
    audit('contacts_imported', req, { ...result, invalid: list.invalid });
    return res.json({ ...result, invalid: list.invalid, duplicates: list.duplicates });
  }));

  // ---------------------------------------------------------------- pictures
  router.post('/images', ...ready, metaLimiter, express.raw({ type: () => true, limit: MAX_IMAGE_BYTES }), handle(async (req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const { kind, mimeType } = inspectUpload(data, '');
    if (kind !== 'image') return res.status(400).json({ error: 'picture_type' });
    const id = await inTenant(req, (client) => saveImage(client, req.staff.tenant_id, { data, mimeType }));
    return id ? res.status(201).json({ id }) : res.status(409).json({ error: 'too_many_pictures' });
  }));
  const readImage = (req, id) => inTenant(req, async (client) => (await client.query(
    'SELECT mime_type, data FROM wa_images WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, id]
  )).rows[0]);
  router.get('/images/:id', ...managers, idParam, handle(async (req, res) => {
    const image = await readImage(req, req.params.id);
    if (!image) return res.status(404).json({ error: 'not_found' });
    return serveFile(req, res, { data: image.data, mimeType: image.mime_type, fileName: 'photo' });
  }));

  /** Gives Meta the sample picture it checks a new template with, and returns Meta's handle for it. */
  async function sampleHandle(tenantId, image) {
    const session = await graph(tenantId,
      `${encodeURIComponent(appId)}/uploads?file_name=photo&file_length=${image.data.length}&file_type=${encodeURIComponent(image.mime_type)}`, { method: 'POST' });
    if (!/^upload:[^/#\s]+$/.test(String(session?.id))) throw new MetaError(502, { message: 'Meta did not accept the picture' });
    const handle = (await graph(tenantId, session.id, { method: 'POST', file: image.data }))?.h;
    if (!handle) throw new MetaError(502, { message: 'Meta did not accept the picture' });
    return handle;
  }

  // ---------------------------------------------------------------- link and QR code
  // Opens a chat with the client's number, with a first message already written.
  router.get('/qr', ...managers, handle(async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim().slice(0, 200) : '';
    const { rows } = await inTenant(req, (client) => client.query('SELECT * FROM current_tenant_phone_numbers()'));
    const number = req.query.phone_number_id ? rows.find((n) => n.phone_number_id === req.query.phone_number_id) : rows[0];
    const digits = String(number?.display_phone_number ?? '').replace(/\D/g, '');
    if (digits.length < 8) return res.status(404).json({ error: 'no_number' });
    const link = `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
    const code = qrcode(0, 'M'); // smallest size that fits; still readable with 15% of it damaged
    code.addData(link);
    code.make();
    const size = code.getModuleCount();
    const rowsOut = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (__, x) => (code.isDark(y, x) ? '1' : '0')).join(''));
    return res.json({ link, phone: `+${digits}`, rows: rowsOut });
  }));

  // ---------------------------------------------------------------- templates
  const shown = (t) => ({ id: t.id, name: t.name, language: t.language, category: t.category, status: t.status, rejected_reason: t.rejected_reason, image_id: t.image_id, ...describeTemplate(t.components) });

  async function syncTemplates(req) {
    const found = [];
    let after = '';
    for (let page = 0; page < 10; page += 1) {
      const data = await graph(req.staff.tenant_id,
        `${encodeURIComponent(req.account.wabaId)}/message_templates?fields=id,name,language,category,status,components,rejected_reason&limit=100${after && `&after=${encodeURIComponent(after)}`}`);
      found.push(...(data?.data ?? []));
      after = data?.paging?.next ? data.paging.cursors?.after ?? '' : '';
      if (!after) break;
    }
    const rows = found.filter((t) => t?.id && t.name && t.language && Array.isArray(t.components)).map((t) => ({
      meta_id: String(t.id), name: t.name, language: t.language, category: t.category ?? '', status: t.status ?? 'PENDING', components: t.components,
      rejected_reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null
    }));
    await inTenant(req, async (client) => {
      await client.query(
        `INSERT INTO wa_templates (tenant_id, meta_id, name, language, category, status, components, rejected_reason)
         SELECT $1::uuid, i.* FROM jsonb_to_recordset($2::jsonb) AS i(meta_id text, name text, language text, category text, status text, components jsonb, rejected_reason text)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET meta_id = EXCLUDED.meta_id, category = EXCLUDED.category, status = EXCLUDED.status,
           components = EXCLUDED.components, rejected_reason = EXCLUDED.rejected_reason, synced_at = NOW()`, [req.staff.tenant_id, JSON.stringify(rows)]
      );
      await client.query(
        // Just submitted with a picture: Meta may not list it yet, and only this row knows the picture.
        `DELETE FROM wa_templates WHERE tenant_id = $1::uuid AND NOT (meta_id = ANY ($2::text[]))
           AND NOT (image_id IS NOT NULL AND synced_at > NOW() - INTERVAL '10 minutes')`, [req.staff.tenant_id, rows.map((t) => t.meta_id)]);
    });
  }

  router.get('/templates', ...ready, metaLimiter, withMeta(async (req, res) => {
    await syncTemplates(req);
    const { rows } = await inTenant(req, (client) => client.query('SELECT * FROM wa_templates WHERE tenant_id = $1::uuid ORDER BY name, language', [req.staff.tenant_id]));
    res.json({ templates: rows.map(shown) });
  }));

  // A draft for the form, nothing more: the manager reads it, changes it and sends it to WhatsApp. Counts as one AI reply.
  if (writeTemplate) {
    const draftLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 20, name: 'template-draft', keyFn: (req) => req.staff.tenant_id });
    router.post('/templates/draft', ...ready, draftLimiter, json, handle(async (req, res) => {
      const description = clean(req.body?.description, 600);
      const { language } = req.body ?? {};
      if (!description || !['fr', 'en'].includes(language)) return res.status(400).json({ error: 'bad_request' });
      const tenantId = req.staff.tenant_id;
      const quota = await inTenant(req, async (client) => (await client.query('SELECT allowed FROM consume_tenant_ai_quota($1::uuid, 1)', [tenantId])).rows[0]);
      if (!quota?.allowed) return res.status(409).json({ error: 'no_quota' });
      let draft = null;
      try {
        draft = await writeTemplate({ description, language, businessName: req.staff.business_name });
      } catch (err) {
        console.error('template draft failed', { tenantId, error: err.message });
      }
      if (!draft || draft.refused) {
        await inTenant(req, (client) => client.query('SELECT refund_tenant_ai_quota($1::uuid, 1)', [tenantId]));
        return draft ? res.status(422).json({ error: 'draft_refused' }) : res.status(502).json({ error: 'draft_failed' });
      }
      audit('template_drafted', req, { language });
      return res.json(draft);
    }));
  }
  router.post('/templates', ...ready, metaLimiter, json, withMeta(async (req, res) => {
    const input = req.body ?? {};
    const imageId = input.image_id || null;
    if (!newTemplate(input) || (imageId && !UUID_RE.test(String(imageId)))) return res.status(400).json({ error: 'bad_template' });
    if (imageId && !appId) return res.status(409).json({ error: 'pictures_off' });
    const image = imageId ? await readImage(req, imageId) : null;
    if (imageId && !image) return res.status(404).json({ error: 'not_found' });
    const template = newTemplate({ ...input, imageHandle: image ? await sampleHandle(req.staff.tenant_id, image) : null });
    const created = await graph(req.staff.tenant_id, `${encodeURIComponent(req.account.wabaId)}/message_templates`, { method: 'POST', body: template });
    if (image && created?.id) {
      await inTenant(req, (client) => client.query(
        `INSERT INTO wa_templates (tenant_id, meta_id, name, language, category, status, components, image_id) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::uuid)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET meta_id = EXCLUDED.meta_id, category = EXCLUDED.category, status = EXCLUDED.status,
           components = EXCLUDED.components, image_id = EXCLUDED.image_id, synced_at = NOW()`,
        [req.staff.tenant_id, String(created.id), template.name, template.language, template.category, created.status ?? 'PENDING', JSON.stringify(template.components), imageId]
      ));
    }
    audit('template_created', req, { name: template.name, language: template.language });
    return res.status(201).json({ name: template.name, status: created?.status ?? 'PENDING' });
  }));
  router.delete('/templates/:id', ...ready, idParam, metaLimiter, withMeta(async (req, res) => {
    const row = await inTenant(req, async (client) => (await client.query(
      'SELECT meta_id, name FROM wa_templates WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id]
    )).rows[0]);
    if (!row) return res.status(404).json({ error: 'not_found' });
    await graph(req.staff.tenant_id, `${encodeURIComponent(req.account.wabaId)}/message_templates?hsm_id=${encodeURIComponent(row.meta_id)}&name=${encodeURIComponent(row.name)}`, { method: 'DELETE' });
    await inTenant(req, (client) => client.query('DELETE FROM wa_templates WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, req.params.id]));
    audit('template_deleted', req, { name: row.name });
    return res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- campaigns
  router.get('/campaigns', ...managers, handle(async (req, res) => {
    const data = await inTenant(req, async (client) => {
      const { numbers, blocked } = await account(client, req.staff.tenant_id);
      const { rows } = await client.query(
        `SELECT k.id, k.name, k.template_name, k.status, k.pause_reason, k.scheduled_at, k.created_at, k.finished_at, k.daily_limit, n.*,
                (SELECT count(*)::int FROM wa_campaign_recipients f WHERE f.campaign_id = k.id AND f.tenant_id = k.tenant_id AND f.status = 'failed' AND f.error_code = 131049) AS capped
         FROM wa_campaigns k
         CROSS JOIN LATERAL (SELECT ${COUNTS} FROM wa_campaign_recipients r WHERE r.campaign_id = k.id AND r.tenant_id = k.tenant_id) n
         WHERE k.tenant_id = $1::uuid ORDER BY k.created_at DESC LIMIT 50`, [req.staff.tenant_id]
      );
      const fields = (await client.query(
        'SELECT DISTINCT jsonb_object_keys(custom_fields) AS key FROM wa_contacts WHERE tenant_id = $1::uuid ORDER BY 1 LIMIT 50', [req.staff.tenant_id]
      )).rows.map((r) => r.key);
      return { blocked, numbers, fields, campaigns: rows };
    });
    res.json({ ...data, hours, price_xaf: priceXaf });
  }));

  /** Reads and checks the parts of a campaign that preview, test and launch share. */
  async function readCampaign(req, client) {
    const b = req.body ?? {};
    const include = uuids(b.label_ids ?? []);
    const exclude = uuids(b.exclude_label_ids ?? []);
    if (!include || !exclude || !UUID_RE.test(String(b.template_id)) || (b.image_id && !UUID_RE.test(String(b.image_id)))) return { status: 400, error: 'bad_request' };
    const template = (await client.query('SELECT * FROM wa_templates WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, b.template_id])).rows[0];
    if (!template) return { status: 404, error: 'not_found' };
    const about = describeTemplate(template.components);
    if (template.status !== SENDABLE || !about.supported) return { status: 409, error: 'template_not_ready' };
    const variables = cleanVariables(about.params, b.variables);
    if (!variables) return { status: 400, error: 'missing_values' };
    const imageId = about.image ? b.image_id || template.image_id : null;
    if (about.image && !imageId) return { status: 400, error: 'missing_picture' };
    if (imageId && !(await client.query('SELECT 1 FROM wa_images WHERE tenant_id = $1::uuid AND id = $2::uuid', [req.staff.tenant_id, imageId])).rows[0]) return { status: 404, error: 'not_found' };
    const number = req.account.numbers.find((n) => n.phone_number_id === b.phone_number_id) ?? (b.phone_number_id ? null : req.account.numbers[0]);
    if (!number) return { status: 400, error: 'bad_request' };
    return { template, variables, include, exclude, imageId, buttons: about.buttons, phoneNumberId: number.phone_number_id };
  }

  router.post('/campaigns/preview', ...ready, json, handle(async (req, res) => {
    const result = await inTenant(req, async (client) => {
      const c = await readCampaign(req, client);
      if (c.error) return c;
      const { rows } = await client.query(
        `SELECT c.profile_name, c.custom_fields, count(*) OVER ()::int AS n FROM wa_contacts c WHERE ${AUDIENCE} ORDER BY c.id LIMIT 1`,
        [req.staff.tenant_id, c.include, c.exclude]
      );
      return { people: rows[0]?.n ?? 0, text: renderTemplate(c.template.components, valuesFor(c.variables, rows[0] ?? {})), image_id: c.imageId, buttons: c.buttons };
    });
    return result.error ? res.status(result.status).json({ error: result.error }) : res.json(result);
  }));

  // A test goes to one number the manager types: their own phone. It is not stored as a contact.
  router.post('/campaigns/test', ...ready, testLimiter, json, handle(async (req, res) => {
    const to = normalizePhone(req.body?.to);
    if (!to) return res.status(400).json({ error: 'bad_phone' });
    const c = await inTenant(req, (client) => readCampaign(req, client));
    if (c.error) return res.status(c.status).json({ error: c.error });
    const { name, language, components } = c.template;
    try {
      const mediaId = c.imageId ? await mediaFor(req.staff.tenant_id, c.imageId, c.phoneNumberId) : null;
      await sendWhatsAppMessage(req.staff.tenant_id, c.phoneNumberId, { waId: to }, templateMessage({ name, language, components, values: valuesFor(c.variables, {}), mediaId }));
    } catch (err) {
      return res.status(502).json({ error: 'meta', detail: String(err.message).slice(0, 400) });
    }
    audit('campaign_test_sent', req, { template: name });
    return res.json({ ok: true });
  }));

  /** How many people Meta lets this business write to per day. Unreadable: the lowest limit, so nothing is overrun. */
  async function dailyLimit(req, phoneNumberId) {
    try {
      const tier = (await graph(req.staff.tenant_id, `${encodeURIComponent(phoneNumberId)}?fields=whatsapp_business_manager_messaging_limit`))?.whatsapp_business_manager_messaging_limit;
      if (tier === 'TIER_UNLIMITED') return null;
      const [, n, k] = /^TIER_(\d+)(K?)$/.exec(String(tier)) ?? [];
      return n ? Number(n) * (k ? 1000 : 1) : 250;
    } catch (err) {
      console.error('messaging limit not read', { tenantId: req.staff.tenant_id, error: err.message });
      return 250;
    }
  }

  // The list of people is fixed here. Consent is checked again just before each message.
  router.post('/campaigns', ...ready, metaLimiter, json, handle(async (req, res) => {
    const name = clean(req.body?.name, 80);
    const id = req.body?.client_ref; // made by the browser, so a double tap creates one campaign
    const at = req.body?.scheduled_at ? new Date(req.body.scheduled_at) : new Date();
    if (!name || !UUID_RE.test(String(id)) || Number.isNaN(at.getTime()) || at > Date.now() + 90 * 86_400_000) return res.status(400).json({ error: 'bad_request' });
    const checked = await inTenant(req, (client) => readCampaign(req, client));
    if (checked.error) return res.status(checked.status).json({ error: checked.error });
    const limit = await dailyLimit(req, checked.phoneNumberId);
    const result = await inTenant(req, async (client) => {
      const { template, variables, include, exclude, imageId, phoneNumberId } = checked;
      const { rowCount } = await client.query(
        `INSERT INTO wa_campaigns (id, tenant_id, name, phone_number_id, template_name, template_language, components, variables, audience, status, scheduled_at, daily_limit, created_by, image_id)
         VALUES ($4::uuid, $1::uuid, $5, $6, $7, $8, $9::jsonb, $10::jsonb, jsonb_build_object('label_ids', $2::uuid[], 'exclude_label_ids', $3::uuid[]), 'scheduled', $11, $12, $13::uuid, $14::uuid)
         ON CONFLICT (id) DO NOTHING`,
        [req.staff.tenant_id, include, exclude, id, name, phoneNumberId, template.name, template.language, JSON.stringify(template.components), JSON.stringify(variables), at, limit, req.staff.user_id, imageId]
      );
      if (!rowCount) return { duplicate: true };
      const people = (await client.query(
        `INSERT INTO wa_campaign_recipients (campaign_id, contact_id, tenant_id) SELECT $4::uuid, c.id, c.tenant_id FROM wa_contacts c WHERE ${AUDIENCE}`,
        [req.staff.tenant_id, include, exclude, id]
      )).rowCount;
      if (!people) throw Object.assign(new Error('empty audience'), { empty: true }); // rolls the campaign back
      return { people };
    }).catch((err) => { if (err.empty) return null; throw err; });
    if (!result) return res.status(409).json({ error: 'no_people' });
    if (!result.duplicate) audit('campaign_created', req, { campaign_id: id, people: result.people, scheduled_at: at.toISOString() });
    return res.status(201).json({ id, ...result });
  }));

  /** One status change, allowed only from the given states. `set` and `from` are constants from this file. */
  const move = (event, from, set) => handle(async (req, res) => {
    const { rowCount } = await inTenant(req, (client) => client.query(
      `UPDATE wa_campaigns SET ${set} WHERE tenant_id = $1::uuid AND id = $2::uuid AND status = ANY ($3::text[])`, [req.staff.tenant_id, req.params.id, from]
    ));
    if (!rowCount) return res.status(409).json({ error: 'campaign_state' });
    audit(event, req, { campaign_id: req.params.id });
    return res.json({ ok: true });
  });
  router.post('/campaigns/:id/pause', ...managers, idParam, move('campaign_paused', ['scheduled', 'running'], "status = 'paused', pause_reason = 'staff'"));
  router.post('/campaigns/:id/cancel', ...managers, idParam, move('campaign_canceled', ['scheduled', 'running', 'paused'], "status = 'canceled', pause_reason = NULL, finished_at = NOW()"));
  router.post('/campaigns/:id/resume', ...ready, idParam, handle(async (req, res) => {
    const resumed = await inTenant(req, async (client) => {
      const { rowCount } = await client.query(
        "UPDATE wa_campaigns SET status = 'scheduled', pause_reason = NULL, throttled_until = NULL WHERE tenant_id = $1::uuid AND id = $2::uuid AND status = 'paused'",
        [req.staff.tenant_id, req.params.id]
      );
      if (!rowCount) return false;
      // Refused because of the card or the account, not the person: they certainly received nothing, so they get another turn.
      await client.query(
        `UPDATE wa_campaign_recipients SET status = 'pending', attempts = 0, next_attempt_at = NOW(), sent_at = NULL, message_id = NULL
         WHERE tenant_id = $1::uuid AND campaign_id = $2::uuid AND status = 'failed' AND wa_campaign_pause_reason(error_code) IS NOT NULL`,
        [req.staff.tenant_id, req.params.id]
      );
      return true;
    });
    if (!resumed) return res.status(409).json({ error: 'campaign_state' });
    audit('campaign_resumed', req, { campaign_id: req.params.id });
    return res.json({ ok: true });
  }));
}
