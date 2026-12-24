// Starts the real server against a real PostgreSQL (fake Claude and Meta). Skipped unless DLQ_TEST_ADMIN_URL is set.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';
const PORT = 38471;
const base = `http://127.0.0.1:${PORT}`;
const path = (p) => fileURLToPath(new URL(p, import.meta.url));
let admin;
let child;
let output = '';

const waitFor = async (text) => {
  for (let i = 0; i < 100; i += 1) {
    if (output.includes(text)) return;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  throw new Error(`server never printed "${text}":\n${output}`);
};

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
  const id = (await admin.query("INSERT INTO tenants (business_name) VALUES ('E2E') RETURNING id")).rows[0].id;
  await admin.query("INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, 'e2e-pn', '+237')", [id]);
  child = spawn(process.execPath, ['--import', path('./fake-apis.mjs'), path('../../ingress/server.js')], {
    env: { PATH: process.env.PATH, PORT: String(PORT), DATABASE_URL: ADMIN_URL, META_APP_SECRET: 's', WHATSAPP_TOKEN: 't', ANTHROPIC_API_KEY: 'k', ADMIN_API_TOKEN: 'a',
      META_APP_ID: '111222333', META_SIGNUP_CONFIG_ID: '444555666', WA_TOKEN_KEYS: `k1:${crypto.randomBytes(32).toString('base64')}` }
  });
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  await waitFor('Listening');
});
after(async () => {
  child?.kill('SIGKILL');
  await admin?.end();
});

const post = (body) => fetch(`${base}/webhooks/whatsapp`, {
  method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', 's').update(body).digest('hex')}` }
});
const message = (id) => JSON.stringify({ entry: [{ changes: [{ value: {
  metadata: { phone_number_id: 'e2e-pn' }, messages: [{ from: '237600000001', id, type: 'text', text: { body: 'Bonjour' } }]
} }] }] });

test('malformed requests get a short JSON answer without internals', { skip }, async () => {
  for (const res of [
    await fetch(`${base}/api/portal/contacts/%E0%A4%A/resume`, { method: 'POST' }),
    await fetch(`${base}/api/portal/contacts/x/resume`, { method: 'POST', body: '{bad', headers: { 'content-type': 'application/json', authorization: 'Bearer a' } })
  ]) {
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Bad request' });
  }
});

test("only the connect page may run Meta's script", { skip }, async () => {
  const csp = async (page) => (await fetch(`${base}${page}`)).headers.get('content-security-policy');
  for (const page of ['/connect', '/connect.html']) assert.match(await csp(page), /script-src 'self' https:\/\/connect\.facebook\.net;/);
  for (const page of ['/', '/inbox', '/campaigns', '/automation', '/builder', '/portal', '/onboarding', '/api/inbox/options']) assert.doesNotMatch(await csp(page), /facebook/, page);
  assert.doesNotMatch(await csp('/connect'), /unsafe/);
});

test("the website button can be loaded by other sites and kept for a day", { skip }, async () => {
  const res = await fetch(`${base}/chat-button.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
});

test('the server survives losing its database connections', { skip }, async () => {
  await post(message('wamid.E2E1'));
  await waitFor('FAKE_CLAUDE_CALLED');
  await new Promise((r) => { setTimeout(r, 2500); });
  await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'").catch(() => {});
  await waitFor('idle database connection lost');
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('a restart finishes the reply in progress', { skip }, async () => {
  output = '';
  assert.equal((await post(message('wamid.E2E2'))).status, 200);
  await waitFor('FAKE_CLAUDE_CALLED');
  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, output);
  const { rows } = await admin.query("SELECT count(*)::int AS n FROM wa_messages WHERE role = 'assistant'");
  assert.equal(rows[0].n, 2);
});
