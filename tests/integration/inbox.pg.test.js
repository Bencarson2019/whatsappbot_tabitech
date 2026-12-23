// Runs the inbox API and the pipeline against a real PostgreSQL with all migrations applied. Skipped unless
// INBOX_TEST_ADMIN_URL (a superuser on a throwaway database) is set, e.g.:
//   INBOX_TEST_ADMIN_URL=postgres://postgres@localhost:5432/wb_test node --test tests/integration/inbox.pg.test.js
// It creates a login role wa_inbox_test IN ROLE wa_bot_runtime and connects as it, so RLS and grants are real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { SESSION_COOKIE } from '../../ingress/lib/portal-auth.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
let admin;
let pool;
let server;
let base;
let A;
let B;
let meta; // what the fake WhatsApp API does with the next send
let onClaude; // runs while "Claude" is writing
let sends = [];
const uploads = [];
let uploadAnswer = () => json({ id: 'MEDIA-OUT' });
const customerFile = { data: Buffer.alloc(0), type: 'image/jpeg', lookups: 0 };
let pipeline;
const mails = [];
const mailer = {
  sendResetCode: async (to, code) => { mails.push({ to, code }); },
  sendPasswordChanged: async (to) => { mails.push({ to, changed: true }); }
};

const fetchImpl = async (url, init) => {
  if (String(url).startsWith('https://api.anthropic.com/')) {
    await onClaude?.();
    return json({ content: [{ type: 'text', text: 'Réponse du bot' }] });
  }
  const u = String(url);
  if (u === 'https://lookaside.fbsbx.com/file') return new Response(customerFile.data, { headers: { 'content-type': customerFile.type } });
  assert.match(u, /^https:\/\/graph\.facebook\.com\//);
  if (/\/MEDIA-IN$/.test(new URL(u).pathname)) {
    customerFile.lookups += 1;
    return json({ url: 'https://lookaside.fbsbx.com/file', mime_type: customerFile.type, file_size: customerFile.data.length });
  }
  if (u.endsWith('/media')) {
    uploads.push(init.body);
    return uploadAnswer();
  }
  sends.push({ url: String(url), body: JSON.parse(init.body) });
  return meta();
};
const accepted = () => json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { status: res.status, body: await res.json(), setCookie, cookie: setCookie.split(';')[0] };
}

const tokenOf = (invitePath) => invitePath.split('#invite=')[1];

async function makeTenant(name, phoneNumberId) {
  const id = (await admin.query("INSERT INTO tenants (business_name, subscription_status) VALUES ($1, 'active') RETURNING id", [name])).rows[0].id;
  await admin.query('INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, $2)', [id, phoneNumberId]);
  const created = await call(null, 'POST', `/api/admin/tenants/${id}/portal-users`, { email: `owner@${phoneNumberId}.cm`, display_name: `Owner ${name}` },
    { authorization: 'Bearer admin-test' });
  assert.equal(created.status, 201);
  const session = await call(null, 'POST', '/api/inbox/set-password', { token: tokenOf(created.body.invite_path), password: PASSWORD });
  assert.equal(session.status, 200);
  return { id, phoneNumberId, owner: session.cookie, invite: tokenOf(created.body.invite_path), userId: created.body.user.id };
}

const receive = (tenant, waId, text, extra = {}) => pipeline.processEvent({
  phoneNumberId: tenant.phoneNumberId, waId, userId: null, profileName: `Client ${waId}`, wamid: `wamid.${crypto.randomUUID()}`, kind: 'text', textBody: text, ...extra
});
const contactId = async (tenant, waId) => (await admin.query('SELECT id FROM wa_contacts WHERE tenant_id = $1 AND wa_id = $2', [tenant.id, waId])).rows[0]?.id;
const reply = (cookie, id, text, ref = crypto.randomUUID()) => call(cookie, 'POST', `/api/inbox/conversations/${id}/messages`, { text, client_ref: ref });

