// Regression tests for the December 2026 audit. No network, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPipeline } from '../../ingress/pipeline.js';
import { createQueue } from '../../ingress/lib/queue.js';
import { withTenant } from '../../ingress/lib/security.js';
import { createFlutterwaveClient, createTranzakClient, TransientError } from '../../ingress/billing-prepaid.js';
import { registerBillingWebhook } from '../../ingress/billing-webhook.js';
import { registerCheckoutRoutes } from '../../ingress/billing-checkout.js';
import { registerManualPaymentRoute } from '../../ingress/billing-manual.js';
import { fakeFetch, fakePool, json } from './helpers.js';
import crypto from 'node:crypto';

const TENANT = '3f2b1c9e-8d4a-4b6f-9a2e-1c3d5e7f9a0b';
const textEvent = { phoneNumberId: 'pn1', waId: '237600000000', profileName: null, wamid: 'wamid.T1', kind: 'text', textBody: 'Hello' };
const audioEvent = { ...textEvent, kind: 'audio', textBody: '', media: { id: 'm1', mimeType: 'audio/ogg', voice: true } };

function setup({ claude, wa, history, quota = () => [{ allowed: true }], resolve, transcriber = null } = {}) {
  const pool = fakePool((sql) => {
    if (sql.includes('resolve_wa_tenant')) return resolve ? resolve() : [{ tenant_id: 't1', system_prompt: 'Shop', has_quota: true }];
    if (sql.includes('WITH upserted_contact')) return [{ contact_id: 'c1', is_new_message: true, should_pause_bot: false }];
    if (sql.includes('SELECT role, content, metadata')) return history ?? [{ role: 'user', content: 'Hello', metadata: {} }];
    if (sql.includes('consume_tenant_ai_quota')) return quota();
    return [];
  });
  const fetchImpl = fakeFetch([
    ['https://api.anthropic.com/', claude ?? (() => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi!' }] }))],
    [/\/pn1\/messages/, wa ?? (() => json({ messages: [{ id: 'wamid.OUT' }] }))]
  ]);
  const pipeline = createPipeline({
    runtimePool: pool, transcriber, fetchImpl,
    config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm', lookupRetryMs: 1 }
  });
  const dead = () => pool.log.filter((e) => e.sql.includes('INSERT INTO wa_dead_letters')).map((e) => ({ stage: e.params[3], error: e.params[4] }));
  const claudeBody = () => JSON.parse(fetchImpl.calls.find((c) => c.url.includes('anthropic')).init.body);
  const sentText = () => fetchImpl.calls.filter((c) => c.url.includes('/pn1/messages')).map((c) => JSON.parse(c.init.body).text.body);
  return { pool, pipeline, fetchImpl, dead, claudeBody, sentText };
}

test('every request carries the language and handoff rules, and room for the model to think', async () => {
  const s = setup();
  await s.pipeline.processEvent(textEvent);
  const body = s.claudeBody();
  assert.match(body.system, /^Shop\n\n/);
  assert.match(body.system, /language of the customer's latest message/);
  assert.match(body.system, /\[HANDOFF\]/);
  assert.ok(body.max_tokens >= 4096);
  assert.deepEqual(body.output_config, { effort: 'low' });
});

test('an answer with no text is retried, not sent as "a specialist will reply"', async () => {
  const s = setup({ claude: () => json({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] }) });
  await s.pipeline.processEvent(textEvent);
  assert.deepEqual(s.sentText(), []);
  assert.equal(s.dead()[0].stage, 'claude_call');
  assert.equal(s.pool.log.filter((e) => e.sql.includes('refund_tenant_ai_quota')).length, 1);
});

test('a refusal, or a bare [HANDOFF], sends a bilingual handoff and pauses the bot', async () => {
  for (const claude of [
    () => json({ stop_reason: 'refusal', content: [] }),
    () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '[HANDOFF]' }] })
  ]) {
    const s = setup({ claude });
    await s.pipeline.processEvent(textEvent);
    assert.match(s.sentText()[0], /membre de notre équipe[\s\S]*member of our team/);
    assert.equal(s.pool.log.find((e) => e.sql.includes("'assistant'")).params[4], true);
  }
});

