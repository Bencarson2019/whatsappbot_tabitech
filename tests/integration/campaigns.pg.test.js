// Consent, templates, sending and client separation for campaigns, on a real PostgreSQL. Same setup as
// inbox.pg.test.js: skipped unless INBOX_TEST_ADMIN_URL points at a throwaway database.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { createCampaignSender } from '../../ingress/campaign-sender.js';
import { createMediaFinder } from '../../ingress/lib/images.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
let admin; let pool; let server; let base; let A; let B; let pipeline; let sender;
let sends = []; let claudeCalls = 0; let templates = []; let tier; let meta; let uploads = []; let uploadAnswer;

const refuse = (code, status = 400) => () => json({ error: { code, message: 'refused' } }, status);
const accepted = () => json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });
const PROMO = { id: '901', name: 'promo', language: 'fr', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'BODY', text: 'Bonjour {{1}}, -20 % !' }] };

const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === 'api.anthropic.com') { claudeCalls += 1; return json({ content: [{ type: 'text', text: 'Bot' }] }); }
  assert.equal(u.hostname, 'graph.facebook.com');
  if (u.pathname.endsWith('/message_templates')) {
    if (init.method === 'POST') { templates.push({ id: '902', status: 'PENDING', ...JSON.parse(init.body) }); return json({ id: '902', status: 'PENDING' }); }
    if (init.method === 'DELETE') { templates = templates.filter((t) => t.id !== u.searchParams.get('hsm_id')); return json({ success: true }); }
    return json({ data: templates });
  }
  if (u.searchParams.get('fields') === 'whatsapp_business_manager_messaging_limit') return tier();
  if (u.pathname.endsWith('/uploads')) { uploads.push(`session ${u.searchParams.get('file_type')} ${u.searchParams.get('file_length')}`); return json({ id: 'upload:abc?sig=x' }); }
  if (u.pathname.includes('/upload:')) { uploads.push(`sample ${init.headers.file_offset} ${init.body.length}`); return json({ h: '4::handle' }); }
  if (u.pathname.endsWith('/media')) { uploads.push(`media ${u.pathname.split('/')[2]}`); return uploadAnswer(); }
  const body = JSON.parse(init.body);
  sends.push({ path: u.pathname, body });
  return meta(body);
};

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}

async function makeTenant(name, phone, plan = 'growth') {
  const id = (await admin.query("INSERT INTO tenants (business_name, subscription_status, plan_code) VALUES ($1, 'active', $2) RETURNING id", [name, plan])).rows[0].id;
  await admin.query('INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, $2)', [id, phone]);
  await admin.query("INSERT INTO tenant_wa_credentials (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id) VALUES ($1, 'k', decode(repeat('00',12),'hex'), '\\x01', decode(repeat('00',16),'hex'), '0123456789ab', $2)", [id, phone.replace(/\D/g, '').padStart(10, '1')]);
  const created = await call(null, 'POST', `/api/admin/tenants/${id}/portal-users`, { email: `owner@${phone}.cm`, display_name: name }, { authorization: 'Bearer admin-test' });
  const session = await call(null, 'POST', '/api/inbox/set-password', { token: created.body.invite_path.split('#invite=')[1], password: PASSWORD });
  assert.equal(session.status, 200);
  return { id, phone, owner: session.cookie };
}

const api = (t, method, path, body) => call(t.owner, method, `/api/inbox${path}`, body);
const phones = (n, from = 0) => Array.from({ length: n }, (_, i) => `2376990${String(from + i).padStart(5, '0')}`);
const importCsv = (t, csv, extra = {}) => api(t, 'POST', '/contacts/import', { csv, consent: 'Formulaire en boutique', confirmed: true, ...extra });
const templateId = async (t) => (await api(t, 'GET', '/templates')).body.templates.find((x) => x.name === 'promo').id;
const spec = async (t, extra = {}) => ({ template_id: await templateId(t), variables: { 1: { source: 'name', text: 'cher client' } }, ...extra });
const launch = async (t, extra = {}) => api(t, 'POST', '/campaigns', { ...(await spec(t)), name: 'Promo', client_ref: crypto.randomUUID(), ...extra });
const recipients = async (id) => (await admin.query('SELECT status, count(*)::int AS n FROM wa_campaign_recipients WHERE campaign_id = $1 GROUP BY 1 ORDER BY 1', [id])).rows.map((r) => `${r.status}:${r.n}`).join(' ');
const campaign = async (id) => (await admin.query('SELECT * FROM wa_campaigns WHERE id = $1', [id])).rows[0];
const consentOf = async (t, wa) => (await admin.query('SELECT marketing_status FROM wa_contacts WHERE tenant_id = $1 AND wa_id = $2', [t.id, wa])).rows[0]?.marketing_status;
const receive = (t, waId, textBody) => pipeline.processEvent({ phoneNumberId: t.phone, waId, userId: null, profileName: 'C', wamid: `wamid.${crypto.randomUUID()}`, kind: 'text', textBody });

