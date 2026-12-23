// Documents, chat flows, follow-ups, shared chats and events, on a real PostgreSQL. Same setup as
// inbox.pg.test.js: skipped unless INBOX_TEST_ADMIN_URL points at a throwaway database.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { createAutomationRunner } from '../../ingress/automation-runner.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const HOOK = 'https://connect.pabbly.com/workflow/sendwebhookdata/abc';
let admin; let pool; let server; let base; let A; let B; let pipeline; let runner;
let sends = []; let claude = []; let events = []; let answer; let meta; let hook;

const accepted = () => json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  const body = JSON.parse(init.body);
  if (u.hostname === 'api.anthropic.com') { claude.push(body); return json({ content: [{ type: 'text', text: answer }] }); }
  if (u.hostname === 'connect.pabbly.com') { events.push({ body, raw: init.body, headers: init.headers }); return hook(); }
  assert.equal(u.hostname, 'graph.facebook.com');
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
    ...pipeline, campaigns: { getToken: async () => 'tok', sendWhatsAppMessage: pipeline.sendWhatsAppMessage, fetchImpl, plans, hours: [0, 24] }, automation: { plans, hours: [0, 24], eventHosts }
  });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  runner = createAutomationRunner({ pool, sendWhatsAppMessage: pipeline.sendWhatsAppMessage, plans, fromHour: 0, toHour: 24, eventHosts, fetchImpl });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  sends = []; claude = []; events = []; answer = 'Réponse du bot'; meta = accepted; hook = () => json({ ok: true });
  A = await makeTenant('A');
  B = await makeTenant('B');
});
after(async () => { server?.close(); await pool?.end(); await admin?.end(); });

test('documents reach the AI: all of a short one, only the matching parts of a long one, never another client\'s', { skip }, async () => {
  assert.equal((await api(A, 'POST', '/documents', { name: 'Tarifs', text: 'Inscription : 25 000 FCFA' })).status, 201);
  assert.equal((await api(A, 'POST', '/documents', { name: 'tarifs', text: 'x' })).body.error, 'name_taken');
  await receive(A, W1, 'Bonjour');
  assert.match(claude[0].system, /25 000 FCFA/);
  await receive(B, W1, "Combien coûte l'inscription ?");
  assert.doesNotMatch(claude[1].system, /25 000|documents/);
  const filler = Array.from({ length: 60 }, (_, i) => `Paragraphe ${i} ${'texte sans rapport '.repeat(20)}`).join('\n\n');
  const file = await api(A, 'POST', `/documents/file?name=${encodeURIComponent('Règlement.txt')}`, Buffer.from(`${filler}\n\nLa cantine coûte 15 000 FCFA par mois.\n\n${filler}`));
  assert.equal(file.status, 201);
  await receive(A, W1, 'la cantine coute combien?');
  assert.match(claude[2].system, /15 000 FCFA par mois/);
  assert.ok(claude[2].system.length < 11_000);
  assert.equal((await api(B, 'GET', `/documents/${file.body.id}`)).status, 404);
  assert.equal((await api(B, 'DELETE', `/documents/${file.body.id}`)).status, 404);
  assert.equal((await api(A, 'POST', '/documents/file?name=a.exe', Buffer.from('MZ\0'))).body.error, 'document_type');
  assert.equal((await api(A, 'DELETE', `/documents/${file.body.id}`)).status, 200);
});

