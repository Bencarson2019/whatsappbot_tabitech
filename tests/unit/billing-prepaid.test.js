// npm test  — no network: provider APIs and Postgres are replaced by fakes.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { registerBillingWebhook } from '../../ingress/billing-webhook.js';
import {
  amountKey, buildPaymentReference, tenantFromReference, verifyFlutterwave, verifyTranzak
} from '../../ingress/billing-prepaid.js';

const TENANT = '3f2b1c9e-8d4a-4b6f-9a2e-1c3d5e7f9a0b';
const REF = `wab-${TENANT}-abc123def`;
const FLW_HASH = 'flw-secret-hash-test';
const TZ_AUTH = 'tranzak-auth-key-test';
const TZ_APP = 'aplp1234567890';

const env = {
  FLUTTERWAVE_WEBHOOK_HASH: FLW_HASH,
  FLUTTERWAVE_SECRET_KEY: 'FLWSECK_TEST-x',
  FLUTTERWAVE_API_BASE: 'https://flw.test',
  TRANZAK_WEBHOOK_AUTH_KEY: TZ_AUTH,
  TRANZAK_APP_ID: TZ_APP,
  TRANZAK_APP_KEY: 'app-key',
  TRANZAK_API_BASE: 'https://tz.test',
  BILLING_PLAN_MAP: JSON.stringify({ 'XAF:15000': 'starter', 'XAF:40000': 'growth' }),
  BILLING_YEARLY_PRICES: JSON.stringify({ starter: 165000 })
};

// ---------------------------------------------------------------- fakes
let flwTx; let tzReq; let apiDown; let calls; let dbCalls;

async function fakeFetch(url, init = {}) {
  calls.push({ url: String(url), init });
  if (apiDown) throw new Error('ECONNRESET');
  const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const u = new URL(url);
  if (u.host === 'flw.test') {
    const id = u.pathname.split('/')[3];
    return flwTx && String(flwTx.id) === id
      ? json(200, { status: 'success', data: flwTx })
      : json(404, { status: 'error', data: null });
  }
  if (u.host === 'tz.test' && u.pathname === '/auth/token') return json(200, { success: true, data: { token: 'tok', expiresIn: 7200 } });
  if (u.host === 'tz.test' && u.pathname === '/xp021/v1/request/details') {
    return tzReq && tzReq.requestId === u.searchParams.get('requestId')
      ? json(200, { success: true, data: tzReq })
      : json(200, { success: false, data: null });
  }
  return json(404, {});
}

const pool = {
  async query(sql, params) {
    dbCalls.push(params);
    return { rows: [{ applied: true, reason: 'applied', plan_code: params[5] }] };
  }
};

let server; let base;
before(async () => {
  const app = express();
  registerBillingWebhook(app, pool, { env, fetchImpl: fakeFetch });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  calls = []; dbCalls = []; apiDown = false;
  flwTx = { id: 285959875, tx_ref: REF, status: 'successful', amount: 15000, currency: 'XAF', created_at: '2026-12-20T10:00:00.000Z' };
  tzReq = { requestId: 'REQ2612201234', mchTransactionRef: REF, status: 'SUCCESSFUL', amount: 40000, currencyCode: 'XAF', transactionTime: '2026-12-20T10:05:00+00:00' };
});

