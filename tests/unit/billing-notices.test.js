// Pay links, checkout pages and the billing-notice sender. Offline: provider APIs, WhatsApp and Postgres are fakes.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { fakePool, fakeFetch, json } from './helpers.js';
import {
  signPayToken, verifyPayToken, planPrices, formatAmount, registerCheckoutRoutes, createPayLinkFactory
} from '../../ingress/billing-checkout.js';
import { createBillingNoticeSender, buildTemplateMessage } from '../../ingress/billing-notices.js';
import { createTranzakClient, createFlutterwaveClient, tenantFromReference } from '../../ingress/billing-prepaid.js';

const SECRET = 'x'.repeat(40);
const TENANT = '3f2b1c9e-8d4a-4b6f-9a2e-1c3d5e7f9a0b';
const PLAN_MAP = { 'XAF:15000': 'starter', 'XAF:40000': 'growth', 'XAF:120000': 'pro', 'NGN:5000': 'starter' };

describe('pay tokens', () => {
  const exp = Date.now() + 86_400_000;
  test('round trip', () => {
    const t = signPayToken({ tenantId: TENANT, plan: 'growth', expiresAt: exp }, SECRET);
    assert.ok(t.length < 90, t);
    const c = verifyPayToken(t, SECRET);
    assert.equal(c.tenantId, TENANT);
    assert.equal(c.plan, 'growth');
  });
  test('tampered plan, wrong secret, expired, garbage are rejected', () => {
    const t = signPayToken({ tenantId: TENANT, plan: 'starter', expiresAt: exp }, SECRET);
    assert.equal(verifyPayToken(t.replace('.starter.', '.pro.'), SECRET), null);
    assert.equal(verifyPayToken(t, 'y'.repeat(40)), null);
    assert.equal(verifyPayToken(signPayToken({ tenantId: TENANT, plan: 'starter', expiresAt: Date.now() - 1000 }, SECRET), SECRET), null);
    assert.equal(verifyPayToken('../../etc', SECRET), null);
    assert.equal(verifyPayToken(t, ''), null);
  });
  test('plan prices and formatting', () => {
    assert.deepEqual(planPrices(PLAN_MAP, 'XAF'), { starter: 15000, growth: 40000, pro: 120000 });
    assert.equal(formatAmount(120000, 'XAF'), '120\u00a0000 XAF');
  });
});