before(async () => {
  if (skip) return;
  process.env.ADMIN_API_TOKEN = 'admin-test';
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_inbox_test') THEN
      CREATE ROLE wa_inbox_test LOGIN PASSWORD 'test' IN ROLE wa_bot_runtime; END IF; END $$`);
  const url = new URL(ADMIN_URL);
  url.username = 'wa_inbox_test';
  url.password = 'test';
  pool = new pg.Pool({ connectionString: url.toString() });
  await admin.query('TRUNCATE tenants CASCADE');
  pipeline = createPipeline({ runtimePool: pool, fetchImpl, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const app = express();
  registerInboxRoutes(app, pool, { ...pipeline, mailer, maxStoredBytes: 1000 });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  meta = accepted;
  A = await makeTenant('A', 'pnA');
  B = await makeTenant('B', 'pnB');
});

after(async () => {
  server?.close();
  await pool?.end();
  await admin?.end();
});

test('sign in: cookie flags, wrong password, used invite, missing CSRF header, sign out', { skip }, async () => {
  const ok = await call(null, 'POST', '/api/inbox/login', { email: 'OWNER@pnA.cm', password: PASSWORD });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie.startsWith(`${SESSION_COOKIE}=`));
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(ok.setCookie.includes(flag), flag);
  assert.equal((await call(null, 'POST', '/api/inbox/login', { email: 'owner@pna.cm', password: 'wrong password' })).status, 401);
  assert.equal((await call(null, 'POST', '/api/inbox/login', { email: 'nobody@pna.cm', password: PASSWORD })).status, 401);
  assert.equal((await call(null, 'POST', '/api/inbox/set-password', { token: A.invite, password: PASSWORD })).status, 400);
  assert.equal((await call(ok.cookie, 'POST', '/api/inbox/logout', null, { 'x-wa-inbox': '0' })).status, 403);
  assert.equal((await call(ok.cookie, 'GET', '/api/inbox/me')).body.business_name, 'A');
  assert.equal((await call(ok.cookie, 'POST', '/api/inbox/me/language', { language: 'en' })).status, 200);
  assert.equal((await call(ok.cookie, 'POST', '/api/inbox/me/language', { language: 'xx' })).status, 400);
  assert.equal((await call(A.owner, 'GET', '/api/inbox/me')).body.language, 'en', 'remembered for the person, not the device');
  assert.equal((await call(ok.cookie, 'POST', '/api/inbox/logout')).status, 200);
  assert.equal((await call(ok.cookie, 'GET', '/api/inbox/me')).status, 401);
  assert.equal((await call(null, 'GET', '/api/inbox/conversations')).status, 401);
});

test('ten wrong passwords lock that login, even for the right password; colleagues still get in', { skip }, async () => {
  const login = (email, password) => call(null, 'POST', '/api/inbox/login', { email, password });
  await makeTenant('C', 'pnC');
  // Sent together: the count must hold when guesses arrive at the same moment.
  const guesses = await Promise.all(Array.from({ length: 15 }, () => login('owner@pnc.cm', 'wrong password')));
  assert.equal(guesses.filter((r) => r.status === 401).length, 10);
  assert.equal(guesses.filter((r) => r.status === 429).length, 5);
  assert.equal((await login('OWNER@pnC.cm', PASSWORD)).status, 429);
  assert.equal((await login('owner@pna.cm', PASSWORD)).status, 200);
});

test('two clients cannot see or touch each other', { skip }, async () => {
  await receive(A, '237600000001', 'Bonjour A');
  await receive(B, '237600000002', 'Bonjour B');
  const a = await contactId(A, '237600000001');
  const b = await contactId(B, '237600000002');

  const listA = (await call(A.owner, 'GET', '/api/inbox/conversations')).body;
  assert.deepEqual(listA.conversations.map((c) => c.id), [a]);
  assert.equal((await call(A.owner, 'GET', `/api/inbox/conversations/${b}`)).status, 404);
  for (const action of ['takeover', 'handback', 'read']) {
    assert.equal((await call(A.owner, 'POST', `/api/inbox/conversations/${b}/${action}`)).status, 404, action);
  }
  const before = sends.length;
  assert.equal((await reply(A.owner, b, 'intrus')).status, 404);
  assert.equal(sends.length, before);
  assert.equal((await call(A.owner, 'PATCH', `/api/inbox/staff/${B.userId}`, { is_active: false })).status, 404);
  assert.equal((await call(A.owner, 'POST', `/api/inbox/staff/${B.userId}/invite`)).status, 404);
  assert.deepEqual((await call(A.owner, 'GET', '/api/inbox/staff')).body.staff.map((s) => s.id), [A.userId]);

  // Without a tenant context the runtime role sees nothing, and it can never read password hashes or sessions.
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM portal_users')).rows[0].n, 0);
  await assert.rejects(pool.query('SELECT password_hash FROM portal_users'), /permission denied/);
  await assert.rejects(pool.query('SELECT * FROM portal_sessions'), /permission denied/);
});

test('take over, reply, hand back: the bot is silent only while staff have the conversation', { skip }, async () => {
  const wa = '237600000010';
  await receive(A, wa, 'Bonjour');
  const id = await contactId(A, wa);
  let thread = (await call(A.owner, 'GET', `/api/inbox/conversations/${id}`)).body;
  assert.deepEqual(thread.messages.map((m) => m.sender), ['customer', 'bot']);
  assert.equal(thread.conversation.with_staff, false);

  const ref = crypto.randomUUID();
  const n = sends.length;
  assert.equal((await reply(A.owner, id, 'Bonjour, ici Ama', ref)).body.delivery_status, 'sent');
  assert.equal((await reply(A.owner, id, 'Bonjour, ici Ama', ref)).body.duplicate, true);
  assert.equal(sends.length, n + 1, 'a repeated request sends once');
  assert.match(sends.at(-1).url, /\/pnA\/messages$/);
  assert.equal(sends.at(-1).body.to, wa);

  await receive(A, wa, 'Merci, et le prix ?');
  assert.equal(sends.length, n + 1, 'bot silent during takeover');
  let list = (await call(A.owner, 'GET', '/api/inbox/conversations?filter=needs_person')).body;
  assert.deepEqual(list.conversations.map((c) => c.id), [id]);
  assert.equal(list.conversations[0].taken_over_by, 'Owner A');
  assert.equal(list.counts.needs_person, 1);
  await call(A.owner, 'POST', `/api/inbox/conversations/${id}/read`);
  list = (await call(A.owner, 'GET', '/api/inbox/conversations?filter=needs_person')).body;
  assert.equal(list.conversations.length, 0);

  assert.equal((await call(A.owner, 'POST', `/api/inbox/conversations/${id}/handback`)).body.conversation.with_staff, false);
  await receive(A, wa, 'Allo ?');
  assert.equal(sends.length, n + 2, 'bot answers again');
  thread = (await call(A.owner, 'GET', `/api/inbox/conversations/${id}`)).body;
  assert.deepEqual(thread.messages.map((m) => m.sender), ['customer', 'bot', 'staff', 'customer', 'customer', 'bot']);
  assert.equal(thread.messages[2].staff_name, 'Owner A');
});

test('takeover while Claude is writing: no bot reply, quota refunded', { skip }, async () => {
  const wa = '237600000011';
  const used = async () => (await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [A.id])).rows[0].ai_replies_used;
  const u0 = await used();
  const n = sends.length;
  onClaude = async () => { await call(A.owner, 'POST', `/api/inbox/conversations/${await contactId(A, wa)}/takeover`); };
  await receive(A, wa, 'Urgent');
  onClaude = null;
  assert.equal(sends.length, n);
  assert.equal(await used(), u0);
});

test('failed and unconfirmed sends are shown as such; the 24-hour window is enforced', { skip }, async () => {
  const wa = '237600000012';
  await receive(A, wa, 'Bonjour');
  const id = await contactId(A, wa);
  meta = () => json({ error: {} }, 400);
  assert.equal((await reply(A.owner, id, 'un')).body.delivery_status, 'failed');
  meta = () => { throw new Error('socket hang up'); };
  assert.equal((await reply(A.owner, id, 'deux')).body.delivery_status, 'unknown');
  meta = accepted;
  await admin.query("UPDATE wa_contacts SET last_user_msg_at = NOW() - INTERVAL '25 hours' WHERE id = $1", [id]);
  const n = sends.length;
  const late = await reply(A.owner, id, 'trois');
  assert.deepEqual([late.status, late.body.error], [409, 'window_closed']);
  assert.equal(sends.length, n);
});

test('delivery statuses move forward only and stay inside the client', { skip }, async () => {
  const wa = '237600000013';
  await receive(A, wa, 'Bonjour');
  const id = await contactId(A, wa);
  await reply(A.owner, id, 'suivi');
  const { rows: [m] } = await admin.query("SELECT id, wa_message_id FROM wa_messages WHERE contact_id = $1 AND sender_type = 'staff'", [id]);
  const state = async () => (await admin.query('SELECT delivery_status FROM wa_messages WHERE id = $1', [m.id])).rows[0].delivery_status;
  const status = (s, pn = 'pnA') => pipeline.processStatus({ id: m.wa_message_id, status: s, phoneNumberId: pn, timestamp: '1766500000' });

  assert.equal(await status('read', 'pnB'), false);
  assert.equal(await state(), 'sent');
  assert.equal(await status('read'), true);
  assert.equal(await status('delivered'), true);
  assert.equal(await status('failed'), true);
  assert.equal(await state(), 'read');
  assert.equal(await pipeline.processStatus({ id: 'wamid.nope', status: 'sent', phoneNumberId: 'pnA' }), false);
});

test('photo is stored for staff; a customer without a phone number is one contact and can be answered', { skip }, async () => {
  const n = sends.length;
  await receive(A, '237600000014', '[photo] reçu', { kind: 'other', messageType: 'image' });
  assert.equal(sends.length, n);
  const thread = (await call(A.owner, 'GET', `/api/inbox/conversations/${await contactId(A, '237600000014')}`)).body;
  assert.deepEqual([thread.messages[0].type, thread.messages[0].text], ['image', '[photo] reçu']);

  await receive(A, null, 'Salut', { userId: 'CM.abc1' });
  assert.equal(sends.at(-1).body.recipient, 'CM.abc1');
  await receive(A, '237600000015', 'Encore moi', { userId: 'CM.abc1' });
  await receive(A, null, 'Et encore', { userId: 'CM.abc1' });
  const { rows } = await admin.query('SELECT wa_id FROM wa_contacts WHERE tenant_id = $1 AND wa_user_id = $2', [A.id, 'CM.abc1']);
  assert.deepEqual(rows, [{ wa_id: '237600000015' }]);
  assert.equal(await contactId(B, '237600000015'), undefined);
});

test('staff roles: agents cannot manage logins, managers only agents, switching off ends the session', { skip }, async () => {
  const add = async (cookie, email, role) => call(cookie, 'POST', '/api/inbox/staff', { email, display_name: email.split('@')[0], role });
  const join = async (created) => (await call(null, 'POST', '/api/inbox/set-password', { token: tokenOf(created.body.invite_path), password: PASSWORD })).cookie;
  const manager = await add(A.owner, 'mgr@a.cm', 'manager');
  const agent = await add(A.owner, 'agent@a.cm', 'agent');
  const mgr = await join(manager);
  const agt = await join(agent);
  assert.equal((await add(B.owner, 'agent@a.cm', 'agent')).status, 409);
  assert.equal((await call(agt, 'GET', '/api/inbox/staff')).status, 403);
  assert.equal((await add(agt, 'x@a.cm', 'agent')).status, 403);
  assert.equal((await call(agt, 'GET', '/api/inbox/conversations')).status, 200);
  assert.equal((await add(mgr, 'y@a.cm', 'owner')).status, 403);
  assert.equal((await call(mgr, 'PATCH', `/api/inbox/staff/${A.userId}`, { is_active: false })).status, 403);
  assert.equal((await call(mgr, 'POST', `/api/inbox/staff/${A.userId}/invite`)).status, 403);
  assert.equal((await call(mgr, 'PATCH', `/api/inbox/staff/${agent.body.user.id}`, { role: 'owner' })).status, 403);
  assert.equal((await call(A.owner, 'PATCH', `/api/inbox/staff/${A.userId}`, { is_active: false })).status, 403);
  assert.equal((await call(mgr, 'PATCH', `/api/inbox/staff/${agent.body.user.id}`, { is_active: false })).status, 200);
  assert.equal((await call(agt, 'GET', '/api/inbox/me')).status, 401);
  assert.equal((await call(null, 'POST', '/api/inbox/login', { email: 'agent@a.cm', password: PASSWORD })).status, 401);
});

const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(200, 1)]);
const joinAs = async (tenant, name, role = 'agent') => {
  const created = await call(tenant.owner, 'POST', '/api/inbox/staff', { email: `${name}@team.cm`.toLowerCase(), display_name: name, role });
  assert.equal(created.status, 201);
  const session = await call(null, 'POST', '/api/inbox/set-password', { token: tokenOf(created.body.invite_path), password: PASSWORD });
  return { id: created.body.user.id, cookie: session.cookie };
};

test('assignment: two people cannot answer the same customer without knowing; a leaver frees their chats', { skip }, async () => {
  const wa = '237600000050';
  await receive(A, wa, 'Bonjour');
  const id = await contactId(A, wa);
  const awa = await joinAs(A, 'Awa');
  const paul = await joinAs(A, 'Paul');
  const send = (who, text, seen) => call(who.cookie, 'POST', `/api/inbox/conversations/${id}/messages`, { text, client_ref: crypto.randomUUID(), seen_assignee: seen });
  const list = async (who, filter) => (await call(who.cookie, 'GET', `/api/inbox/conversations?filter=${filter}`)).body;

  // Both see a free conversation and answer at the same moment.
  const n = sends.length;
  const both = await Promise.all([send(awa, 'Ici Awa'), send(paul, 'Ici Paul')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.find((r) => r.status === 409).body.error, 'assigned_elsewhere');
  assert.equal(sends.length, n + 1);

  await call(awa.cookie, 'POST', `/api/inbox/conversations/${id}/assign`, { user_id: paul.id });
  assert.deepEqual((await list(paul, 'mine')).conversations.map((c) => [c.id, c.taken_over_by]), [[id, 'Paul']]);
  assert.equal((await list(paul, 'needs_person')).counts.needs_person >= 1, true, 'Paul is alerted');
  assert.equal((await list(awa, 'needs_person')).conversations.some((c) => c.id === id), false, 'Awa is not');
  assert.equal((await send(awa, 'Je reprends', paul.id)).status, 200, 'allowed once she has seen it is with Paul');
  assert.deepEqual((await list(awa, 'mine')).conversations.map((c) => c.id), [id]);

  assert.equal((await call(awa.cookie, 'POST', `/api/inbox/conversations/${id}/assign`, { user_id: B.userId })).status, 404);
  assert.equal((await call(A.owner, 'PATCH', `/api/inbox/staff/${awa.id}`, { is_active: false })).status, 200);
  const freed = (await call(A.owner, 'GET', `/api/inbox/conversations/${id}`)).body.conversation;
  assert.deepEqual([freed.assigned_to, freed.with_staff, freed.needs_person], [null, true, true]);
  assert.equal((await call(A.owner, 'POST', `/api/inbox/conversations/${id}/assign`, { user_id: awa.id })).status, 404);
});

test('labels, notes and quick replies: roles, filter, and nothing crosses to another client', { skip }, async () => {
  const wa = '237600000051';
  await receive(A, wa, 'Bonjour');
  await receive(B, '237600000052', 'Bonjour');
  const id = await contactId(A, wa);
  const other = await contactId(B, '237600000052');
  const zoe = await joinAs(A, 'Zoe');
  const post = (cookie, path, body) => call(cookie, 'POST', `/api/inbox${path}`, body);

  assert.equal((await post(zoe.cookie, '/labels', { name: 'VIP', color: 'red' })).status, 403);
  const label = (await post(A.owner, '/labels', { name: 'VIP', color: 'red' })).body.id;
  assert.equal((await post(A.owner, '/labels', { name: 'vip', color: 'red' })).body.error, 'name_taken');
  assert.equal((await post(A.owner, '/labels', { name: 'X', color: 'pink' })).status, 400);
  const labelB = (await post(B.owner, '/labels', { name: 'VIP', color: 'blue' })).body.id;
  assert.equal((await post(zoe.cookie, `/conversations/${id}/labels`, { label_id: label, on: true })).status, 200);
  assert.equal((await post(zoe.cookie, `/conversations/${id}/labels`, { label_id: labelB, on: true })).status, 404);
  assert.equal((await post(B.owner, `/conversations/${id}/labels`, { label_id: labelB, on: true })).status, 404);
  const filtered = (await call(zoe.cookie, 'GET', `/api/inbox/conversations?label=${label}`)).body.conversations;
  assert.deepEqual(filtered.map((c) => [c.id, c.label_ids]), [[id, [label]]]);

  assert.equal((await post(A.owner, `/conversations/${id}/notes`, { body: 'Paie toujours en retard' })).status, 201);
  assert.equal((await post(B.owner, `/conversations/${id}/notes`, { body: 'x' })).status, 404);
  assert.equal((await post(zoe.cookie, `/conversations/${id}/notes`, { body: ' ' })).status, 400);
  const [note] = (await call(zoe.cookie, 'GET', `/api/inbox/conversations/${id}`)).body.notes;
  assert.deepEqual([note.body, note.author], ['Paie toujours en retard', 'Owner A']);
  assert.equal((await call(zoe.cookie, 'DELETE', `/api/inbox/notes/${note.id}`)).status, 404, "an agent cannot delete someone else's note");
  assert.equal((await call(B.owner, 'DELETE', `/api/inbox/notes/${note.id}`)).status, 404);
  assert.equal((await call(A.owner, 'DELETE', `/api/inbox/notes/${note.id}`)).status, 200);

  assert.equal((await post(A.owner, '/quick-replies', { shortcut: '/Prix', body: 'Voici nos prix' })).status, 201);
  assert.equal((await post(A.owner, '/quick-replies', { shortcut: 'deux mots', body: 'x' })).status, 400);
  const setup = (await call(zoe.cookie, 'GET', '/api/inbox/setup')).body;
  assert.deepEqual(setup.quick_replies.map((r) => [r.shortcut, r.body]), [['prix', 'Voici nos prix']]);
  assert.equal(setup.team.some((p) => p.display_name === 'Zoe'), true);
  const setupB = (await call(B.owner, 'GET', '/api/inbox/setup')).body;
  assert.deepEqual([setupB.labels.map((l) => l.id), setupB.quick_replies], [[labelB], []]);

  assert.equal((await call(B.owner, 'DELETE', `/api/inbox/labels/${label}`)).status, 404);
  assert.equal((await call(A.owner, 'DELETE', `/api/inbox/labels/${label}`)).status, 200);
  assert.deepEqual((await call(A.owner, 'GET', `/api/inbox/conversations/${id}`)).body.conversation.label_ids, []);
  assert.equal((await call(B.owner, 'GET', `/api/inbox/conversations/${other}`)).status, 200);
});

test('files: customer photo opened, saved once and private; staff photo and PDF sent; wrong files refused', { skip }, async () => {
  const wa = '237600000053';
  const open = (cookie, messageId, headers = {}) => fetch(`${base}/api/inbox/messages/${messageId}/file`, { headers: { cookie, ...headers } });
  Object.assign(customerFile, { data: JPEG, type: 'image/jpeg', lookups: 0 });
  await receive(A, wa, '[photo] reçu', { kind: 'other', messageType: 'image', metadata: { media_id: 'MEDIA-IN', mime_type: 'image/jpeg' } });
  const id = await contactId(A, wa);
  const thread = async () => (await call(A.owner, 'GET', `/api/inbox/conversations/${id}`)).body.messages;
  const [photo] = await thread();
  assert.deepEqual([photo.file, photo.mime_type], ['ready', 'image/jpeg']);
  assert.equal((await open(B.owner, photo.id)).status, 404);
  assert.equal((await fetch(`${base}/api/inbox/messages/${photo.id}/file`)).status, 401);
  for (let i = 0; i < 2; i += 1) {
    const res = await open(A.owner, photo.id);
    assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('cache-control')], [200, 'image/jpeg', 'no-store']);
    assert.match(res.headers.get('content-security-policy'), /sandbox/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPEG);
  }
  assert.equal(customerFile.lookups, 1, 'the second view comes from our copy');
  const part = await open(A.owner, photo.id, { range: 'bytes=0-3' });
  assert.deepEqual([part.status, part.headers.get('content-range'), (await part.arrayBuffer()).byteLength], [206, `bytes 0-3/${JPEG.length}`, 4]);
  await admin.query("UPDATE wa_messages SET created_at = NOW() - INTERVAL '8 days' WHERE id = $1", [photo.id]);
  assert.equal((await thread())[0].file, 'ready', 'our copy outlives the one at Meta');

  const send = (body, name, headers = {}) => fetch(`${base}/api/inbox/conversations/${id}/files`, {
    method: 'POST', body,
    headers: { cookie: A.owner, 'x-wa-inbox': '1', 'x-client-ref': crypto.randomUUID(), 'x-file-name': encodeURIComponent(name), ...headers }
  });
  assert.equal((await send(JPEG, 'été.jpg', { 'x-caption': encodeURIComponent('Le modèle bleu') })).status, 200);
  assert.deepEqual(sends.at(-1).body.image, { id: 'MEDIA-OUT', caption: 'Le modèle bleu' });
  assert.equal(uploads.at(-1).get('type'), 'image/jpeg');
  assert.equal((await send(Buffer.from('%PDF-1.7 test'), '../facture.pdf')).status, 200);
  assert.deepEqual(sends.at(-1).body.document, { id: 'MEDIA-OUT', filename: 'facture.pdf' });
  const [, sentPhoto, sentPdf] = await thread();
  assert.deepEqual([sentPhoto.text, sentPhoto.type, sentPhoto.delivery_status, sentPdf.text], ['[photo] Le modèle bleu', 'image', 'sent', '[document] facture.pdf']);
  assert.match((await open(A.owner, sentPdf.id)).headers.get('content-disposition'), /^attachment; filename\*=UTF-8''facture\.pdf$/);

  const n = sends.length;
  assert.equal((await send(Buffer.from('<html><script>'), 'photo.jpg')).status, 415);
  assert.equal((await send(Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]), 'grande.jpg')).status, 413);
  assert.equal((await send(Buffer.alloc(17 * 1024 * 1024), 'x.pdf')).status, 413);
  uploadAnswer = () => json({ error: {} }, 500);
  assert.equal((await (await send(JPEG, 'a.jpg')).json()).delivery_status, 'failed', 'never sent, so not "unknown"');
  uploadAnswer = () => json({ id: 'MEDIA-OUT' });
  assert.equal(sends.length, n);

  // 1000 bytes is this test's storage limit: files past it still go out, and are simply not kept.
  assert.equal((await (await send(Buffer.concat([JPEG, Buffer.alloc(700)]), 'b.jpg')).json()).delivery_status, 'sent');
  assert.equal((await thread()).at(-1).file, null);

  // Nightly clean-up role: deleting a message deletes its file.
  const c = await admin.connect();
  await c.query('SET ROLE wa_maintenance');
  await c.query('DELETE FROM wa_messages WHERE id = $1', [photo.id]);
  await c.query('RESET ROLE');
  c.release();
  assert.equal((await admin.query('SELECT 1 FROM wa_message_media WHERE message_id = $1', [photo.id])).rowCount, 0);
});

test('forgot password: code by email, one use, five tries, other sessions end, unknown emails look the same', { skip }, async () => {
  const forgot = async (email) => {
    const r = await call(null, 'POST', '/api/inbox/forgot-password', { email });
    assert.deepEqual([r.status, Object.keys(r.body)], [200, ['ok', 'request_id']]);
    await new Promise((resolve) => { setTimeout(resolve, 60); }); // the email goes out after the answer
    return r.body.request_id;
  };
  const reset = (requestId, code, password = 'another long password') => call(null, 'POST', '/api/inbox/reset-password', { request_id: requestId, code, password });
  mails.length = 0;
  await forgot('nobody@nowhere.cm');
  assert.equal(mails.length, 0);

  const first = await forgot('owner@pnb.cm');
  assert.equal(mails[0].to, 'owner@pnb.cm');
  assert.match(mails[0].code, /^\d{6}$/);
  const wrong = mails[0].code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await reset(first, wrong)).body.error, 'bad_code');
  assert.equal((await reset(first, mails[0].code)).status, 400, 'locked after five wrong tries');

  const second = await forgot('owner@pnb.cm');
  assert.equal((await reset(first, mails[1].code)).status, 400, 'a code works only for the request it was sent for');
  assert.equal((await reset(second, mails[1].code, 'short')).body.error, 'bad_password');
  assert.equal((await call(B.owner, 'GET', '/api/inbox/me')).status, 200);
  const done = await reset(second, mails[1].code);
  assert.equal(done.status, 200);
  assert.equal((await call(done.cookie, 'GET', '/api/inbox/me')).body.business_name, 'B');
  assert.equal((await call(B.owner, 'GET', '/api/inbox/me')).status, 401, 'older sessions end');
  assert.equal((await reset(second, mails[1].code)).status, 400, 'one use');
  assert.equal((await call(null, 'POST', '/api/inbox/login', { email: 'owner@pnb.cm', password: PASSWORD })).status, 401);
  B.owner = done.cookie;
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  assert.deepEqual(mails[2], { to: 'owner@pnb.cm', changed: true });

  const third = await forgot('owner@pnb.cm');
  await admin.query("UPDATE portal_password_resets SET expires_at = NOW() - INTERVAL '1 second' WHERE attempts = 0");
  assert.equal((await reset(third, mails[3].code)).status, 400, 'expired');
  const n = mails.length;
  await forgot('owner@pnb.cm');
  assert.equal(mails.length, n, 'three codes an hour');
  await assert.rejects(pool.query('SELECT * FROM portal_password_resets'), /permission denied/);
});

test('list: paging covers everything once, search by name and phone treats wildcards as text', { skip }, async () => {
  for (let i = 0; i < 35; i += 1) await receive(B, `2376500000${String(i).padStart(2, '0')}`, `m${i}`, { kind: 'other' });
  const total = (await admin.query('SELECT count(*)::int AS n FROM wa_contacts WHERE tenant_id = $1', [B.id])).rows[0].n;
  assert.ok(total > 35);
  const seen = [];
  let next = '';
  do {
    const { body } = await call(B.owner, 'GET', `/api/inbox/conversations${next ? `?before=${encodeURIComponent(next)}` : ''}`);
    seen.push(...body.conversations.map((c) => c.id));
    next = body.next;
  } while (next);
  assert.equal(seen.length, total);
  assert.equal(new Set(seen).size, total);
  const find = async (q) => (await call(B.owner, 'GET', `/api/inbox/conversations?q=${encodeURIComponent(q)}`)).body.conversations.length;
  assert.equal(await find('+237 650 000 007'), 1);
  assert.equal(await find('%'), 0);
  assert.equal(await find('Client 23765000000'), 10);
  assert.equal((await call(B.owner, 'GET', '/api/inbox/conversations?before=junk')).status, 400);
});
