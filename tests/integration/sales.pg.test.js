// Catalogue orders and payment links, on a real PostgreSQL with a fake Meta and a fake Tranzak. Same setup as automation.pg.test.js.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { createPipeline, parseWebhookPayload } from '../../ingress/pipeline.js';
import { createPaymentRunner, createPayments } from '../../ingress/lib/orders.js';
import { parseKeyRing } from '../../ingress/lib/wa-tokens.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const HOOK = 'https://connect.pabbly.com/workflow/sendwebhookdata/abc';
let payments; let tranzak; let paid;
let admin; let pool; let server; let base; let A; let B; let pipeline; let runner;
let made = []; let flowCalls = []; let problems = []; let sends = []; let claude = []; let events = []; let answer; let meta; let hook;

const accepted = () => json({ messages: [{ id: `wamid.OUT.${crypto.randomUUID()}` }] });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.hostname.endsWith('tranzak.me')) {
    if (u.pathname === '/auth/token') return json({ success: true, data: { token: 'tz', expiresIn: 3600 } });
    if (u.pathname.endsWith('/request/create')) {
      if (tranzak.refuse) return json({ success: false, errorMsg: 'bad keys' });
      tranzak.made.push({ ...body, app: init.headers['X-App-ID'] });
      return json({ success: true, data: { requestId: `REQ${tranzak.made.length}00`, links: { paymentAuthUrl: `https://pay.tranzak.me/${tranzak.made.length}` } } });
    }
    const n = Number(u.searchParams.get('requestId').slice(3, -2));
    const asked = tranzak.made[n - 1];
    return json({ success: true, data: { requestId: u.searchParams.get('requestId'), status: paid.status, amount: paid.amount ?? asked.amount, currencyCode: 'XAF', mchTransactionRef: asked.mchTransactionRef } });
  }
  if (u.pathname.endsWith('/products')) return json({ data: [{ retailer_id: 'CIM', name: 'Ciment 50 kg' }] });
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
  const keyRing = parseKeyRing(`k1:${Buffer.alloc(32, 7).toString('base64')}`);
  payments = createPayments({ pool, keyRing, publicBaseUrl: 'https://bot.example', fetchImpl });
  pipeline = createPipeline({ runtimePool: pool, payments, fetchImpl, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const app = express();
  const plans = ['growth', 'pro'];
  const eventHosts = ['pabbly.com'];
  registerInboxRoutes(app, pool, {
    ...pipeline, sales: { pool, payments, keyRing, sendWhatsAppMessage: pipeline.sendWhatsAppMessage }, automation: { plans, hours: [0, 24], eventHosts }
  });
  registerInboxAdminRoutes(app, pool, { limiter: (_req, _res, next) => next() });
  runner = createPaymentRunner({ pool, payments, sendWhatsAppMessage: pipeline.sendWhatsAppMessage });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  tranzak = { made: [] }; paid = { status: 'PENDING' };
  made = []; flowCalls = []; problems = []; sends = []; claude = []; events = []; answer = 'Réponse du bot'; meta = accepted; hook = () => json({ ok: true });
  A = await makeTenant('A');
  B = await makeTenant('B');
});
after(async () => { server?.close(); await pool?.end(); await admin?.end(); });


const TRANZAK = { catalogue_on: true, provider: 'tranzak', app_id: 'appA', app_key: 'secret-key-A' };
/** An order as Meta delivers it, through the same parser as a real webhook. */
async function order(t, waId, wamid = `wamid.${crypto.randomUUID()}`, price = 5000) {
  const { messages: [evt] } = parseWebhookPayload({ entry: [{ changes: [{ value: { metadata: { phone_number_id: t.phone }, messages: [{
    from: waId, id: wamid, type: 'order', order: { catalog_id: '123456789', text: 'Livrez demain', product_items: [{ product_retailer_id: 'CIM', quantity: 3, item_price: price, currency: 'XAF' }] } }] } }] }] });
  await pipeline.processEvent(evt);
}
const orders = async (t) => (await api(t, 'GET', '/sales')).body.orders;
const checkNow = async () => { await admin.query('UPDATE wa_orders SET next_check_at = NOW() WHERE next_check_at IS NOT NULL'); return runner.runOnce(); };

test('an order gets a payment link once, and is marked paid only when Tranzak says so', { skip }, async () => {
  await api(A, 'POST', '/automation/settings', { share_chats: false, events_url: HOOK });
  assert.equal((await api(A, 'PUT', '/sales/settings', TRANZAK)).status, 200);
  const settings = (await api(A, 'GET', '/sales')).body.settings;
  assert.deepEqual([settings.has_key, JSON.stringify(settings).includes('secret-key-A')], [true, false]);

  await order(A, W1, 'wamid.ORDER.1');
  await order(A, W1, 'wamid.ORDER.1');
  assert.equal(tranzak.made.length, 1);
  assert.deepEqual([tranzak.made[0].amount, tranzak.made[0].app, tranzak.made[0].returnUrl], [15000, 'appA', 'https://bot.example/paid']);
  assert.equal(sends.length, 1);
  assert.match(sends[0].text.body, /3 × Ciment 50 kg : 15 000 FCFA[\s\S]*https:\/\/pay\.tranzak\.me\/1/);
  assert.equal(claude.length, 0);
  let [o] = await orders(A);
  assert.deepEqual([o.status, o.amount, o.note], ['awaiting_payment', 15000, 'Livrez demain']);

  await checkNow();
  assert.equal((await orders(A))[0].status, 'awaiting_payment');
  paid = { status: 'SUCCESSFUL', amount: 100 };
  await checkNow();
  assert.equal((await orders(A))[0].status, 'awaiting_payment', 'less than the total is not paid');
  paid = { status: 'SUCCESSFUL' };
  await checkNow();
  await checkNow();
  [o] = await orders(A);
  assert.equal(o.status, 'paid');
  assert.equal(sends.length, 2);
  assert.match(sends[1].text.body, /Payment received/);
  const outbox = (await admin.query("SELECT event FROM wa_event_outbox WHERE event LIKE 'order%' ORDER BY created_at")).rows.map((r) => r.event);
  assert.deepEqual(outbox, ['order_new', 'order_paid']);
});