test("Meta's error code is kept in the dead letter", async () => {
  const s = setup({ wa: () => json({ error: { code: 131042, message: 'Business eligibility payment issue' } }, 400) });
  await s.pipeline.processEvent(textEvent);
  assert.equal(s.dead()[0].stage, 'whatsapp_send');
  assert.match(s.dead()[0].error, /400 \(131042\): Business eligibility payment issue/);
});

test('a database error while taking quota leaves a dead letter', async () => {
  const s = setup({ quota: () => { throw new Error('db down'); } });
  await s.pipeline.processEvent(textEvent);
  assert.deepEqual(s.dead(), [{ stage: 'db_context', error: 'db down' }]);
});

test('client lookup rides out a short database outage', async () => {
  let n = 0;
  const s = setup({ resolve: () => { n += 1; if (n < 3) throw new Error('down'); return [{ tenant_id: 't1', system_prompt: 'x', has_quota: true }]; } });
  await s.pipeline.processEvent(textEvent);
  assert.deepEqual(s.sentText(), ['Hi!']);
});

test('history never ends with an assistant turn', async () => {
  const s = setup({ history: [{ role: 'user', content: 'a', metadata: {} }, { role: 'assistant', content: 'b', metadata: {} }] });
  await s.pipeline.processEvent(textEvent);
  assert.deepEqual(s.claudeBody().messages, [{ role: 'user', content: 'a' }]);
});

test('voice note for a client with no quota is stored but not transcribed or answered', async () => {
  const transcriber = { name: 'x', transcribe: async () => { throw new Error('must not be called'); } };
  const s = setup({ resolve: () => [{ tenant_id: 't1', system_prompt: 'x', has_quota: false }], transcriber });
  await s.pipeline.processEvent(audioEvent);
  assert.equal(s.fetchImpl.calls.length, 0);
  const ins = s.pool.log.find((e) => e.sql.includes('WITH upserted_contact'));
  assert.equal(JSON.parse(ins.params[5]).reason, 'no_quota');
});

test('queue: hasRoom and drain', async () => {
  const q = createQueue({ concurrency: 1, maxQueued: 2, onError() {} });
  let release;
  q.push(() => new Promise((r) => { release = r; }));
  await new Promise((r) => { setImmediate(r); });
  assert.equal(q.hasRoom(2), true);
  q.push(() => {});
  assert.equal(q.hasRoom(2), false);
  assert.equal(await q.drain(10), false);
  release();
  assert.equal(await q.drain(1000), true);
  assert.equal(q.size(), 0);
});

