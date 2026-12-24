// Forms inside WhatsApp, on a real PostgreSQL with a fake Meta. Same setup as automation.pg.test.js.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { createPipeline, parseWebhookPayload } from '../../ingress/pipeline.js';
import { createAutomationRunner } from '../../ingress/automation-runner.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const HOOK = 'https://connect.pabbly.com/workflow/sendwebhookdata/abc';
let admin; let pool; let server; let base; let A; let B; let pipeline; let runner;
let made = []; let flowCalls = []; let problems = []; let sends = []; let claude = []; let events = []; let answer; let meta; let hook;

const accepted = () => json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.hostname === 'api.anthropic.com') { claude.push(body); return json({ content: [{ type: 'text', text: answer }] }); }
  if (u.hostname === 'connect.pabbly.com') { events.push({ body, raw: init.body, headers: init.headers }); return hook(); }
  assert.equal(u.hostname, 'graph.facebook.com');
  if (/\/flows$/.test(u.pathname)) { made.push(body); return json({ id: String(900 + made.length), validation_errors: problems }); }
  if (/\/publish$|\/deprecate$/.test(u.pathname) || init.method === 'DELETE') { flowCalls.push(`${init.method} ${u.pathname.split('/').slice(2).join('/')}`); return json({ success: true }); }
  sends.push(body);
  return meta(body);
};

async function call(cookie, method, path, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw || !body ? body : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}
const api = (t, method, path, body) => call(t.owner, method, `/api/inbox${path}`, body);

async function login(tenantId, email, name) {
  const created = await call(null, 'POST', `/api/admin/tenants/${tenantId}/portal-users`, { email, display_name: name }, { authorization: 'Bearer admin-test' });
  const session = await call(null, 'POST', '/api/inbox/set-password', { token: created.body.invite_path.split('#invite=')[1], password: PASSWORD });
  assert.equal(session.status, 200);
  return { cookie: session.cookie, id: created.body.user.id };
}
async function makeTenant(name) {
  const phone = `pn${name}${crypto.randomInt(1e9)}`;
  const id = (await admin.query("INSERT INTO tenants (business_name, subscription_status, plan_code) VALUES ($1, 'active', 'growth') RETURNING id", [name])).rows[0].id;
  await admin.query('INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, $2)', [id, phone]);
  await admin.query("INSERT INTO tenant_wa_credentials (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id) VALUES ($1, 'k', decode(repeat('00',12),'hex'), '\\x01', decode(repeat('00',16),'hex'), '0123456789ab', $2)", [id, String(1e9 + crypto.randomInt(1e9))]);
  const owner = await login(id, `owner@${phone.toLowerCase()}.cm`, `Owner ${name}`);
  return { id, phone, owner: owner.cookie, ownerId: owner.id };
}
const receive = (t, waId, textBody, extra = {}) => pipeline.processEvent({
  phoneNumberId: t.phone, waId, userId: null, profileName: 'Ama', wamid: `wamid.${crypto.randomUUID()}`, kind: 'text', textBody, ...extra
});
const contact = async (t, waId) => (await admin.query('SELECT * FROM wa_contacts WHERE tenant_id = $1 AND wa_id = $2', [t.id, waId])).rows[0];
const runs = async (t) => (await admin.query('SELECT status, stop_reason, step, sent FROM wa_followup_runs WHERE tenant_id = $1 ORDER BY id', [t.id])).rows;
const due = () => admin.query("UPDATE wa_followup_runs SET next_at = NOW() WHERE status = 'waiting'");
const W1 = '237699000001';
const W2 = '237699000002';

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
  pipeline = createPipeline({ runtimePool: pool, fetchImpl, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const app = express();
  const plans = ['growth', 'pro'];
  const eventHosts = ['pabbly.com'];
  registerInboxRoutes(app, pool, {
    ...pipeline, forms: { getToken: async () => 'tok', sendWhatsAppMessage: pipeline.sendWhatsAppMessage, fetchImpl }, campaigns: { getToken: async () => 'tok', sendWhatsAppMessage: pipeline.sendWhatsAppMessage, fetchImpl, plans, hours: [0, 24] }, automation: { plans, hours: [0, 24], eventHosts }
  });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  runner = createAutomationRunner({ pool, sendWhatsAppMessage: pipeline.sendWhatsAppMessage, plans, fromHour: 0, toHour: 24, eventHosts, fetchImpl });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  made = []; flowCalls = []; problems = []; sends = []; claude = []; events = []; answer = 'Réponse du bot'; meta = accepted; hook = () => json({ ok: true });
  A = await makeTenant('A');
  B = await makeTenant('B');
});
after(async () => { server?.close(); await pool?.end(); await admin?.end(); });