test('without online payment the instructions go out; a colleague marks the order paid', { skip }, async () => {
  assert.equal((await api(A, 'PUT', '/sales/settings', { catalogue_on: true, provider: 'manual', instructions: 'MoMo 677 00 00 00' })).status, 200);
  await order(A, W1);
  assert.match(sends[0].text.body, /MoMo 677 00 00 00/);
  const [o] = await orders(A);
  assert.equal(o.status, 'new');
  assert.equal((await api(A, 'POST', `/orders/${o.id}/paid`)).status, 200);
  assert.equal((await api(A, 'POST', `/orders/${o.id}/paid`)).status, 404);
  assert.equal((await api(A, 'POST', `/orders/${o.id}/cancel`)).status, 404);
  assert.equal(sends.length, 2);
});

test('staff send the catalogue and a payment request; a refused link sends nothing', { skip }, async () => {
  await receive(A, W1, 'Bonjour');
  const c = (await contact(A, W1)).id;
  assert.equal((await api(A, 'POST', `/conversations/${c}/catalogue`, { client_ref: crypto.randomUUID() })).status, 404);
  await api(A, 'PUT', '/sales/settings', TRANZAK);
  sends = [];
  assert.equal((await api(A, 'POST', `/conversations/${c}/catalogue`, { client_ref: crypto.randomUUID() })).body.ok, true);
  assert.equal(sends[0].interactive.type, 'catalog_message');
  const ref = crypto.randomUUID();
  for (let i = 0; i < 2; i += 1) await api(A, 'POST', `/conversations/${c}/payment`, { amount: 2500, description: 'Livraison', client_ref: ref });
  assert.equal(tranzak.made.length, 1);
  assert.match(sends[1].text.body, /2 500 FCFA[\s\S]*pay\.tranzak\.me/);
  tranzak.refuse = true;
  const failed = await api(A, 'POST', `/conversations/${c}/payment`, { amount: 2500, description: 'Encore', client_ref: crypto.randomUUID() });
  assert.equal(failed.body.delivery_status, 'failed');
  assert.equal(sends.length, 2);
  assert.deepEqual((await orders(A)).map((o) => o.status), ['cancelled', 'awaiting_payment']);
});

test("a chatbot can send the catalogue; another client's orders and keys stay out of reach", { skip }, async () => {
  await api(A, 'PUT', '/sales/settings', TRANZAK);
  assert.equal((await api(A, 'POST', '/flows', { name: 'Menu', keywords: ['prix'], steps: [{ id: 's1', type: 'catalogue', text: 'Nos produits', next: 'ai' }] })).status, 201);
  await receive(A, W2, 'prix');
  assert.equal(sends[0].interactive.type, 'catalog_message');
  await order(A, W1);
  const [o] = await orders(A);
  assert.deepEqual((await orders(B)), []);
  for (const path of ['paid', 'cancel']) assert.equal((await api(B, 'POST', `/orders/${o.id}/${path}`)).status, 404);
  assert.equal((await api(B, 'POST', `/orders/${o.id}/send`, { client_ref: crypto.randomUUID() })).status, 404);
  assert.equal((await api(B, 'POST', `/conversations/${o.contact_id}/payment`, { amount: 500, description: 'x', client_ref: crypto.randomUUID() })).status, 409);
  assert.equal((await api(B, 'GET', '/sales')).body.settings.app_id, null);
  // A stored key only opens for the client it was saved for.
  await admin.query('UPDATE wa_sales_settings SET tenant_id = $1 WHERE tenant_id = $2', [B.id, A.id]);
  tranzak.made = [];
  await order(B, W1);
  assert.equal(tranzak.made.length, 0);
});

test('the ad a customer came from is kept once, shown in the conversation and counted, for that client only', { skip }, async () => {
  const { messages: [evt] } = parseWebhookPayload({ entry: [{ changes: [{ value: { metadata: { phone_number_id: A.phone }, messages: [{ from: W1, id: 'wamid.AD.1', type: 'text', text: { body: 'Bonjour' },
    referral: { source_type: 'ad', source_id: '120200', source_url: 'https://fb.me/abc', headline: 'Promo ciment' } }] } }] }] });
  await pipeline.processEvent(evt);
  await pipeline.processEvent({ ...evt, wamid: 'wamid.AD.2' });
  const c = (await contact(A, W1)).id;
  assert.deepEqual((await api(A, 'GET', `/conversations/${c}`)).body.conversation.ad, { headline: 'Promo ciment', url: 'https://fb.me/abc' });
  await api(A, 'PUT', '/sales/settings', { catalogue_on: true, provider: 'none' });
  await order(A, W1);
  const [o] = await orders(A);
  await api(A, 'POST', `/orders/${o.id}/paid`);
  const [ad] = (await api(A, 'GET', '/sales/ads')).body.ads;
  assert.deepEqual([ad.headline, ad.customers, ad.paid], ['Promo ciment', 1, 1]);
  assert.deepEqual((await api(B, 'GET', '/sales/ads')).body.ads, []);
});
