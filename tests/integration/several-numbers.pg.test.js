// Clients with several WhatsApp numbers: how many a plan includes, and every message leaving from the right number.
// On a real PostgreSQL. Same setup as inbox.pg.test.js: skipped unless INBOX_TEST_ADMIN_URL points at a throwaway database.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { registerNumberAdminRoutes } from '../../ingress/numbers-admin.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { createAutomationRunner } from '../../ingress/automation-runner.js';
import { createCampaignSender } from '../../ingress/campaign-sender.js';
import { withTenant } from '../../ingress/lib/security.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const PROMO = { id: '901', name: 'promo', language: 'fr', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'BODY', text: 'Bonjour !' }] };
const W1 = '237699000001';
let admin; let adminRole; let pool; let server; let base; let A; let B; let pipeline; let runner; let sender;
let sends = []; let claude = []; let opens;

const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === 'api.anthropic.com') { claude.push(JSON.parse(init.body)); return json({ content: [{ type: 'text', text: 'Réponse du bot' }] }); }
  assert.equal(u.hostname, 'graph.facebook.com');
  const [, , id, edge] = u.pathname.split('/');
  if (edge === 'message_templates') return json({ data: [PROMO] });
  if (u.searchParams.get('fields') === 'whatsapp_business_manager_messaging_limit') return json({ whatsapp_business_manager_messaging_limit: 'TIER_2K' });
  if (!init.body) return opens(id) ? json({ id }) : json({ error: { code: 100 } }, 400);
  sends.push({ from: id, ...JSON.parse(init.body) });
  return json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });
};

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}
const api = (t, method, path, body) => call(t.owner, method, `/api/inbox${path}`, body);
const bearer = { authorization: 'Bearer admin-test' };
const numbersApi = (t, method, suffix = '', body, headers = bearer) => call(null, method, `/api/admin/tenants/${t.id}/phone-numbers${suffix}`, body, headers);

const addNumber = (t, id, label = null) => admin.query(
  'INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number, label) VALUES ($1, $2, $3, $4)', [t.id, id, `+237 ${id}`, label]
);
const switchOff = (id) => admin.query('UPDATE wa_phone_numbers SET is_active = FALSE WHERE phone_number_id = $1', [id]);
async function makeTenant(name, numbers, plan = 'growth') {
  const id = (await admin.query("INSERT INTO tenants (business_name, subscription_status, plan_code) VALUES ($1, 'active', $2) RETURNING id", [name, plan])).rows[0].id;
  const t = { id };
  for (const [number, label] of numbers) await addNumber(t, number, label);
  await admin.query("INSERT INTO tenant_wa_credentials (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id) VALUES ($1, 'k', decode(repeat('00',12),'hex'), '\\x01', decode(repeat('00',16),'hex'), '0123456789ab', $2)", [id, String(1e9 + crypto.randomInt(1e9))]);
  const created = await call(null, 'POST', `/api/admin/tenants/${id}/portal-users`, { email: `${crypto.randomUUID()}@x.cm`, display_name: name }, bearer);
  t.owner = (await call(null, 'POST', '/api/inbox/set-password', { token: created.body.invite_path.split('#invite=')[1], password: PASSWORD })).cookie;
  return t;
}
const receive = (to, text, waId = W1, extra = {}) => pipeline.processEvent({
  phoneNumberId: to, waId, userId: null, profileName: 'Ama', wamid: `wamid.${crypto.randomUUID()}`, kind: 'text', textBody: text, ...extra
});
const contactId = async (t, waId = W1) => (await admin.query('SELECT id FROM wa_contacts WHERE tenant_id = $1 AND wa_id = $2', [t.id, waId])).rows[0].id;
const active = async (t) => (await admin.query('SELECT phone_number_id FROM wa_phone_numbers WHERE tenant_id = $1 AND is_active ORDER BY 1', [t.id])).rows.map((r) => r.phone_number_id);
const reply = (t, id, text) => api(t, 'POST', `/conversations/${id}/messages`, { text, client_ref: crypto.randomUUID() });
const limitError = { constraint: 'wa_number_limit' };