const post = (provider, body, headers = {}) =>
  globalThis.fetch(`${base}/webhooks/billing/${provider}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body
  }).then(async (r) => ({ status: r.status, body: await r.text() }));

const flwBody = (data = {}) => JSON.stringify({ event: 'charge.completed', data: { id: 285959875, tx_ref: REF, status: 'successful', amount: 15000, currency: 'XAF', ...data } });
const tzBody = (extra = {}) => JSON.stringify({
  name: 'Tranzak Payment Notification (TPN)', version: '1.0', eventType: 'REQUEST.COMPLETED', appId: TZ_APP,
  resourceId: 'REQ2612201234', webhookId: 'WH1', creationDateTime: '2026-12-20T10:05:01+00:00', authKey: TZ_AUTH,
  resource: { requestId: 'REQ2612201234', mchTransactionRef: REF, status: 'SUCCESSFUL', amount: 40000, currencyCode: 'XAF' },
  ...extra
});
const hmac64 = (body, key = FLW_HASH) => crypto.createHmac('sha256', key).update(body).digest('base64');

// ---------------------------------------------------------------- units
describe('payment reference', () => {
  test('round-trips the tenant and fits Tranzak mchTransactionRef (64)', () => {
    const ref = buildPaymentReference(TENANT);
    assert.ok(ref.length <= 64);
    assert.equal(tenantFromReference(ref), TENANT);
  });
  test('rejects foreign or malformed references', () => {
    assert.equal(tenantFromReference('order10001'), null);
    assert.equal(tenantFromReference(`wab-${TENANT}`), null);
    assert.equal(tenantFromReference(`xwab-${TENANT}-abc123def`), null);
  });
  test('amountKey', () => {
    assert.equal(amountKey('xaf', '15000'), 'XAF:15000');
    assert.equal(amountKey('XAF', 0), null);
  });
});

describe('signature helpers', () => {
  const raw = Buffer.from(flwBody());
  test('flutterwave v3 verif-hash', () => {
    assert.equal(verifyFlutterwave(raw, { 'verif-hash': FLW_HASH }, FLW_HASH), true);
    assert.equal(verifyFlutterwave(raw, { 'verif-hash': 'nope' }, FLW_HASH), false);
    assert.equal(verifyFlutterwave(raw, {}, FLW_HASH), false);
  });
  test('flutterwave v4 HMAC wins over verif-hash when present', () => {
    assert.equal(verifyFlutterwave(raw, { 'flutterwave-signature': hmac64(raw) }, FLW_HASH), true);
    assert.equal(verifyFlutterwave(raw, { 'flutterwave-signature': hmac64(raw, 'other'), 'verif-hash': FLW_HASH }, FLW_HASH), false);
  });
  test('tranzak authKey and appId', () => {
    assert.equal(verifyTranzak(JSON.parse(tzBody()), TZ_AUTH, TZ_APP), true);
    assert.equal(verifyTranzak(JSON.parse(tzBody({ authKey: 'x' })), TZ_AUTH, TZ_APP), false);
    assert.equal(verifyTranzak(JSON.parse(tzBody({ appId: 'other' })), TZ_AUTH, TZ_APP), false);
    assert.equal(verifyTranzak(JSON.parse(tzBody({ authKey: undefined })), TZ_AUTH, TZ_APP), false);
  });
});

// ---------------------------------------------------------------- flutterwave route
describe('POST /webhooks/billing/flutterwave', () => {
  test('missing or bad hash is 401 and never calls the API', async () => {
    assert.equal((await post('flutterwave', flwBody())).status, 401);
    assert.equal((await post('flutterwave', flwBody(), { 'verif-hash': 'wrong' })).status, 401);
    const body = flwBody();
    assert.equal((await post('flutterwave', body, { 'flutterwave-signature': hmac64(body, 'wrong') })).status, 401);
    assert.equal(calls.length, 0);
    assert.equal(dbCalls.length, 0);
  });

  test('valid v3 hash: re-verifies, renews with the plan bought by the amount', async () => {
    const r = await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH });
    assert.equal(r.status, 200);
    assert.equal(calls[0].url, 'https://flw.test/v3/transactions/285959875/verify');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer FLWSECK_TEST-x');
    const [provider, eventId, eventType, tenant, ts, plan, quota, months, prices] = dbCalls[0];
    assert.deepEqual([provider, eventId, eventType, tenant, plan, quota, months],
      ['flutterwave', 'tx:285959875', 'charge.completed', TENANT, 'starter', 1000, 1]);
    assert.deepEqual(JSON.parse(prices), { starter: 15000, growth: 40000 });
    assert.equal(ts, '2026-12-20T10:00:00.000Z');
  });

  test('the yearly amount buys 12 months of the same monthly quota', async () => {
    flwTx.amount = 165000;
    await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH });
    assert.deepEqual(dbCalls[0].slice(5, 8), ['starter', 1000, 12]);
  });

  test('valid v4 HMAC signature is accepted', async () => {
    const body = flwBody();
    assert.equal((await post('flutterwave', body, { 'flutterwave-signature': hmac64(body) })).status, 200);
    assert.equal(dbCalls.length, 1);
  });

  test('webhook body is not trusted: API amount/status decide', async () => {
    flwTx.status = 'failed';
    let r = await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH });
    assert.equal(r.status, 200); assert.match(r.body, /payment_not_successful/);
    flwTx.status = 'successful'; flwTx.amount = 100; // body still claims 15000
    r = await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH });
    assert.match(r.body, /unknown_amount/);
    flwTx.amount = 15000; flwTx.tx_ref = 'someone-else';
    r = await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH });
    assert.match(r.body, /verify_mismatch/);
    assert.equal(dbCalls.length, 0);
  });

  test('unknown transaction and unlisted events are ignored', async () => {
    let r = await post('flutterwave', flwBody({ id: 1, tx_ref: undefined }), { 'verif-hash': FLW_HASH });
    assert.match(r.body, /verify_failed/);
    const body = JSON.stringify({ event: 'transfer.completed', data: { id: 1 } });
    r = await post('flutterwave', body, { 'verif-hash': FLW_HASH });
    assert.match(r.body, /event_not_handled/);
    assert.equal(dbCalls.length, 0);
  });

  test('provider API down is 500 so Flutterwave retries', async () => {
    apiDown = true;
    assert.equal((await post('flutterwave', flwBody(), { 'verif-hash': FLW_HASH })).status, 500);
    assert.equal(dbCalls.length, 0);
  });
});

// ---------------------------------------------------------------- tranzak route
describe('POST /webhooks/billing/tranzak', () => {
  test('missing or wrong authKey / appId is 401 and never calls the API', async () => {
    assert.equal((await post('tranzak', tzBody({ authKey: 'wrong' }))).status, 401);
    assert.equal((await post('tranzak', tzBody({ authKey: undefined }))).status, 401);
    assert.equal((await post('tranzak', tzBody({ appId: 'aplpOTHER' }))).status, 401);
    assert.equal(calls.length, 0);
  });

  test('valid TPN: token + request details, renews growth for XAF 40000', async () => {
    const r = await post('tranzak', tzBody());
    assert.equal(r.status, 200);
    assert.equal(calls[0].url, 'https://tz.test/auth/token');
    assert.match(calls[1].url, /\/xp021\/v1\/request\/details\?requestId=REQ2612201234$/);
    assert.equal(calls[1].init.headers.Authorization, 'Bearer tok');
    const p = dbCalls[0];
    assert.deepEqual([p[0], p[1], p[3], p[5], p[6], p[7]], ['tranzak', 'req:REQ2612201234', TENANT, 'growth', 3500, 1]);
    assert.equal(p[4], '2026-12-20T10:05:00.000Z');
  });

  test('token is cached across webhooks', async () => {
    await post('tranzak', tzBody());
    await post('tranzak', tzBody());
    assert.equal(calls.filter((c) => c.url.endsWith('/auth/token')).length, 0); // cached from the previous test
  });

  test('failed or cancelled payments change nothing', async () => {
    tzReq.status = 'CANCELLED_BY_PAYER';
    const r = await post('tranzak', tzBody());
    assert.equal(r.status, 200); assert.match(r.body, /payment_not_successful/);
    assert.equal(dbCalls.length, 0);
  });

  test('reference without a tenant is ignored', async () => {
    tzReq.mchTransactionRef = 'order10001';
    const r = await post('tranzak', tzBody({ resource: { requestId: 'REQ2612201234' } }));
    assert.match(r.body, /no_tenant/);
    assert.equal(dbCalls.length, 0);
  });
});
