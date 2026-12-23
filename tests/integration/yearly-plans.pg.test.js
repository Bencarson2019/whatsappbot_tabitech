// db/20_yearly_plans.sql against a real PostgreSQL. Skipped unless DLQ_TEST_ADMIN_URL is set (see dlq-retry.pg.test.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';
const DAY = 86_400_000;
const PRICES = JSON.stringify({ starter: 10000, growth: 30000, pro: 100000 });
const QUOTAS = { starter: 1000, growth: 3500, pro: 12000 };
let admin;
let seq = 0;

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
});
after(async () => { await admin?.end(); });

async function as(role, sql, params) {
  const c = await admin.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL ROLE ${role}`);
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return r.rows;
  } catch (err) {
    await c.query('ROLLBACK');
    throw err;
  } finally {
    c.release();
  }
}
const create = async (status = 'trialing') => (await admin.query(
  'INSERT INTO tenants (business_name, subscription_status) VALUES ($1, $2) RETURNING id', [`Y${++seq}`, status])).rows[0].id;
const tenant = async (id) => (await admin.query('SELECT * FROM tenants WHERE id = $1', [id])).rows[0];
const pay = async (id, plan, months, { event = `e${++seq}`, provider = 'tranzak' } = {}) => (await as('wa_billing_webhook',
  "SELECT * FROM apply_prepaid_payment($1, $2, 'paid', $3::uuid, NOW(), $4, $5, $6, $7)",
  [provider, event, id, plan, QUOTAS[plan], months, PRICES]))[0];
const use = (id, n) => as('wa_bot_runtime', 'SELECT * FROM consume_tenant_ai_quota($1, $2)', [id, n]);
/** Lets time pass: moves everything the tenant has back by an interval. */
const pass = (id, interval) => admin.query(
  `UPDATE tenants SET billing_period_start = billing_period_start - $2::interval, billing_period_end = billing_period_end - $2::interval,
   paid_through = paid_through - $2::interval WHERE id = $1`, [id, interval]);
const daysLeft = (t) => (t.paid_through - Date.now()) / DAY;
const near = (actual, expected, tolerance = 0.1) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not about ${expected}`);

test('a year is paid once, and the quota refreshes every month', { skip }, async () => {
  const id = await create();
  const r = await pay(id, 'starter', 12);
  assert.equal(r.applied, true);
  let t = await tenant(id);
  assert.ok(daysLeft(t) > 364 && daysLeft(t) < 367);
  assert.ok((t.billing_period_end - Date.now()) / DAY < 32);
  assert.equal((await use(id, 1000))[0].allowed, true);
  assert.equal((await use(id, 1))[0].allowed, false); // one month's replies, not twelve
  await pass(id, '32 days');
  assert.equal((await use(id, 1))[0].ai_replies_used, 1);
  t = await tenant(id);
  assert.equal(t.subscription_status, 'active');
  assert.ok(daysLeft(t) > 330);
});

test('after the year, replies stop and the client becomes past_due', { skip }, async () => {
  const id = await create();
  await pay(id, 'growth', 12);
  await pass(id, '370 days');
  assert.equal((await use(id, 1))[0].allowed, false);
  await as('wa_maintenance', 'SELECT rollover_tenant_billing_periods()');
  assert.equal((await tenant(id)).subscription_status, 'past_due');
});

test('twelve periods from any date end exactly at paid_through, with no short extra period', { skip }, async () => {
  for (const start of ['2027-01-29', '2027-01-30', '2027-01-31', '2027-03-31', '2028-02-29', '2027-06-15']) {
    const { rows } = await admin.query(`
      WITH RECURSIVE p(n, ends, paid) AS (
        SELECT 0, $1::timestamptz, $1::timestamptz + INTERVAL '12 months'
        UNION ALL SELECT n + 1, next_prepaid_period_end(ends, paid), paid FROM p WHERE ends < paid)
      SELECT max(n)::int AS periods, max(ends) = max(paid) AS exact FROM p`, [start]);
    assert.deepEqual(rows[0], { periods: 12, exact: true }, start);
  }
});

test('paying early on the same plan adds the time and keeps this month\'s usage', { skip }, async () => {
  const id = await create();
  await pay(id, 'starter', 1);
  await use(id, 40);
  await pay(id, 'starter', 12, { provider: 'manual' });
  let t = await tenant(id);
  assert.equal(t.ai_replies_used, 40);
  assert.ok(daysLeft(t) > 391 && daysLeft(t) < 398);
  await pay(id, 'starter', 1);
  t = await tenant(id);
  assert.ok(daysLeft(t) > 420 && daysLeft(t) < 429);
});

test('a duplicate webhook adds nothing', { skip }, async () => {
  const id = await create();
  await pay(id, 'starter', 12, { event: 'dup' });
  const before = await tenant(id);
  const r = await pay(id, 'starter', 12, { event: 'dup' });
  assert.equal(r.reason, 'duplicate_event');
  assert.deepEqual((await tenant(id)).paid_through, before.paid_through);
});

test('one month of a dearer plan does not upgrade the whole year: time left is converted by price', { skip }, async () => {
  const id = await create();
  await pay(id, 'starter', 12);
  const left = daysLeft(await tenant(id));
  const month = (await admin.query("SELECT EXTRACT(EPOCH FROM (NOW() + INTERVAL '1 month' - NOW())) / 86400 AS d")).rows[0].d;
  await pay(id, 'pro', 1);
  let t = await tenant(id);
  assert.equal(t.plan_code, 'pro');
  assert.equal(t.monthly_ai_reply_quota, 12000);
  assert.equal(t.ai_replies_used, 0);
  near(daysLeft(t), Number(month) + left / 10);
  // And back: the value is kept, not lost.
  const proLeft = daysLeft(t);
  await pay(id, 'starter', 1);
  t = await tenant(id);
  near(daysLeft(t), Number(month) + proLeft * 10);
  assert.ok((t.billing_period_end - Date.now()) / DAY < 32);
});

test('unknown tenant, wrong length and other roles are refused', { skip }, async () => {
  assert.equal((await pay('3f2b1c9e-8d4a-4b6f-9a2e-1c3d5e7f9a0b', 'starter', 12)).reason, 'tenant_not_found');
  const id = await create();
  await assert.rejects(pay(id, 'starter', 24), /bad arguments/);
  await assert.rejects(pay(id, 'starter', 12, { provider: 'stripe' }), /bad arguments/);
  await assert.rejects(as('wa_bot_runtime', "SELECT * FROM apply_prepaid_payment('manual','x','x',$1::uuid,NOW(),'pro',1,12)", [id]), /permission denied/);
});