before(async () => {
  if (skip) return;
  process.env.ADMIN_API_TOKEN = 'admin-test';
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_inbox_test') THEN
    CREATE ROLE wa_inbox_test LOGIN PASSWORD 'test' IN ROLE wa_bot_runtime; END IF; END $$`);
  const as = (role) => { const url = new URL(ADMIN_URL); url.username = role; url.password = 'test'; return new pg.Pool({ connectionString: url.toString() }); };
  pool = as('wa_inbox_test');
  adminRole = as('wa_admin'); // the role the server really uses for the admin API
  const getToken = async () => 'tok';
  pipeline = createPipeline({ runtimePool: pool, fetchImpl, getWhatsAppToken: getToken, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const { sendWhatsAppMessage } = pipeline;
  const plans = ['growth', 'pro'];
  const app = express();
  const open = (_req, _res, next) => next();
  registerInboxRoutes(app, pool, {
    ...pipeline, campaigns: { getToken, sendWhatsAppMessage, fetchImpl, plans, hours: [0, 24] }, automation: { plans, hours: [0, 24], eventHosts: [] },
    connect: { signup: null, getToken, fetchImpl }
  });
  registerInboxAdminRoutes(app, pool, { limiter: open });
  registerNumberAdminRoutes(app, adminRole, { getToken, fetchImpl, limiter: open });
  runner = createAutomationRunner({ pool, sendWhatsAppMessage, plans, fromHour: 0, toHour: 24, eventHosts: [], fetchImpl });
  sender = createCampaignSender({ pool, sendWhatsAppMessage, plans, fromHour: 0, toHour: 24 });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  opens = () => true;
  A = await makeTenant('A', [['101', 'Ventes'], ['102', 'Service client']]);
  B = await makeTenant('B', [['201', null]]);
  sends = []; claude = [];
});
after(async () => { server?.close(); await pool?.end(); await adminRole?.end(); await admin?.end(); });

test('a plan includes 2, 4 or 25 numbers, even when two are added at once', { skip }, async () => {
  for (const [plan, max] of [['starter', 2], ['growth', 4], ['pro', 25], ['custom', 25]]) {
    const t = { id: (await admin.query("INSERT INTO tenants (business_name, plan_code) VALUES ('T', $1) RETURNING id", [plan])).rows[0].id };
    for (let i = 1; i < max; i += 1) await addNumber(t, `${plan}${i}`);
    const last = await Promise.allSettled([addNumber(t, `${plan}x`), addNumber(t, `${plan}y`)]);
    assert.deepEqual(last.map((r) => r.status).sort(), ['fulfilled', 'rejected'], plan);
    assert.equal(last.find((r) => r.status === 'rejected').reason.constraint, 'wa_number_limit');
    assert.equal((await active(t)).length, max);
  }
});

test('moving to a smaller plan cuts nothing off, but no number can be added or switched back on', { skip }, async () => {
  await addNumber(A, '103');
  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [A.id]);
  assert.deepEqual(await active(A), ['101', '102', '103']);
  await receive('103', 'Bonjour');
  assert.equal(sends[0].from, '103');
  assert.equal((await api(A, 'POST', '/whatsapp/number', { phone_number_id: '103', label: 'Dépôt', main: true })).status, 200);
  await assert.rejects(addNumber(A, '104'), limitError);
  await switchOff('103');
  await assert.rejects(admin.query("UPDATE wa_phone_numbers SET is_active = TRUE WHERE phone_number_id = '103'"), limitError);
  assert.deepEqual(await active(A), ['101', '102']);
});

test('the bot and staff answer from the number the customer wrote to; the reply quota is shared', { skip }, async () => {
  await receive('101', 'Bonjour');
  await receive('102', 'Et ma commande ?');
  assert.deepEqual(sends.map((s) => s.from), ['101', '102']);
  assert.match(claude[1].system, /The customer is writing to the one named "Service client"/);
  assert.equal((await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [A.id])).rows[0].ai_replies_used, 2);
  await receive('201', 'Bonjour');
  assert.doesNotMatch(claude[2].system, /several WhatsApp numbers|Ventes/);

  const id = await contactId(A);
  assert.equal((await reply(A, id, 'Ici Paul')).status, 200);
  assert.equal(sends.at(-1).from, '102');
  const thread = (await api(A, 'GET', `/conversations/${id}`)).body;
  assert.deepEqual(thread.messages.map((m) => m.number_id), ['101', '101', '102', '102', '102']);
  assert.equal(thread.conversation.number_id, '102');
  const listed = async (t, number) => (await api(t, 'GET', `/conversations?filter=all&number=${number}`)).body.conversations.length;
  assert.deepEqual([await listed(A, '102'), await listed(A, '101'), await listed(A, '201'), await listed(B, '102')], [1, 0, 0, 0]);

  const sent = sends.length;
  await switchOff('102');
  const refused = await reply(A, id, 'Toujours là ?');
  assert.deepEqual([refused.status, refused.body.error, sends.length], [409, 'number_off', sent]);
});

test('a client never sees, names, uses or fills another client\'s numbers', { skip }, async () => {
  assert.deepEqual((await api(B, 'GET', '/setup')).body.numbers.map((n) => n.phone_number_id), ['201']);
  assert.deepEqual((await api(B, 'GET', '/whatsapp')).body.numbers.map((n) => n.phone_number_id), ['201']);
  assert.equal((await api(B, 'POST', '/whatsapp/number', { phone_number_id: '101', label: 'Volé', main: true })).status, 404);
  const flow = { name: 'Menu', keywords: ['menu'], steps: [{ id: 's1', text: 'Bienvenue', options: [] }], phone_number_id: '101' };
  assert.equal((await api(B, 'POST', '/flows', flow)).body.error, 'flow_number');
  assert.equal((await api(B, 'GET', '/campaigns/qr?phone_number_id=101')).status, 404);
  assert.equal((await numbersApi(B, 'PATCH', '/101', { is_active: false })).status, 404);
  assert.equal((await numbersApi(B, 'POST', '', { phone_number_id: '101', display_phone_number: '+237 6' })).status, 409);
  const rows = (await admin.query('SELECT phone_number_id, label, is_main, is_active FROM wa_phone_numbers WHERE tenant_id = $1 ORDER BY 1', [A.id])).rows;
  assert.deepEqual(rows.map(Object.values), [['101', 'Ventes', false, true], ['102', 'Service client', false, true]]);
  // Without a client set there is nothing to read or change, and the app cannot reach the table itself.
  assert.equal((await pool.query('SELECT * FROM current_tenant_numbers()')).rows.length, 0);
  await assert.rejects(pool.query("SELECT update_current_tenant_number('101', 'x', true)"), /no client set/);
  await assert.rejects(withTenant(pool, A.id, (c) => c.query("UPDATE wa_phone_numbers SET label = 'x'")), /permission denied/);
});

test('names and the main number: one at a time, owner only', { skip }, async () => {
  const state = async () => (await api(A, 'GET', '/whatsapp')).body.numbers.map((n) => [n.phone_number_id, n.label, n.is_main]);
  assert.deepEqual(await state(), [['101', 'Ventes', true], ['102', 'Service client', false]], 'the oldest one until the owner chooses');
  assert.equal((await api(A, 'GET', '/whatsapp')).body.max_numbers, 4);
  assert.equal((await api(A, 'POST', '/whatsapp/number', { phone_number_id: '102', label: ' SAV ', main: true })).status, 200);
  assert.deepEqual(await state(), [['102', 'SAV', true], ['101', 'Ventes', false]]);
  assert.equal((await api(A, 'POST', '/whatsapp/number', { phone_number_id: '101', label: '', main: true })).status, 200);
  assert.deepEqual(await state(), [['101', null, true], ['102', 'SAV', false]]);
  assert.equal((await api(A, 'POST', '/whatsapp/number', { phone_number_id: '101', label: 'x'.repeat(41) })).status, 400);
  const added = await api(A, 'POST', '/staff', { email: `${crypto.randomUUID()}@x.cm`, display_name: 'M', role: 'manager' });
  const manager = (await call(null, 'POST', '/api/inbox/set-password', { token: added.body.invite_path.split('#invite=')[1], password: PASSWORD })).cookie;
  assert.equal((await call(manager, 'POST', '/api/inbox/whatsapp/number', { phone_number_id: '101', label: 'x' })).status, 403);
});

test('a chatbot for one number answers there only, before one for all numbers', { skip }, async () => {
  const flow = (name, extra = {}) => ({ name, keywords: ['menu'], steps: [{ id: 's1', text: name, options: [{ title: 'Prix', next: 's2' }] }, { id: 's2', text: `Prix ${name}`, options: [] }], ...extra });
  assert.equal((await api(A, 'POST', '/flows', flow('Tous'))).status, 201);
  const made = await api(A, 'POST', '/flows', flow('SAV', { phone_number_id: '102' }));
  assert.equal(made.status, 201);
  await receive('101', 'menu');
  await receive('102', 'menu');
  assert.deepEqual(sends.map((s) => [s.from, s.interactive.body.text]), [['101', 'Tous'], ['102', 'SAV']]);
  await receive('101', '1');
  assert.deepEqual([sends[2].from, sends[2].text.body], ['101', 'Prix Tous'], 'the menu open on this number, not the last one sent');
  assert.equal(claude.length, 0);

  await switchOff('102');
  assert.equal((await api(A, 'PUT', `/flows/${made.body.id}`, flow('SAV', { phone_number_id: '102' }))).body.error, 'flow_number');
  assert.equal((await api(A, 'PUT', `/flows/${made.body.id}`, flow('SAV'))).status, 200);
  assert.deepEqual((await api(A, 'GET', '/automation')).body.flows.map((f) => f.phone_number_id), [null, null]);
});

test('a campaign goes out from the chosen number, and stops when that number is switched off', { skip }, async () => {
  await api(A, 'POST', '/contacts/import', { csv: `Nom;Téléphone\nAma;${W1}`, consent: 'Formulaire', confirmed: true });
  const template = (await api(A, 'GET', '/templates')).body.templates[0].id;
  const launch = (extra) => api(A, 'POST', '/campaigns', { template_id: template, variables: {}, name: 'Promo', client_ref: crypto.randomUUID(), ...extra });
  assert.equal((await launch({ phone_number_id: '201' })).status, 400, "another client's number");
  assert.equal((await launch({ phone_number_id: '102' })).status, 201);
  await sender.runOnce();
  assert.deepEqual(sends.map((s) => s.from), ['102']);
  assert.equal((await admin.query("SELECT phone_number_id FROM wa_messages WHERE sender_type = 'campaign'")).rows[0].phone_number_id, '102');

  assert.equal((await launch({ phone_number_id: '102' })).status, 201);
  await switchOff('102');
  await sender.runOnce();
  assert.equal(sends.length, 1);
  const [stopped] = (await api(A, 'GET', '/campaigns')).body.campaigns.filter((c) => c.status !== 'done');
  assert.deepEqual([stopped.status, stopped.pause_reason, stopped.phone_number_id], ['paused', 'number', '102']);
});

test('a follow-up leaves from the number the customer last wrote to, never as text from another one', { skip }, async () => {
  await api(A, 'POST', '/followups', { name: 'Relance', starts_on: 'silence', steps: [{ after_minutes: 120, text: 'Toujours intéressé ?' }] });
  const due = () => admin.query("UPDATE wa_followup_runs SET next_at = NOW() WHERE status = 'waiting'");
  await receive('101', 'Un prix ?');
  await receive('102', 'Un prix ?');
  await receive('102', 'Un prix ?', '237699000002');
  sends = [];
  await admin.query('UPDATE wa_contacts SET last_phone_number_id = $1 WHERE wa_id = $2', ['101', '237699000002']);
  await switchOff('102');
  await due();
  await runner.runOnce();
  assert.deepEqual(sends.map((s) => [s.from, s.to]), [['101', '237699000002']]);
});

test('admin API: add, name and switch numbers off, inside the plan and only with a working token', { skip }, async () => {
  assert.equal((await numbersApi(A, 'GET', '', undefined, {})).status, 401);
  const add = (id, extra = {}) => numbersApi(A, 'POST', '', { phone_number_id: id, display_phone_number: '+237 675 00 00 00', ...extra });
  assert.equal((await add('103', { label: 'Dépôt' })).status, 201);
  assert.equal((await add('103')).status, 409);
  assert.equal((await add('237675000000')).status, 400, 'the phone number instead of its id');
  opens = () => false;
  assert.equal((await add('104')).status, 422);
  opens = () => true;
  assert.equal((await add('104')).status, 201);
  assert.equal((await add('105')).status, 409);
  assert.equal((await numbersApi(A, 'PATCH', '/104', { is_active: false })).body.number.is_active, false);
  assert.equal((await add('105')).status, 201);
  assert.equal((await numbersApi(A, 'PATCH', '/104', { is_active: true })).status, 409);
  const list = (await numbersApi(A, 'GET')).body;
  assert.deepEqual([list.max, list.numbers.filter((n) => n.is_active).length, list.numbers.length], [4, 4, 5]);
  assert.equal((await numbersApi({ id: crypto.randomUUID() }, 'GET')).status, 404);
});