test('a menu: keyword, button, typed number, label, then a person; no AI quota is used', { skip }, async () => {
  const label = (await api(A, 'POST', '/labels', { name: 'Intéressé', color: 'green' })).body.id;
  const flow = { name: 'Menu', keywords: ['Bonjour'], steps: [
    { id: 's1', text: 'Bienvenue', options: [{ title: 'Tarifs', next: 's2' }, { title: 'Conseiller', next: 'staff' }, { title: 'Autre', next: 'ai' }] },
    { id: 's2', text: '5 000 FCFA', options: [], label_id: label }] };
  const { body: { id } } = await api(A, 'POST', '/flows', flow);
  await receive(A, W1, 'bonjour !');
  assert.equal(sends[0].interactive.action.buttons.length, 3);
  await receive(A, W1, 'Tarifs', { replyId: sends[0].interactive.action.buttons[0].reply.id });
  assert.equal(sends[1].text.body, '5 000 FCFA');
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM wa_contact_labels WHERE label_id = $1', [label])).rows[0].n, 1);
  assert.equal(claude.length, 0);
  await receive(A, W1, 'Et la livraison ?');
  assert.equal(claude.length, 1);
  assert.match(JSON.stringify(claude[0].messages), /5 000 FCFA/, 'the AI sees what the menu said');
  await receive(A, W1, 'Bonjour');
  await receive(A, W1, '2');
  assert.equal((await contact(A, W1)).bot_paused, true);
  await receive(B, W1, 'Bonjour');
  assert.equal(claude.length, 2, "another client's menu does not apply");
  assert.equal((await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [A.id])).rows[0].ai_replies_used, 1);
  for (const [m, p, b] of [['PUT', `/flows/${id}`, flow], ['DELETE', `/flows/${id}`], ['POST', `/flows/${id}/active`, { on: false }]]) assert.equal((await api(B, m, p, b)).status, 404);
  assert.equal((await api(A, 'POST', `/flows/${id}/active`, { on: false })).status, 200);
  await receive(A, W2, 'Bonjour');
  assert.equal(claude.length, 3);
});

test('ready-made sets arrive switched off', { skip }, async () => {
  assert.equal((await api(A, 'POST', '/flows/set', { business_type: 'hardware' })).status, 201);
  assert.equal((await api(A, 'POST', '/flows/set', { business_type: 'liquor' })).status, 400);
  assert.deepEqual((await api(A, 'GET', '/automation')).body.flows.map((f) => f.is_active), [false, false]);
});

const silence = (steps) => ({ name: 'Relance', starts_on: 'silence', steps });
test('silence follow-up: sent once, restarts while the customer answers, stops after an answer', { skip }, async () => {
  assert.equal((await api(A, 'POST', '/followups', silence([{ after_minutes: 120, text: 'Toujours intéressé ?' }, { after_minutes: 600, text: 'Dernier message' }]))).status, 201);
  await receive(A, W1, 'Un prix ?');
  await receive(A, W1, 'Et la taille ?');
  assert.equal((await runs(A)).length, 1);
  await runner.runOnce();
  assert.equal(sends.length, 2, 'not due yet');
  await due();
  await Promise.all([runner.runOnce(), runner.runOnce()]);
  assert.equal(sends.at(-1).text.body, 'Toujours intéressé ?');
  assert.equal(sends.length, 3);
  assert.deepEqual(await runs(A), [{ status: 'waiting', stop_reason: null, step: 1, sent: 1 }]);
  await receive(A, W1, 'Oui');
  assert.deepEqual((await runs(A)).map((r) => r.stop_reason), ['answered'], 'and no new one for 30 days');
  assert.equal((await runs(B)).length, 0);
});

test('follow-ups respect opt-out, staff, the 24-hour window, consent, plan and unclear sends', { skip }, async () => {
  const add = (body) => api(A, 'POST', '/followups', body);
  assert.equal((await add(silence([{ after_minutes: 24 * 60, text: 'x' }]))).body.error, 'followup_needs_template');
  assert.equal((await add(silence([{ after_minutes: 1, text: 'x' }]))).body.error, 'followup_delay');
  await add(silence([{ after_minutes: 60, text: 'Relance' }]));
  await receive(A, W1, 'Bonjour');
  await admin.query('UPDATE wa_contacts SET bot_paused = TRUE');
  await due();
  await runner.runOnce();
  assert.equal(sends.length, 1, 'staff have the chat');
  await admin.query("UPDATE wa_contacts SET bot_paused = FALSE, last_user_msg_at = NOW() - INTERVAL '25 hours'");
  await due();
  await runner.runOnce();
  assert.equal(sends.length, 1, 'window closed');
  assert.deepEqual((await runs(A)).map((r) => [r.status, r.sent]), [['done', 0]]);

  await receive(A, W2, 'Bonjour');
  meta = () => { throw new TypeError('socket closed'); };
  await due();
  await runner.runOnce();
  await due();
  await runner.runOnce();
  assert.equal(sends.length, 3);
  assert.equal((await runs(A)).at(-1).stop_reason, 'unknown');
  meta = accepted;

  await receive(A, '237699000003', 'Bonjour');
  await receive(A, '237699000003', 'STOP');
  await due();
  await runner.runOnce();
  assert.doesNotMatch(JSON.stringify(sends.slice(3)), /Relance/);

  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [A.id]);
  assert.equal((await add(silence([{ after_minutes: 60, text: 'x' }]))).body.reason, 'plan');
});

