// Yearly plans: settings, what an amount buys, the pay page. No network, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { matchOffer, offerCode, parseYearlyPrices } from '../../ingress/lib/prices.js';
import { buildPaymentReference, tenantFromReference } from '../../ingress/billing-prepaid.js';
import { registerCheckoutRoutes } from '../../ingress/billing-checkout.js';
import { fakePool } from './helpers.js';

const TENANT = '3f2b1c9e-8d4a-4b6f-9a2e-1c3d5e7f9a0b';
const monthly = { starter: 10000, growth: 30000, pro: 100000 };
// A year of Starter costs the same as a month of Pro.
const planMap = { 'XAF:10000': 'starter', 'XAF:30000': 'growth', 'XAF:100000': 'pro' };
const yearlyPrices = { starter: 100000, growth: 300000, pro: 1000000 };
const offers = { planMap, yearlyPrices, currency: 'XAF' };

test('yearly prices are optional and refused when they cannot be right', () => {
  assert.deepEqual(parseYearlyPrices(undefined, monthly), {});
  assert.deepEqual(parseYearlyPrices(JSON.stringify(yearlyPrices), monthly), yearlyPrices);
  for (const bad of ['x', '[]', 'null', '{"gold":1}', '{"starter":"100000"}', '{"starter":10000}', '{"starter":1000000}']) {
    assert.throws(() => parseYearlyPrices(bad, monthly), /BILLING_YEARLY_PRICES/);
  }
  assert.throws(() => parseYearlyPrices('{"starter":100000}', {}), /BILLING_YEARLY_PRICES/);
});

test('the amount decides; the reference only settles a tie', () => {
  const ref = (plan, months) => buildPaymentReference(TENANT, { plan, months });
  assert.deepEqual(matchOffer('XAF:300000', ref('growth', 12), offers), { plan: 'growth', months: 12 });
  assert.deepEqual(matchOffer('XAF:10000', ref('pro', 12), offers), { plan: 'starter', months: 1 }); // reference cannot upgrade
  assert.deepEqual(matchOffer('XAF:100000', ref('starter', 12), offers), { plan: 'starter', months: 12 });
  assert.deepEqual(matchOffer('XAF:100000', ref('pro', 1), offers), { plan: 'pro', months: 1 });
  assert.deepEqual(matchOffer('XAF:100000', ref('growth', 1), offers), { problem: 'ambiguous_amount' });
  assert.deepEqual(matchOffer('XAF:7', ref('starter', 1), offers), { problem: 'unknown_amount' });
  assert.deepEqual(matchOffer('USD:300000', ref('growth', 12), offers), { problem: 'unknown_amount' });
  assert.equal(offerCode('custom', 1), '');
});

test('the reference with a choice still names the tenant and fits 64 characters', () => {
  const ref = buildPaymentReference(TENANT, { plan: 'pro', months: 12 });
  assert.equal(tenantFromReference(ref), TENANT);
  assert.ok(ref.length <= 64);
});

test('pay page: both choices in the client language, and the year is charged as a year', async () => {
  let lang = 'fr';
  const created = [];
  const pool = fakePool(() => [{ tenant_id: TENANT, business_name: 'A', plan_code: 'pro', billing_language: lang }]);
  const tranzak = { createPaymentRequest: async (p) => { created.push(p); return { paymentAuthUrl: 'https://pay.test/1' }; } };
  const make = (yearly) => {
    const app = express();
    const links = registerCheckoutRoutes(app, pool, { enabled: ['tranzak'], clients: { tranzak }, planMap, yearlyPrices: yearly },
      { env: { PAY_LINK_SECRET: 'x'.repeat(32), PUBLIC_BASE_URL: 'https://a.test' } });
    return new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r({ s, links, base: `http://127.0.0.1:${s.address().port}` })); });
  };
  const on = await make(yearlyPrices);
  const off = await make({});
  try {
    const path = `/pay/${on.links.makeLink(TENANT, 'pro').token}`;
    const fr = await (await fetch(on.base + path)).text();
    assert.match(fr, /1\u00a0000\u00a0000 XAF[\s\S]*pour 12 mois[\s\S]*Vous économisez 200\u00a0000 XAF[\s\S]*renouvelées chaque mois[\s\S]*payez par carte/);
    lang = 'en';
    assert.match(await (await fetch(on.base + path)).text(), /for 1 month[\s\S]*for 12 months[\s\S]*You save 200\u00a0000 XAF/);
    assert.doesNotMatch(await (await fetch(off.base + path)).text(), /12 months/);

    const pay = (base, q) => fetch(`${base}${path}/tranzak${q}`, { method: 'POST', redirect: 'manual' });
    assert.equal((await pay(on.base, '?period=year')).status, 303);
    assert.equal((await pay(on.base, '')).status, 303);
    assert.deepEqual(created.map((p) => [p.amount, p.mchTransactionRef.slice(-2)]), [[1000000, 'py'], [100000, 'pm']]);
    assert.match(created[0].description, /12 mois \/ 12 months/);
    assert.equal((await pay(off.base, '?period=year')).status, 404);
  } finally {
    for (const x of [on, off]) { x.s.closeAllConnections(); x.s.close(); }
  }
});
