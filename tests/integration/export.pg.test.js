// Chat export and the AI template writer on a real PostgreSQL, with two clients. Same setup as inbox.pg.test.js:
// skipped unless INBOX_TEST_ADMIN_URL points at a throwaway database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { strFromU8, unzipSync } from 'fflate';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const DRAFT = { name: 'promo', category: 'MARKETING', body: 'Bonjour {{1}}, promo.', footer: '', examples: ['Ama'] };
let admin; let pool; let server; let base; let A; let B; let asked = []; let answer;

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const file = /spreadsheetml/.test(res.headers.get('content-type') ?? '');
  return { status: res.status, body: file ? Buffer.from(await res.arrayBuffer()) : await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}
async function signIn(invitePath) {
  const session = await call(null, 'POST', '/api/inbox/set-password', { token: invitePath.split('#invite=')[1], password: PASSWORD });
  assert.equal(session.status, 200);
  return session.cookie;
}
async function makeTenant(name, phone) {
  const id = (await admin.query("INSERT INTO tenants (business_name, subscription_status, plan_code, monthly_ai_reply_quota) VALUES ($1, 'active', 'growth', 2) RETURNING id", [name])).rows[0].id;
  await admin.query('INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, $2)', [id, phone]);
  await admin.query("INSERT INTO tenant_wa_credentials (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id) VALUES ($1, 'k', decode(repeat('00',12),'hex'), '\\x01', decode(repeat('00',16),'hex'), '0123456789ab', $2)", [id, phone.replace(/\D/g, '').padStart(10, '1')]);
  const created = await call(null, 'POST', `/api/admin/tenants/${id}/portal-users`, { email: `owner@${phone}.cm`, display_name: name }, { authorization: 'Bearer admin-test' });
  return { id, owner: await signIn(created.body.invite_path) };
}
async function chat(t, waId, name, messages) {
  const id = (await admin.query('INSERT INTO wa_contacts (tenant_id, wa_id, profile_name) VALUES ($1, $2, $3) RETURNING id', [t.id, waId, name])).rows[0].id;
  for (const m of messages) {
    await admin.query(`INSERT INTO wa_messages (tenant_id, contact_id, role, sender_type, message_type, content, delivery_status, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [t.id, id, m.from === 'customer' ? 'user' : 'assistant', m.from, m.type ?? 'text', m.text, m.status ?? null, m.at]);
  }
  return id;
}
/** The rows of an exported file, without the headings. */
const rowsOf = (file) => [...strFromU8(unzipSync(file)['xl/worksheets/sheet1.xml']).matchAll(/<row>(.*?)<\/row>/gs)].slice(1)
  .map(([, r]) => [...r.matchAll(/<c\/>|<c t="inlineStr"><is><t[^>]*>(.*?)<\/t>/gs)].map((c) => c[1] ?? ''));
const get = (cookie, query = '') => call(cookie, 'GET', `/api/inbox/export${query}`);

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
  const app = express();
  registerInboxRoutes(app, pool, {
    campaigns: { getToken: async () => 'tok', plans: ['growth'], hours: [0, 24], writeTemplate: async (input) => { asked.push(input); return answer(); } }
  });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  A = await makeTenant('A', `pnA${crypto.randomInt(1e9)}`);
  B = await makeTenant('B', `pnB${crypto.randomInt(1e9)}`);
});
after(async () => { server?.close(); await pool?.end(); await admin?.end(); });

test('export: own conversations only, whole or one, by period in Cameroon time', { skip }, async () => {
  assert.deepEqual([(await get(A.owner)).status, (await get(A.owner)).body.error], [404, 'export_empty']);
  const ama = await chat(A, '237675000001', 'Ama', [
    { from: 'customer', text: 'Bonjour', at: '2026-12-01T22:59:00Z' }, // 23:59 on the 1st in Cameroon
    { from: 'bot', text: 'Bienvenue', status: 'read', at: '2026-12-01T23:00:00Z' }, // 00:00 on the 2nd
    { from: 'customer', type: 'image', text: '[photo] ma commande', at: '2026-12-02T10:00:00Z' }]);
  await chat(A, '237675000002', 'Paul', [{ from: 'customer', text: 'Prix ?', at: '2026-12-03T10:00:00Z' }]);
  const secret = await chat(B, '237675000001', 'Ama', [{ from: 'customer', text: 'SECRET', at: '2026-12-02T10:00:00Z' }]);

  assert.deepEqual(rowsOf((await get(A.owner)).body), [
    ['Paul', '+237675000002', '2026-12-03 11:00', 'Client', '', 'Texte', 'Prix ?', ''],
    ['Ama', '+237675000001', '2026-12-01 23:59', 'Client', '', 'Texte', 'Bonjour', ''],
    ['Ama', '+237675000001', '2026-12-02 00:00', 'Bot', '', 'Texte', 'Bienvenue', 'Lu'],
    ['Ama', '+237675000001', '2026-12-02 11:00', 'Client', '', 'Photo', 'ma commande', '']]);
  assert.equal(rowsOf((await get(A.owner, `?contact=${ama}`)).body).length, 3);
  assert.deepEqual(rowsOf((await get(A.owner, '?from=2026-12-02&to=2026-12-02')).body).map((r) => r[6]), ['Bienvenue', 'ma commande']);
  assert.deepEqual(rowsOf((await get(B.owner)).body).map((r) => r[6]), ['SECRET']);
  assert.equal((await get(A.owner, `?contact=${secret}`)).status, 404, "another client's conversation does not exist");
  await call(B.owner, 'POST', '/api/inbox/me/language', { language: 'en' });
  assert.equal(rowsOf((await get(B.owner)).body)[0][3], 'Customer');
  for (const q of ['?from=2026-02-31', '?from=x', '?contact=1', '?from=2026-12-03&to=2026-12-02', '?from=2026-12-01&from=2026-12-02']) assert.equal((await get(B.owner, q)).status, 400, q);
});

test('export: a client with several numbers sees which one each message went through', { skip }, async () => {
  const C = await makeTenant('C', 'pnC1');
  await admin.query("INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number, label) VALUES ($1, 'pnC2', '+237 2', 'Ventes')", [C.id]);
  const at = '2026-12-01T10:00:00Z';
  await chat(C, '237675000003', 'Eva', [{ from: 'customer', text: 'un', at }, { from: 'customer', text: 'deux', at }, { from: 'customer', text: 'ancien', at }]);
  await admin.query("UPDATE wa_messages SET phone_number_id = CASE content WHEN 'un' THEN 'pnC1' WHEN 'deux' THEN 'pnC2' END WHERE tenant_id = $1", [C.id]);
  assert.deepEqual(rowsOf((await get(C.owner)).body).map((r) => [r[6], r[8]]), [['un', 'pnC1'], ['deux', 'Ventes · +237 2'], ['ancien', '']]);
});

test('export: not for agents or visitors', { skip }, async () => {
  assert.equal((await get(null)).status, 401);
  const { body } = await call(A.owner, 'POST', '/api/inbox/staff', { email: 'agent@a.cm', display_name: 'Agent', role: 'agent' });
  const agent = await signIn(body.invite_path);
  assert.equal((await get(agent)).status, 403);
  assert.equal((await call(agent, 'POST', '/api/inbox/templates/draft', { description: 'x', language: 'fr' })).status, 403);
});

test('template drafts: one AI reply each from the own quota, given back when nothing was written', { skip }, async () => {
  const draft = (t, extra = {}) => call(t.owner, 'POST', '/api/inbox/templates/draft', { description: 'Promo pagnes', language: 'fr', ...extra });
  const used = async (t) => (await admin.query('SELECT ai_replies_used AS n FROM tenants WHERE id = $1', [t.id])).rows[0].n;
  answer = () => DRAFT;
  assert.deepEqual((await draft(A)).body, DRAFT);
  assert.deepEqual(asked, [{ description: 'Promo pagnes', language: 'fr', businessName: 'A' }]);
  answer = () => ({ refused: true });
  assert.deepEqual([(await draft(A)).body.error, await used(A)], ['draft_refused', 1]);
  answer = () => { throw new Error('down'); };
  assert.deepEqual([(await draft(A)).body.error, await used(A)], ['draft_failed', 1]);
  answer = () => DRAFT;
  assert.equal((await draft(A)).status, 200);
  assert.deepEqual([(await draft(A)).body.error, await used(A), await used(B)], ['no_quota', 2, 0]);
  for (const extra of [{ language: 'de' }, { description: ' ' }, { description: 'x'.repeat(601) }]) assert.equal((await draft(B, extra)).status, 400);
  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [B.id]);
  assert.equal((await draft(B)).body.reason, 'plan');
});