test('label follow-up with a template goes only to people who agreed', { skip }, async () => {
  const label = (await api(A, 'POST', '/labels', { name: 'Devis', color: 'blue' })).body.id;
  const other = (await api(B, 'POST', '/labels', { name: 'Devis', color: 'blue' })).body.id;
  const tpl = (await admin.query(`INSERT INTO wa_templates (tenant_id, meta_id, name, language, category, status, components)
    VALUES ($1, '1', 'relance', 'fr', 'MARKETING', 'APPROVED', '[{"type":"BODY","text":"Bonjour {{1}} !"}]') RETURNING id`, [A.id])).rows[0].id;
  const body = { name: 'Devis', starts_on: 'label', label_id: label, steps: [{ after_minutes: 2880, template_id: tpl, variables: { 1: { source: 'name', text: 'client' } } }] };
  assert.equal((await api(A, 'POST', '/followups', { ...body, label_id: other })).status, 404);
  assert.equal((await api(B, 'POST', '/followups', { ...body, label_id: other })).body.error, 'template_not_ready');
  assert.equal((await api(A, 'POST', '/followups', body)).status, 201);
  for (const w of [W1, W2]) {
    await receive(A, w, 'Bonjour');
    await api(A, 'POST', `/conversations/${(await contact(A, w)).id}/labels`, { label_id: label, on: true });
  }
  await api(A, 'POST', `/contacts/${(await contact(A, W1)).id}/consent`, { status: 'opted_in', detail: 'oral' });
  sends = [];
  await due();
  await runner.runOnce();
  assert.deepEqual(sends.map((s) => [s.to, s.template.components[0].parameters[0].text]), [[W1, 'Ama']]);
});

test('shared chats go round the available staff, and back to everyone when nobody opens them', { skip }, async () => {
  const second = await login(A.id, `paul@${A.phone.toLowerCase()}.cm`, 'Paul');
  const third = await login(A.id, `eve@${A.phone.toLowerCase()}.cm`, 'Eve');
  await call(third.cookie, 'POST', `/api/inbox/staff/${third.id}/available`, { on: false });
  await admin.query("UPDATE portal_users SET role = 'agent' WHERE id = $1", [second.id]);
  assert.equal((await call(second.cookie, 'POST', `/api/inbox/staff/${third.id}/available`, { on: true })).status, 403);
  assert.equal((await api(B, 'POST', `/staff/${second.id}/available`, { on: false })).status, 404);
  answer = '[HANDOFF] Un collègue arrive.';
  await receive(A, W1, 'Un humain svp');
  assert.equal((await contact(A, W1)).paused_by_user_id, null, 'off by default');
  await api(A, 'POST', '/automation/settings', { share_chats: true });
  const got = [];
  for (let i = 10; i < 14; i += 1) { await receive(A, `2376990000${i}`, 'Un humain'); got.push((await contact(A, `2376990000${i}`)).paused_by_user_id); }
  assert.equal(new Set(got).size, 2);
  assert.deepEqual(got.slice(0, 2), got.slice(2));
  assert.ok(!got.includes(third.id));
  await receive(B, W1, 'Un humain');
  assert.equal((await contact(B, W1)).paused_by_user_id, null);
  await admin.query("UPDATE wa_contacts SET auto_assigned_at = NOW() - INTERVAL '1 hour' WHERE wa_id IN ('237699000010', '237699000011')");
  await admin.query("UPDATE wa_contacts SET staff_read_at = NOW() WHERE wa_id = '237699000010'");
  await runner.runOnce();
  assert.equal((await contact(A, '237699000010')).paused_by_user_id, got[0]);
  assert.equal((await contact(A, '237699000011')).paused_by_user_id, null);
});