// ---------------------------------------------------------------- checkout routes
describe('checkout routes', () => {
  let server; let base; let fetchFake; let tenantRow;
  const pool = fakePool((sql) => (sql.includes('get_billing_checkout') ? (tenantRow ? [tenantRow] : []) : []));
  const env = { PAY_LINK_SECRET: SECRET, PUBLIC_BASE_URL: 'https://bot.example.cm', ADMIN_API_TOKEN: 'admin-token' };
  let links;

  before(async () => {
    fetchFake = fakeFetch([
      ['https://tz.test/auth/token', () => json({ success: true, data: { token: 'tok', expiresIn: 7200 } })],
      ['https://tz.test/xp021/v1/request/create', () => json({ success: true, data: { requestId: 'REQ1', links: { paymentAuthUrl: 'https://pay.tranzak.me/REQ1' } } })],
      ['https://flw.test/v3/payments', () => json({ status: 'success', message: 'Hosted Link', data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/abc' } })]
    ]);
    const billing = {
      enabled: ['tranzak', 'flutterwave'],
      planMap: PLAN_MAP,
      clients: {
        tranzak: createTranzakClient({ appId: 'app', appKey: 'key', baseUrl: 'https://tz.test', fetchImpl: fetchFake }),
        flutterwave: createFlutterwaveClient({ secretKey: 'sk', baseUrl: 'https://flw.test', fetchImpl: fetchFake })
      }
    };
    const app = express();
    links = registerCheckoutRoutes(app, pool, billing, { env });
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const row = (extra = {}) => ({
    tenant_id: TENANT, business_name: 'Boutique <Akwa>', plan_code: 'growth', subscription_status: 'past_due',
    billing_email: null, billing_contact_wa_id: '237670000001', billing_language: 'fr', ...extra
  });

  test('page shows plan, XAF amount, escaped name; Flutterwave hidden without email', async () => {
    tenantRow = row();
    const { url } = links.makeLink(TENANT, 'growth');
    const html = await (await fetch(url.replace('https://bot.example.cm', base))).text();
    assert.match(html, /40\u00a0000 XAF/);
    assert.match(html, /Boutique &lt;Akwa&gt;/);
    assert.match(html, /\/tranzak"/);
    assert.doesNotMatch(html, /\/flutterwave"/);
    assert.doesNotMatch(html, /<script/);
  });

  test('Tranzak button creates the request with our reference and redirects (303)', async () => {
    tenantRow = row();
    const { token } = links.makeLink(TENANT, 'growth');
    const res = await fetch(`${base}/pay/${token}/tranzak`, { method: 'POST', redirect: 'manual' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), 'https://pay.tranzak.me/REQ1');
    const create = fetchFake.calls.find((c) => c.url.endsWith('/request/create'));
    const sent = JSON.parse(create.init.body);
    assert.equal(sent.amount, 40000);
    assert.equal(sent.currencyCode, 'XAF');
    assert.equal(tenantFromReference(sent.mchTransactionRef), TENANT);
    assert.ok(sent.mchTransactionRef.length <= 64);
    assert.equal(sent.returnUrl, 'https://bot.example.cm/pay/done?lang=fr');
  });

  test('Flutterwave needs an email, then redirects to the hosted link', async () => {
    tenantRow = row();
    const { token } = links.makeLink(TENANT, 'starter');
    assert.equal((await fetch(`${base}/pay/${token}/flutterwave`, { method: 'POST', redirect: 'manual' })).status, 404);
    tenantRow = row({ billing_email: 'owner@akwa.cm', billing_language: 'en' });
    const res = await fetch(`${base}/pay/${token}/flutterwave`, { method: 'POST', redirect: 'manual' });
    assert.equal(res.status, 303);
    const sent = JSON.parse(fetchFake.calls.find((c) => c.url.endsWith('/v3/payments')).init.body);
    assert.equal(sent.amount, 15000);
    assert.equal(sent.customer.email, 'owner@akwa.cm');
    assert.equal(tenantFromReference(sent.tx_ref), TENANT);
  });

  test('expired, forged or unknown-plan links are 404', async () => {
    tenantRow = row();
    const expired = createPayLinkFactory({ secret: SECRET, baseUrl: base, ttlDays: -1 })(TENANT, 'growth');
    assert.equal((await fetch(expired.url)).status, 404);
    const forged = links.makeLink(TENANT, 'growth').token.replace('.growth.', '.pro.');
    assert.equal((await fetch(`${base}/pay/${forged}`)).status, 404);
    const custom = signPayToken({ tenantId: TENANT, plan: 'custom', expiresAt: Date.now() + 1e6 }, SECRET);
    assert.equal((await fetch(`${base}/pay/${custom}`)).status, 404);
    assert.equal((await fetch(`${base}/pay/${links.makeLink(TENANT, 'growth').token}/stripe`, { method: 'POST' })).status, 404);
  });

  test('admin pay-link needs the bearer token', async () => {
    tenantRow = row();
    assert.equal((await fetch(`${base}/api/admin/tenants/${TENANT}/pay-link`)).status, 401);
    const res = await fetch(`${base}/api/admin/tenants/${TENANT}/pay-link?plan=pro`, { headers: { Authorization: 'Bearer admin-token' } });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.amount, 120000);
    assert.ok(verifyPayToken(body.url.split('/pay/')[1], SECRET));
  });
});

// ---------------------------------------------------------------- notice sender
describe('billing notice sender', () => {
  const checkout = { prices: planPrices(PLAN_MAP), currency: 'XAF', makeLink: createPayLinkFactory({ secret: SECRET, baseUrl: 'https://bot.example.cm' }) };
  const notice = (id, extra = {}) => ({
    id, tenant_id: TENANT, notice_reason: 'renewal_reminder', template_name: 'billing_renewal_reminder', language_code: 'fr',
    phone_number_id: 'PLATFORM', recipient_wa_id: '237670000001', billing_period_end: '2027-01-15T10:00:00Z',
    business_name: 'Boutique Akwa', plan_code: 'starter', ...extra
  });

  test('template message: body params, language, URL button carries a valid token', () => {
    const { token } = checkout.makeLink(TENANT, 'starter');
    const m = buildTemplateMessage(notice(1), { token, amount: 15000, currency: 'XAF' });
    assert.equal(m.type, 'template');
    assert.equal(m.template.name, 'billing_renewal_reminder');
    assert.equal(m.template.language.code, 'fr');
    assert.deepEqual(m.template.components[0].parameters.map((p) => p.text), ['Boutique Akwa', '15 janvier 2027', '15\u00a0000 XAF']);
    assert.equal(m.template.components[1].sub_type, 'url');
    const pd = buildTemplateMessage(notice(2, { notice_reason: 'past_due', language_code: 'en' }), { token, amount: 15000, currency: 'XAF' });
    assert.equal(pd.template.name, 'billing_paused_notice');
    assert.equal(pd.template.components[0].parameters.length, 2);
  });

  test('runOnce: enqueue, claim, send, record (sent / permanent failure / retry)', async () => {
    let claims = 0;
    const pool = fakePool((sql) => {
      if (sql.includes('enqueue_billing_notices')) return [{ n: 3 }];
      if (sql.includes('claim_billing_notices')) {
        claims += 1;
        return claims === 1 ? [notice(1), notice(2, { recipient_wa_id: '237600000000' }), notice(3, { recipient_wa_id: '237611111111' })] : [];
      }
      return [];
    });
    const wa = fakeFetch([[/graph\.facebook\.com/, (_u, init) => {
      const to = JSON.parse(init.body).to;
      if (to === '237600000000') return json({ error: { message: '(#131026) Message undeliverable' } }, 400);
      if (to === '237611111111') return json({ error: { message: 'Service unavailable' } }, 503);
      return json({ messages: [{ id: 'wamid.OK' }] });
    }]]);
    const sender = createBillingNoticeSender({
      pool, checkout, fetchImpl: wa, config: { phoneNumberId: 'PLATFORM', whatsappToken: 'wa-token', batchSize: 20 }
    });
    const stats = await sender.runOnce();
    assert.deepEqual(stats, { queued: 3, sent: 1, retry: 1, failed: 1 });
    assert.equal(wa.calls[0].url, 'https://graph.facebook.com/v26.0/PLATFORM/messages');
    assert.equal(wa.calls[0].init.headers.Authorization, 'Bearer wa-token');
    const records = pool.log.filter((q) => q.sql.includes('record_billing_notice_result')).map((q) => q.params);
    assert.deepEqual(records[0], [1, 'wamid.OK', null, false]);
    assert.equal(records[1][0], 2); assert.equal(records[1][1], null); assert.equal(records[1][3], true);
    assert.equal(records[2][0], 3); assert.equal(records[2][3], false);
  });

  test('plan without a price is closed without calling WhatsApp', async () => {
    let first = true;
    const pool = fakePool((sql) => {
      if (sql.includes('claim_billing_notices')) { const r = first ? [notice(9, { plan_code: 'custom' })] : []; first = false; return r; }
      return [{ n: 0 }];
    });
    const wa = fakeFetch([]);
    const stats = await createBillingNoticeSender({ pool, checkout, fetchImpl: wa, config: { phoneNumberId: 'P', whatsappToken: 't' } }).runOnce();
    assert.equal(stats.failed, 1);
    assert.equal(wa.calls.length, 0);
  });
});