before(async () => {
  if (skip) return;
  process.env.ADMIN_API_TOKEN = 'admin-test';
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_inbox_test') THEN
    CREATE ROLE wa_inbox_test LOGIN PASSWORD 'test' IN ROLE wa_bot_runtime; END IF; END $$`);
  const url = new URL(ADMIN_URL);
  url.username = 'wa_inbox_test';
  url.password = 'test';
  pool = new pg.Pool({ connectionString: url.toString() });
  await admin.query('TRUNCATE tenants CASCADE');
  pipeline = createPipeline({ runtimePool: pool, fetchImpl, getWhatsAppToken: async () => 'tok', config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const app = express();
  const mediaFor = createMediaFinder({ pool, uploadWhatsAppFile: pipeline.uploadWhatsAppFile });
  const plans = ['growth', 'pro'];
  registerInboxRoutes(app, pool, { ...pipeline, campaigns: { getToken: async () => 'tok', sendWhatsAppMessage: pipeline.sendWhatsAppMessage, mediaFor, appId: '12345', fetchImpl, plans, hours: [0, 24] } });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  sender = createCampaignSender({ pool, sendWhatsAppMessage: pipeline.sendWhatsAppMessage, mediaFor, plans, fromHour: 0, toHour: 24 });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  sends = []; claudeCalls = 0; templates = [PROMO]; meta = accepted; uploads = []; uploadAnswer = () => json({ id: `media${uploads.length}` });
  tier = () => json({ whatsapp_business_manager_messaging_limit: 'TIER_2K' });
  A = await makeTenant('A', `pnA${crypto.randomInt(1e9)}`);
  B = await makeTenant('B', `pnB${crypto.randomInt(1e9)}`);
});
after(async () => { server?.close(); await pool?.end(); await admin?.end(); });

test('import, launch, delivery reports, and a second round sends nothing twice', { skip }, async () => {
  const [p1, p2] = phones(2);
  const r = await importCsv(A, `Nom;Téléphone;Ville\nAma;${p1};Douala\n;${p2};\nX;12;`);
  assert.deepEqual([r.body.added, r.body.updated, r.body.invalid], [2, 0, 1]);
  const preview = await api(A, 'POST', '/campaigns/preview', await spec(A));
  assert.equal(preview.body.people, 2);
  const ref = crypto.randomUUID();
  const both = await Promise.all([launch(A, { client_ref: ref }), launch(A, { client_ref: ref })]);
  assert.deepEqual(both.map((x) => x.status), [201, 201]);
  assert.equal((await campaign(ref)).daily_limit, 2000);
  await Promise.all([sender.runOnce(), createCampaignSender({ pool, sendWhatsAppMessage: pipeline.sendWhatsAppMessage, plans: ['growth'], fromHour: 0, toHour: 24 }).runOnce()]);
  await sender.runOnce();
  assert.equal(sends.length, 2);
  assert.deepEqual(sends.map((s) => s.body.template.components[0].parameters[0].text).sort(), ['Ama', 'cher client']);
  assert.equal(await recipients(ref), 'sent:2');
  assert.equal((await campaign(ref)).status, 'done');
  const wamid = (await admin.query("SELECT wa_message_id FROM wa_messages WHERE sender_type = 'campaign' LIMIT 1")).rows[0].wa_message_id;
  await pipeline.processStatus({ phoneNumberId: A.phone, id: wamid, status: 'read', recipient_id: p1 });
  assert.equal(await recipients(ref), 'read:1 sent:1');
  assert.equal((await api(A, 'GET', '/campaigns')).body.campaigns[0].read, 1);
  assert.equal((await api(A, 'GET', '/conversations?filter=all')).body.conversations.length, 0, 'a campaign does not fill the inbox list');
});

test('STOP opts out without the AI, survives a new import, and stops a campaign already launched', { skip }, async () => {
  const [p1, p2] = phones(2);
  await importCsv(A, `phone\n${p1}\n${p2}`);
  const { body: { id } } = await launch(A);
  await receive(A, p1, 'Stop');
  assert.equal(claudeCalls, 0);
  assert.match(sends.at(-1).body.text.body, /START/);
  assert.equal(await consentOf(A, p1), 'opted_out');
  assert.equal((await importCsv(A, `phone\n${p1}`)).body.opted_out, 1);
  assert.equal(await consentOf(A, p1), 'opted_out');
  await sender.runOnce();
  assert.equal(await recipients(id), 'sent:1 skipped:1');
  await receive(A, p1, 'START');
  assert.equal(await consentOf(A, p1), 'opted_in');
  await receive(A, phones(1, 50)[0], 'start');
  assert.equal(claudeCalls, 1, 'START from someone who never opted out is an ordinary message');
  assert.equal(await consentOf(A, phones(1, 50)[0]), 'unknown');
});

test('a stop chosen inside WhatsApp, or reported as error 131050, opts out', { skip }, async () => {
  const [p1, p2] = phones(2);
  await importCsv(A, `phone\n${p1}\n${p2}`);
  await importCsv(B, `phone\n${p1}`);
  await pipeline.processPreference({ phoneNumberId: A.phone, waId: p1, userId: null, status: 'opted_out' });
  assert.equal(await consentOf(A, p1), 'opted_out');
  assert.equal(await consentOf(B, p1), 'opted_in', "another client's consent is separate");
  await launch(A);
  await sender.runOnce();
  const wamid = (await admin.query("SELECT wa_message_id FROM wa_messages WHERE sender_type = 'campaign'")).rows[0].wa_message_id;
  await pipeline.processStatus({ phoneNumberId: A.phone, id: wamid, status: 'failed', recipient_id: p2, errors: [{ code: 131050, title: 'stopped' }] });
  assert.equal(await consentOf(A, p2), 'opted_out');
});

test('a card problem pauses the campaign; after resuming, those people get it', { skip }, async () => {
  await importCsv(A, `phone\n${phones(5).join('\n')}`);
  const { body: { id } } = await launch(A);
  await sender.runOnce();
  const { rows } = await admin.query("SELECT wa_message_id FROM wa_messages WHERE sender_type = 'campaign'");
  for (const r of rows) await pipeline.processStatus({ phoneNumberId: A.phone, id: r.wa_message_id, status: 'failed', errors: [{ code: 131042, title: 'payment' }] });
  assert.deepEqual([(await campaign(id)).status, (await campaign(id)).pause_reason], ['paused', 'card']);
  sends = [];
  await sender.runOnce();
  assert.equal(sends.length, 0);
  assert.equal((await api(A, 'POST', `/campaigns/${id}/resume`)).status, 200);
  await sender.runOnce();
  assert.equal(sends.length, 5);
  assert.equal(await recipients(id), 'sent:5');
});

test('refusals: retry later, give up on one person, pause for the template, never repeat an unclear send', { skip }, async () => {
  const list = phones(3);
  await importCsv(A, `phone\n${list.join('\n')}`);
  meta = (body) => (body.to === list[0] ? refuse(130429)() : body.to === list[1] ? refuse(131026)() : refuse(1, 500)());
  const { body: { id } } = await launch(A);
  await sender.runOnce();
  assert.equal(await recipients(id), 'failed:1 pending:1 unknown:1');
  assert.ok((await campaign(id)).throttled_until);
  sends = []; meta = accepted;
  await admin.query("UPDATE wa_campaigns SET throttled_until = NULL; UPDATE wa_campaign_recipients SET next_attempt_at = NOW()");
  await sender.runOnce();
  assert.deepEqual(sends.map((s) => s.body.to), [list[0]]);
  meta = refuse(132015);
  const second = (await launch(A)).body.id;
  await sender.runOnce();
  assert.equal((await campaign(second)).pause_reason, 'template');
  assert.equal(await recipients(second), 'pending:3');
});

test('daily limit, hours, plan and payment hold a campaign back; a lost lease is never re-sent', { skip }, async () => {
  await importCsv(A, `phone\n${phones(6).join('\n')}`);
  tier = () => json({ error: { code: 1 } }, 500);
  const { body: { id } } = await launch(A);
  assert.equal((await campaign(id)).daily_limit, 250, 'the lowest limit when Meta does not say');
  await admin.query('UPDATE wa_campaigns SET daily_limit = 4');
  const claim = async (plans = ['growth'], from = 0, to = 24) => (await pool.query('SELECT * FROM claim_campaign_recipients(40, $1, $2, $3)', [plans, from, to])).rows.length;
  const hour = (new Date().getUTCHours() + 1) % 24; // Cameroon time
  assert.equal(await claim(['growth'], hour === 0 ? 2 : 0, hour === 0 ? 24 : hour), 0, 'outside the hours');
  assert.equal(await claim(['pro']), 0);
  await admin.query("UPDATE tenants SET subscription_status = 'past_due' WHERE id = $1", [A.id]);
  assert.equal(await claim(), 0);
  assert.equal((await api(A, 'GET', '/campaigns')).body.blocked, 'unpaid');
  await admin.query("UPDATE tenants SET subscription_status = 'active' WHERE id = $1", [A.id]);
  assert.equal(await claim(), 4);
  assert.equal(await claim(), 0);
  await admin.query("UPDATE wa_campaign_recipients SET locked_until = NOW() - INTERVAL '1 second' WHERE status = 'sending'");
  assert.equal(await claim(), 0);
  assert.equal(await recipients(id), 'pending:2 unknown:4');
});

test('pause, cancel, schedule and labels', { skip }, async () => {
  const label = (await api(A, 'POST', '/labels', { name: 'VIP', color: 'green' })).body;
  const labelId = label.id ?? label.label?.id;
  const [p1, p2] = phones(2);
  await importCsv(A, `phone\n${p1}`, { label_id: labelId });
  await importCsv(A, `phone\n${p2}`);
  const people = async (extra) => (await api(A, 'POST', '/campaigns/preview', await spec(A, extra))).body.people;
  assert.deepEqual([await people({}), await people({ label_ids: [labelId] }), await people({ exclude_label_ids: [labelId] })], [2, 1, 1]);
  assert.equal((await launch(A, { label_ids: [labelId], exclude_label_ids: [labelId] })).status, 409);
  const later = (await launch(A, { scheduled_at: new Date(Date.now() + 3600_000).toISOString() })).body.id;
  await sender.runOnce();
  assert.equal(sends.length, 0);
  assert.equal((await api(A, 'POST', `/campaigns/${later}/cancel`)).status, 200);
  assert.equal((await api(A, 'POST', `/campaigns/${later}/resume`)).status, 409);
  const id = (await launch(A)).body.id;
  assert.equal((await api(A, 'POST', `/campaigns/${id}/pause`)).status, 200);
  await sender.runOnce();
  assert.equal(sends.length, 0);
});

test('templates: list, create, delete, unsupported ones refused, and a test message', { skip }, async () => {
  assert.equal((await api(A, 'POST', '/templates', { name: 'Noël', language: 'fr', category: 'MARKETING', body: 'Joyeux Noël', examples: [] })).status, 201);
  const list = (await api(A, 'GET', '/templates')).body.templates;
  assert.deepEqual(list.map((t) => t.name).sort(), ['noel', 'promo']);
  const noel = list.find((t) => t.name === 'noel').id;
  assert.equal((await api(A, 'POST', '/campaigns/preview', { template_id: noel })).body.error, 'template_not_ready');
  assert.equal((await api(A, 'DELETE', `/templates/${noel}`)).status, 200);
  assert.equal((await api(A, 'POST', '/campaigns/test', { ...(await spec(A)), to: '675611846' })).status, 200);
  assert.equal(sends[0].body.to, '237675611846');
  assert.equal(await consentOf(A, '237675611846'), undefined);
});

test('a client never reaches another client; agents cannot send campaigns; Starter and shared accounts are refused', { skip }, async () => {
  await importCsv(A, `phone;ville\n${phones(1)[0]};Douala`);
  const tplA = await templateId(A);
  const id = (await launch(A)).body.id;
  const contact = (await admin.query('SELECT id FROM wa_contacts WHERE tenant_id = $1', [A.id])).rows[0].id;
  const seen = (await api(B, 'GET', '/campaigns')).body;
  assert.deepEqual([seen.campaigns, seen.fields, seen.numbers.map((n) => n.phone_number_id)], [[], [], [B.phone]]);
  assert.equal((await api(B, 'GET', '/contacts')).body.counts.all, 0);
  assert.equal((await api(B, 'POST', '/campaigns/preview', { ...(await spec(B)), template_id: tplA })).status, 404);
  for (const step of ['pause', 'cancel', 'resume']) assert.equal((await api(B, 'POST', `/campaigns/${id}/${step}`)).status, 409);
  assert.equal((await api(B, 'POST', `/contacts/${contact}/consent`, { status: 'opted_out' })).status, 404);
  assert.equal((await api(B, 'POST', '/campaigns', { ...(await spec(B)), name: 'x', client_ref: crypto.randomUUID(), phone_number_id: A.phone })).status, 400);
  assert.equal((await campaign(id)).status, 'scheduled');

  await admin.query("UPDATE portal_users SET role = 'agent' WHERE tenant_id = $1", [A.id]);
  for (const [m, p] of [['GET', '/campaigns'], ['GET', '/contacts'], ['POST', '/contacts/import'], ['GET', '/templates'], ['POST', '/campaigns']]) assert.equal((await api(A, m, p, m === 'POST' ? {} : undefined)).status, 403, p);
  assert.equal((await api(A, 'POST', `/contacts/${contact}/consent`, { status: 'opted_out' })).status, 200);

  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [B.id]);
  assert.equal((await api(B, 'GET', '/templates')).body.reason, 'plan');
  await admin.query("UPDATE tenants SET plan_code = 'growth' WHERE id = $1", [B.id]);
  await admin.query('DELETE FROM tenant_wa_credentials WHERE tenant_id = $1', [B.id]);
  assert.equal((await api(B, 'GET', '/templates')).body.reason, 'no_account');
});

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('picture')]);
async function picture(t, data = PNG) {
  const res = await fetch(`${base}/api/inbox/images`, { method: 'POST', headers: { cookie: t.owner, 'x-wa-inbox': '1', 'content-type': 'image/png' }, body: data });
  return { status: res.status, body: await res.json() };
}

test('a picture template: created with a sample, sent with one upload, again after 25 days, never with another client\'s picture', { skip }, async () => {
  const { body: { id: image } } = await picture(A);
  assert.equal((await picture(A)).body.id, image, 'the same picture is stored once');
  assert.equal((await picture(A, Buffer.from('<svg onload=alert(1)>'))).body.error, 'picture_type');
  const form = { name: 'Noel', language: 'fr', category: 'MARKETING', body: 'Joyeuses fêtes !', image_id: image, link_text: 'Voir la boutique', link_url: 'https://boutique.cm/noel' };
  assert.equal((await api(A, 'POST', '/templates', { ...form, link_url: 'http://boutique.cm' })).body.error, 'bad_template');
  assert.equal((await api(B, 'POST', '/templates', form)).status, 404);
  assert.equal((await api(B, 'GET', `/images/${image}`)).status, 404);
  assert.equal((await api(A, 'POST', '/templates', form)).status, 201);
  assert.deepEqual(uploads, [`session image/png ${PNG.length}`, `sample 0 ${PNG.length}`]);
  const made = templates.find((x) => x.id === '902');
  assert.deepEqual(made.components.map((c) => c.type), ['HEADER', 'BODY', 'BUTTONS']);
  assert.deepEqual(made.components[2].buttons.map((b) => b.type), ['URL', 'QUICK_REPLY']);

  made.status = 'APPROVED';
  const shown = (await api(A, 'GET', '/templates')).body.templates.find((x) => x.name === 'noel');
  assert.deepEqual([shown.supported, shown.image, shown.image_id], [true, true, image]);
  const go = (t, extra) => api(t, 'POST', '/campaigns', { template_id: shown.id, name: 'Noël', client_ref: crypto.randomUUID(), ...extra });
  await importCsv(A, `Téléphone\n${phones(3).join('\n')}`);
  uploads = [];
  await go(A);
  await sender.runOnce();
  assert.deepEqual([sends.length, uploads.length], [3, 1]);
  assert.deepEqual(sends[0].body.template.components, [{ type: 'header', parameters: [{ type: 'image', image: { id: 'media1' } }] }]);
  assert.match((await admin.query("SELECT content FROM wa_messages WHERE tenant_id = $1 LIMIT 1", [A.id])).rows[0].content, /^\[photo\] Joyeuses/);
  await admin.query("UPDATE wa_images SET media_at = NOW() - INTERVAL '26 days'");
  await go(A);
  await sender.runOnce();
  assert.deepEqual([sends.length, uploads.length], [6, 2]);

  // Made in WhatsApp Manager, so without a stored picture: one must be chosen, and it must be the client's own.
  templates = [{ ...made, name: 'manager', id: '950' }];
  const other = (await api(B, 'GET', '/templates')).body.templates[0].id;
  await importCsv(B, `Téléphone\n${phones(1, 50)[0]}`);
  assert.equal((await go(B, { template_id: other })).body.error, 'missing_picture');
  assert.equal((await go(B, { template_id: other, image_id: image })).status, 404);
  assert.equal((await go(B, { template_id: other, image_id: (await picture(B)).body.id })).status, 201);
});

test('a picture Meta does not take is tried again later, and nobody is marked as reached', { skip }, async () => {
  const image = (await picture(A)).body.id;
  templates = [{ ...PROMO, components: [{ type: 'HEADER', format: 'IMAGE' }, ...PROMO.components] }];
  await importCsv(A, `Téléphone\n${phones(1)[0]}`);
  uploadAnswer = () => json({ error: { message: 'busy' } }, 500);
  const { body: { id } } = await launch(A, { image_id: image });
  await sender.runOnce();
  assert.deepEqual([sends.length, await recipients(id)], [0, 'pending:1']);
  uploadAnswer = () => json({ id: 'ok' });
  await admin.query('UPDATE wa_campaign_recipients SET next_attempt_at = NOW()');
  await sender.runOnce();
  assert.deepEqual([sends.length, await recipients(id)], [1, 'sent:1']);
});

test('replies count once, for the last campaign, and refusals apart', { skip }, async () => {
  const [p1, p2, p3] = phones(3);
  await importCsv(A, `Téléphone\n${p1}\n${p2}\n${p3}`);
  await importCsv(B, `Téléphone\n${p1}`);
  await launch(A, { name: 'Ancienne' });
  await launch(B);
  await sender.runOnce();
  await admin.query("UPDATE wa_campaign_recipients SET sent_at = sent_at - INTERVAL '1 day'");
  await launch(A, { name: 'Nouvelle' });
  await sender.runOnce();
  await receive(A, p1, 'Combien ?');
  await receive(A, p1, 'Et la livraison ?');
  await receive(A, p2, 'STOP');
  const of = async (t) => (await api(t, 'GET', '/campaigns')).body.campaigns.map((c) => [c.name, c.replied, c.refused]);
  assert.deepEqual(await of(A), [['Nouvelle', 1, 1], ['Ancienne', 0, 0]]);
  assert.deepEqual(await of(B), [['Promo', 0, 0]]);
  await admin.query("UPDATE wa_campaign_recipients SET sent_at = sent_at - INTERVAL '8 days'");
  await receive(A, p3, 'Bonjour');
  assert.deepEqual((await of(A))[0], ['Nouvelle', 1, 1], 'a week later it is no longer an answer');
});

test('the link and QR code use only the client\'s own number, on every plan', { skip }, async () => {
  await admin.query("UPDATE wa_phone_numbers SET display_phone_number = '+237 675 61 18 46' WHERE tenant_id = $1", [A.id]);
  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [A.id]);
  const { status, body } = await api(A, 'GET', `/qr?text=${encodeURIComponent('Bonjour & merci')}`);
  assert.deepEqual([status, body.link, body.phone], [200, 'https://wa.me/237675611846?text=Bonjour%20%26%20merci', '+237675611846']);
  assert.ok(body.rows.length >= 21 && body.rows.every((r) => r.length === body.rows.length && /^[01]+$/.test(r)));
  assert.equal((await api(B, 'GET', `/qr?phone_number_id=${A.phone}`)).status, 404);
});
