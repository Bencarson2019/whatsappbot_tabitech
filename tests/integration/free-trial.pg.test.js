// 14-day free trial (db/11) against a real PostgreSQL with all migrations applied. Skipped unless DLQ_TEST_ADMIN_URL
// (a superuser on a throwaway database) is set, like dlq-retry.pg.test.js. Run with --test-concurrency=1
// (npm run test:integration): both files share the database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import pg from 'pg';
import { registerOnboardingRoute } from '../../ingress/onboarding.js';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';
const DAY = 86_400_000;
let admin;
let server;
let seq = 0;

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
  process.env.ADMIN_API_TOKEN = 'trial-test-token';
  const app = express();
  registerOnboardingRoute(app, admin);
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
});

after(async () => {
  server?.close();
  await admin?.end();
});

const tenant = async (id) => (await admin.query('SELECT * FROM tenants WHERE id = $1', [id])).rows[0];
const create = async (cols = {}) => {
  const all = { business_name: `T${++seq}`, billing_contact_wa_id: '237675000000', ...cols };
  const keys = Object.keys(all);
  const { rows } = await admin.query(
    `INSERT INTO tenants (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(all));
  return rows[0].id;
};
const endTrial = (id, ago = '1 minute') =>
  admin.query('UPDATE tenants SET trial_ends_at = NOW() - $2::interval WHERE id = $1', [id, ago]);
const consume = async (id) => (await admin.query('SELECT * FROM consume_tenant_ai_quota($1)', [id])).rows[0];
// As pg_cron runs it: the maintenance role, which only holds EXECUTE.
const rollover = async () => {
  const c = await admin.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE wa_maintenance');
    await c.query('SELECT rollover_tenant_billing_periods()');
    await c.query('COMMIT');
  } finally {
    c.release();
  }
};
const pay = async (id, eventId, provider = 'tranzak') => (await admin.query(
  "SELECT * FROM apply_billing_transition($1, $2, 'paid', 'renew', $3::uuid, NULL, NOW(), 'growth', 3500)", [provider, eventId, id])).rows[0];
const near = (date, ms) => assert.ok(Math.abs(new Date(date) - ms) < 60_000, `${date} is not close to ${new Date(ms)}`);

test('onboarding as trialing sets a 14-day trial; active gets none', { skip }, async () => {
  const onboard = async (status, phone) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/tenants/onboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer trial-test-token' },
      body: JSON.stringify({ business_name: 'Onboarded', phone_number_id: phone, display_phone_number: '+237', subscription_status: status })
    });
    assert.equal(res.status, 201);
    return res.json();
  };
  const trial = await onboard('trialing', 'pn-trial');
  near(trial.tenant.trial_ends_at, Date.now() + 14 * DAY);
  assert.equal(trial.smoke_check.has_quota, true);
  const t = await tenant(trial.tenant.id);
  near(t.billing_period_start, Date.now());
  assert.deepEqual(t.billing_period_end, t.trial_ends_at);

  assert.equal((await onboard('active', 'pn-active')).tenant.trial_ends_at, null);
});

test('a running trial is left alone by rollover', { skip }, async () => {
  const id = await create({ ai_replies_used: 7 });
  const before = await tenant(id);
  await rollover();
  const t = await tenant(id);
  assert.equal(t.subscription_status, 'trialing');
  assert.equal(t.ai_replies_used, 7);
  assert.deepEqual(t.billing_period_end, before.billing_period_end);
  assert.equal((await consume(id)).allowed, true);
});

test('replies stop at the trial end, before the hourly job has run', { skip }, async () => {
  const id = await create();
  await endTrial(id);
  assert.equal((await tenant(id)).subscription_status, 'trialing');
  assert.equal((await consume(id)).allowed, false);
});

test('an ended trial becomes past_due and gets exactly one past-due notice', { skip }, async () => {
  const id = await create();
  await endTrial(id);
  await rollover();
  await rollover();
  const t = await tenant(id);
  assert.equal(t.subscription_status, 'past_due');
  assert.deepEqual(t.billing_period_end, t.trial_ends_at);

  await admin.query("SELECT enqueue_billing_notices('platform-pn')");
  await admin.query("SELECT enqueue_billing_notices('platform-pn')");
  const { rows } = await admin.query('SELECT notice_reason, delivery_status FROM billing_notifications WHERE tenant_id = $1', [id]);
  assert.deepEqual(rows, [{ notice_reason: 'past_due', delivery_status: 'queued' }]);
});

test('paying during the trial, or after it ended, starts a full month', { skip }, async () => {
  for (const ended of [false, true]) {
    const id = await create();
    if (ended) {
      await endTrial(id);
      await rollover();
    }
    assert.equal((await pay(id, `trial-pay-${ended}`)).applied, true);
    await rollover();
    const t = await tenant(id);
    assert.equal(t.subscription_status, 'active');
    assert.equal(t.monthly_ai_reply_quota, 3500);
    assert.ok(t.billing_period_end - Date.now() > 27 * DAY);
    assert.equal((await consume(id)).allowed, true);
  }
});

test('a paid tenant is not ended by its old trial date', { skip }, async () => {
  const id = await create();
  await pay(id, 'stripe-1', 'stripe');
  await endTrial(id, '1 day');
  await rollover();
  assert.equal((await tenant(id)).subscription_status, 'active');
});

test('extending trial_ends_at reopens a finished trial; status alone does not', { skip }, async () => {
  const id = await create();
  await endTrial(id, '20 days');
  await rollover();
  await admin.query("UPDATE tenants SET subscription_status = 'trialing' WHERE id = $1", [id]);
  assert.equal((await consume(id)).allowed, false);
  await admin.query("UPDATE tenants SET subscription_status = 'trialing', trial_ends_at = NOW() + INTERVAL '7 days' WHERE id = $1", [id]);
  assert.equal((await consume(id)).allowed, true);
  near((await tenant(id)).billing_period_end, Date.now() + 7 * DAY);
});

test('paying tenants still follow the rules of db/07', { skip }, async () => {
  const start = new Date(Date.now() - 40 * DAY);
  const row = (days, extra) => create({ subscription_status: 'active', billing_period_start: start, billing_period_end: new Date(Date.now() - days * DAY), ai_replies_used: 5, ...extra });
  const stripe = await row(1, { billing_provider: 'stripe' });
  const inGrace = await row(2, { billing_provider: 'tranzak' });
  const lapsed = await row(4, { billing_provider: 'tranzak' });
  const prepaid = await row(1, { billing_provider: 'flutterwave', paid_through: new Date(Date.now() + 29 * DAY) });
  await rollover();
  assert.ok((await tenant(stripe)).billing_period_end > new Date());
  assert.equal((await tenant(inGrace)).subscription_status, 'active');
  assert.equal((await tenant(lapsed)).subscription_status, 'past_due');
  const p = await tenant(prepaid);
  assert.equal(p.subscription_status, 'active');
  assert.equal(p.ai_replies_used, 0);
});

test('migration on existing trials: 14 days from creation, at least 3 days from now; safe to run twice', { skip }, async () => {
  const sql = await readFile(new URL('../../db/11_free_trial_end.sql', import.meta.url), 'utf8');
  await admin.query('ALTER TABLE tenants DISABLE TRIGGER trg_tenants_trial_window');
  const old = await create({ created_at: new Date(Date.now() - 60 * DAY) });
  const recent = await create({ created_at: new Date(Date.now() - 2 * DAY) });
  await admin.query(sql); // recreates the trigger, enabled
  near((await tenant(old)).trial_ends_at, Date.now() + 3 * DAY);
  near((await tenant(recent)).trial_ends_at, Date.now() + 12 * DAY);
  const first = await tenant(old);
  assert.deepEqual(first.billing_period_end, first.trial_ends_at);
  await admin.query(sql);
  // 11 brings back its older rollover, so 14 must follow it, as the README says.
  await admin.query(await readFile(new URL('../../db/14_billing_fixes.sql', import.meta.url), 'utf8'));
  assert.deepEqual((await tenant(old)).trial_ends_at, first.trial_ends_at);
});