test('withTenant destroys a connection that cannot roll back', async () => {
  let released;
  const client = {
    query: async (sql) => { if (sql === 'ROLLBACK') throw new Error('gone'); return { rows: [] }; },
    release: (err) => { released = err; }
  };
  await assert.rejects(withTenant({ connect: async () => client }, TENANT, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(released?.message, 'gone');
});

test('a refused provider key is retryable, so the payment is not lost', async () => {
  const flw = createFlutterwaveClient({ secretKey: 'bad', fetchImpl: fakeFetch([[/./, () => json({ status: 'error' }, 401)]]) });
  await assert.rejects(flw.verifyTransaction(1), TransientError);
  let details = 0;
  const tz = createTranzakClient({ appId: 'a', appKey: 'k', fetchImpl: fakeFetch([
    [/auth\/token/, () => json({ success: true, data: { token: 't', expiresIn: 7200 } })],
    [/request\/details/, () => { details += 1; return json({}, 401); }]
  ]) });
  await assert.rejects(tz.requestDetails('REQ1234'), TransientError);
  assert.equal(details, 2); // one refresh of the token first
});

async function serve(register, fn) {
  const app = express();
  register(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
}

test('Stripe: current invoice format is understood; a price we do not sell never renews', async () => {
  const pool = fakePool(() => [{ applied: true }]);
  const env = { STRIPE_WEBHOOK_SECRET: 'whsec', BILLING_PLAN_MAP: '{"price_G":"growth"}' };
  await serve((app) => registerBillingWebhook(app, pool, { env }), async (base) => {
    const send = async (price) => {
      const body = JSON.stringify({
        id: `evt_${price}`, type: 'invoice.paid', created: 1798000000,
        data: { object: {
          parent: { subscription_details: { subscription: 'sub_1', metadata: { tenant_id: TENANT } } },
          lines: { data: [{ pricing: { price_details: { price } }, period: { start: 1798000000, end: 1800600000 } }] }
        } }
      });
      const t = Math.floor(Date.now() / 1000);
      const v1 = crypto.createHmac('sha256', 'whsec').update(`${t}.${body}`).digest('hex');
      return (await fetch(`${base}/webhooks/billing/stripe`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } })).json();
    };
    assert.deepEqual(await send('price_other'), { ignored: true, reason: 'unknown_price' });
    assert.equal(pool.log.length, 0);
    assert.equal((await send('price_G')).applied, true);
    const p = pool.log[0].params;
    assert.deepEqual([p[3], p[4], p[5], p[7], p[8]], ['renew', TENANT, 'sub_1', 'growth', 3500]);
  });
});

test('pay pages allow the redirect to the payment provider, and errors are in both languages', async () => {
  const pool = fakePool(() => [{ tenant_id: TENANT, business_name: 'A', plan_code: 'starter', billing_language: 'fr' }]);
  let links;
  await serve((app) => {
    links = registerCheckoutRoutes(app, pool, { enabled: ['tranzak'], clients: { tranzak: {} }, planMap: { 'XAF:10000': 'starter' } },
      { env: { PAY_LINK_SECRET: 'x'.repeat(32), PUBLIC_BASE_URL: 'https://a.test' } });
  }, async (base) => {
    const ok = await fetch(`${base}/pay/${links.makeLink(TENANT, 'starter').token}`);
    assert.match(ok.headers.get('content-security-policy'), /form-action 'self' https:/);
    const bad = await (await fetch(`${base}/pay/x/tranzak`, { method: 'POST' })).text();
    assert.match(bad, /a expiré[\s\S]*has expired/);
  });
});

test('manual payment: needs the token, a plan and a reference; duplicates are 409', async () => {
  let reply = { applied: true, subscription_status: 'active', plan_code: 'starter' };
  const pool = fakePool((sql) => (sql.includes('apply_prepaid_payment') ? [reply] : []));
  await serve((app) => registerManualPaymentRoute(app, pool, { getToken: () => 'tok' }), async (base) => {
    const post = (body, auth = 'Bearer tok') => fetch(`${base}/api/admin/tenants/${TENANT}/manual-payment`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify(body)
    });
    assert.equal((await post({ plan_code: 'starter', reference: 'R-1' }, 'Bearer no')).status, 401);
    assert.equal((await post({ plan_code: 'constructor', reference: 'R-1' })).status, 400);
    assert.equal((await post({ plan_code: 'starter' })).status, 400);
    assert.equal((await post({ plan_code: 'starter', reference: 'R-1', months: 6 })).status, 400);
    assert.equal(pool.log.length, 0);
    assert.equal((await post({ plan_code: 'starter', reference: 'Reçu 42' })).status, 200);
    assert.equal(pool.log[0].params[4], 1);
    await post({ plan_code: 'starter', reference: 'Reçu 43', months: 12 });
    assert.equal(pool.log[1].params[4], 12);
    assert.equal(pool.log[0].params[0], `${TENANT}:reçu 42`);
    reply = { applied: false, reason: 'duplicate_event' };
    assert.equal((await post({ plan_code: 'starter', reference: 'Reçu 42' })).status, 409);
    let status;
    for (let i = 0; i < 30 && status !== 429; i += 1) ({ status } = await post({ plan_code: 'starter' }));
    assert.equal(status, 429);
  });
});