const FORM = { name: 'Devis', intro: 'Remplissez ce formulaire', button: 'Remplir', thanks: 'Merci, à bientôt', fields: [{ type: 'text', label: 'Quartier' }, { type: 'choice', label: 'Produit', options: ['Ciment', 'Fer'] }] };
/** What the customer's phone sends back, through the same parser as a real webhook. */
async function fill(t, waId, token, values, wamid = `wamid.${crypto.randomUUID()}`) {
  const { messages: [evt] } = parseWebhookPayload({ entry: [{ changes: [{ value: { metadata: { phone_number_id: t.phone }, messages: [{
    from: waId, id: wamid, type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: JSON.stringify({ flow_token: token, ...values }) } } }] } }] }] });
  await pipeline.processEvent(evt);
}
const tokenOf = (message) => message.interactive.action.parameters.flow_token;

test('a form is published at Meta, sent by a chatbot, answered once, thanked, and the chatbot goes on', { skip }, async () => {
  const created = await api(A, 'POST', '/forms', FORM);
  assert.equal(created.status, 201);
  assert.equal(JSON.parse(made[0].flow_json).screens[0].id, 'FORM');
  assert.deepEqual(flowCalls, ['POST 901/publish']);
  await api(A, 'POST', '/automation/settings', { share_chats: false, events_url: HOOK });
  assert.equal((await api(A, 'POST', '/flows', { name: 'Menu', keywords: ['devis'], steps: [
    { id: 's1', type: 'form', form_id: created.body.id, next: 's2' }, { id: 's2', text: 'Autre chose ?', options: [] }] })).status, 201);
  await receive(A, W1, 'devis');
  assert.equal(sends[0].interactive.type, 'flow');
  assert.equal(sends[0].interactive.action.parameters.flow_id, '901');
  const wamid = 'wamid.FORM.1';
  await fill(A, W1, tokenOf(sends[0]), { f1: 'Akwa', f2: '0' }, wamid);
  await fill(A, W1, tokenOf(sends[0]), { f1: 'Akwa', f2: '0' }, wamid);
  assert.deepEqual(sends.slice(1).map((m) => m.text.body), ['Merci, à bientôt', 'Autre chose ?']);
  assert.equal(claude.length, 0);
  const { body: { answers } } = await api(A, 'GET', `/forms/${created.body.id}/answers`);
  assert.equal(answers.length, 1);
  assert.deepEqual(answers[0].answers.map((a) => a.value), ['Akwa', 'Ciment']);
  const outbox = (await admin.query("SELECT payload FROM wa_event_outbox WHERE event = 'form_filled'")).rows;
  assert.equal(outbox[0].payload.form, 'Devis');
  const csv = await fetch(`${base}/api/inbox/forms/${created.body.id}/answers.csv`, { headers: { cookie: A.owner } });
  assert.match(await csv.text(), /"Akwa";"Ciment"/);
  const thread = (await admin.query("SELECT content FROM wa_messages WHERE tenant_id = $1 AND message_type = 'form'", [A.id])).rows;
  assert.equal(thread[0].content, '[form] Devis\nQuartier : Akwa\nProduit : Ciment');
});

test("another client's form cannot be seen, sent, answered or removed", { skip }, async () => {
  const { body: { id } } = await api(A, 'POST', '/forms', FORM);
  await fill(B, W1, `form:${id}`, { f1: 'x' });
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM wa_form_answers')).rows[0].n, 0);
  assert.equal(sends.length, 0);
  await receive(B, W2, 'Bonjour');
  const other = (await contact(B, W2)).id;
  assert.equal((await api(B, 'POST', `/conversations/${other}/form`, { form_id: id, client_ref: crypto.randomUUID() })).status, 404);
  for (const [m, p, b] of [['DELETE', `/forms/${id}`], ['POST', `/forms/${id}/active`, { on: false }]]) assert.equal((await api(B, m, p, b)).status, 404);
  assert.deepEqual((await api(B, 'GET', `/forms/${id}/answers`)).body.answers, []);
  assert.deepEqual((await api(B, 'GET', '/forms')).body.forms, []);
});

test('staff send a form from a conversation; a refused form leaves no draft at Meta', { skip }, async () => {
  const { body: { id } } = await api(A, 'POST', '/forms', FORM);
  await receive(A, W1, 'Bonjour');
  const c = (await contact(A, W1)).id;
  sends = [];
  assert.equal((await api(A, 'POST', `/conversations/${c}/form`, { form_id: id, client_ref: crypto.randomUUID() })).body.ok, true);
  assert.equal(tokenOf(sends[0]), `form:${id}`);
  await fill(A, W1, tokenOf(sends[0]), { f1: 'Deido' });
  assert.equal(sends.length, 1, 'a colleague has the chat, so the bot stays quiet');
  assert.equal((await api(A, 'GET', `/forms/${id}/answers`)).body.answers.length, 1);
  problems = [{ error: 'X', message: 'bad form' }]; flowCalls = [];
  const refused = await api(A, 'POST', '/forms', FORM);
  assert.deepEqual([refused.status, refused.body.detail], [502, 'bad form']);
  assert.deepEqual(flowCalls, ['DELETE 902']);
  assert.equal((await api(A, 'GET', '/forms')).body.forms.length, 1);
  assert.equal((await api(A, 'DELETE', `/forms/${id}`)).status, 200);
  assert.equal(flowCalls.at(-1), 'POST 901/deprecate');
});