test('a chatbot asks, keeps the answer on that client\'s contact only, and the preview sends nothing', { skip }, async () => {
  const flow = { name: 'Devis', keywords: ['devis'], is_active: false, steps: [
    { id: 's1', type: 'question', text: 'Quel quartier ?', save_as: 'Quartier', next: 's2', x: 300, y: 20 },
    { id: 's2', text: 'Noté : {{Quartier}}.', next: 'staff', x: 600, y: 20 }] };
  const tried = (await api(A, 'POST', '/flows/try', { flow, text: 'Akwa', step: 's1' })).body;
  assert.deepEqual([tried.messages[0].text, tried.save, tried.staff], ['Noté : Akwa.', { field: 'Quartier', value: 'Akwa' }, true]);
  assert.equal((await api(A, 'POST', '/flows/try', { flow: { ...flow, steps: [{ ...flow.steps[0], next: 's9' }] }, text: 'x' })).body.step, 's1');
  assert.equal(sends.length, 0);
  const { body: { id } } = await api(A, 'POST', '/flows', flow);
  assert.deepEqual((await api(A, 'GET', '/automation')).body.flows.map((f) => [f.is_active, f.steps[1].x]), [[false, 600]]);
  await api(A, 'POST', `/flows/${id}/active`, { on: true });
  await receive(B, W1, 'devis');
  sends.length = 0;
  claude.length = 0;
  await receive(A, W1, 'Devis');
  await receive(A, W1, 'Bonabéri');
  assert.deepEqual(sends.slice(0, 2).map((m) => m.text.body), ['Quel quartier ?', 'Noté : Bonabéri.']);
  assert.equal(sends.length, 3, 'then the handover message');
  assert.equal(claude.length, 0);
  assert.deepEqual((await contact(A, W1)).custom_fields, { Quartier: 'Bonabéri' });
  assert.deepEqual((await contact(B, W1)).custom_fields, {});
  assert.equal((await contact(A, W1)).bot_paused, true);
});

test('events go to the client\'s own workflow, signed, retried, and only when set up', { skip }, async () => {
  await receive(A, W1, 'Bonjour');
  await runner.runOnce();
  assert.equal(events.length, 0);
  assert.equal((await api(A, 'POST', '/automation/settings', { share_chats: false, events_url: 'https://example.com/x' })).body.error, 'events_url');
  await api(A, 'POST', '/automation/settings', { share_chats: false, events_url: HOOK });
  answer = '[HANDOFF] Un collègue arrive.';
  hook = () => json({}, 500);
  await receive(B, W2, 'Client de B');
  await receive(A, W2, 'Je veux un humain');
  await runner.runOnce();
  assert.deepEqual(events.map((e) => e.body.event).sort(), ['needs_person', 'new_contact']);
  assert.equal(events.find((e) => e.body.event === 'needs_person').body.last_message, 'Je veux un humain');
  assert.equal(events[0].body.contact.phone, W2);
  const { settings } = (await api(A, 'GET', '/automation')).body;
  assert.equal(settings.events_error, 'HTTP 500');
  assert.equal(events[0].headers['X-WA-Desk-Signature'], `sha256=${crypto.createHmac('sha256', settings.events_secret).update(events[0].raw).digest('hex')}`);
  hook = () => json({});
  await admin.query('UPDATE wa_event_outbox SET next_at = NOW()');
  await runner.runOnce();
  assert.equal(events.length, 4);
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM wa_event_outbox')).rows[0].n, 0);
  assert.equal((await api(A, 'GET', '/automation')).body.settings.events_error, null);
});
