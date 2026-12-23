// db/14_billing_fixes.sql against a real PostgreSQL. Skipped unless DLQ_TEST_ADMIN_URL is set (see dlq-retry.pg.test.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';
const DAY = 86_400_000;
const days = (n) => new Date(Date.now() + n * DAY);
let admin;
let seq = 0;

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
});
after(async () => { await admin?.end(); });

/** Runs one statement as the role the app uses, so grants are tested too. */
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
const tenant = async (id) => (await admin.query('SELECT * FROM tenants WHERE id = $1', [id])).rows[0];
const active = async (endsInDays, cols = {}) => {
  const all = {
    business_name: `B${++seq}`, subscription_status: 'active', billing_contact_wa_id: '237675000000', ai_replies_used: 7,
    billing_period_start: days(endsInDays - 30), billing_period_end: days(endsInDays), ...cols
  };
  const keys = Object.keys(all);
  const id = (await admin.query(
    `INSERT INTO tenants (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(all))).rows[0].id;
  await admin.query("INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, '+237')", [id, `pn-${id}`]);
  return id;
};
const consume = async (id) => (await as('wa_bot_runtime', 'SELECT * FROM consume_tenant_ai_quota($1)', [id]))[0];
const hasQuota = async (id) => (await as('wa_ingress_router', 'SELECT has_quota FROM resolve_wa_tenant($1)', [`pn-${id}`]))[0].has_quota;
const rollover = () => as('wa_maintenance', 'SELECT rollover_tenant_billing_periods()');
const pay = async (id, event, provider) => (await as('wa_billing_webhook',
  "SELECT * FROM apply_billing_transition($1, $2, 'paid', 'renew', $3::uuid, NULL, NOW(), 'starter', 1000)", [provider, event, id]))[0];

test('no silent gap: a paid-ahead client is answered right after the period ends, before the hourly job', { skip }, async () => {
  const id = await active(-0.01, { billing_provider: 'tranzak', paid_through: days(29) });
  assert.equal(await hasQuota(id), true);
  const r = await consume(id);
  assert.equal(r.allowed, true);
  assert.equal(r.ai_replies_used, 1); // new period, usage reset
  assert.ok((await tenant(id)).billing_period_end > days(25));
});

test('an unpaid period still stops at its end', { skip }, async () => {
  for (const cols of [{ billing_provider: 'tranzak', paid_through: days(-0.01) }, { billing_provider: null }]) {
    const id = await active(-0.01, cols);
    assert.equal(await hasQuota(id), false);
    assert.equal((await consume(id)).allowed, false);
  }
});

test('a payment just after the period end keeps the month already paid for', { skip }, async () => {
  const id = await active(-0.01, { billing_provider: 'tranzak', paid_through: days(29) });
  assert.equal((await pay(id, 'gap-1', 'tranzak')).applied, true);
  assert.ok((await tenant(id)).paid_through > days(55));
});

test('active without any payment: reminder, then past_due after the grace, never renewed free', { skip }, async () => {
  const soon = await active(2);
  const inGrace = await active(-2);
  const lapsed = await active(-4);
  await rollover();
  assert.equal((await tenant(soon)).subscription_status, 'active');
  assert.equal((await tenant(inGrace)).subscription_status, 'active');
  assert.equal((await tenant(lapsed)).subscription_status, 'past_due');
  await as('wa_billing_webhook', "SELECT enqueue_billing_notices('platform-pn')");
  const notices = async (id) => (await admin.query('SELECT notice_reason FROM billing_notifications WHERE tenant_id = $1', [id])).rows.map((r) => r.notice_reason);
  assert.deepEqual(await notices(soon), ['renewal_reminder']);
  assert.deepEqual(await notices(lapsed), ['past_due']);
});

test('subscription clients keep rolling, and catch up after a long stop', { skip }, async () => {
  const id = await active(-70, { billing_provider: 'stripe' });
  await rollover();
  const t = await tenant(id);
  assert.equal(t.subscription_status, 'active');
  assert.ok(t.billing_period_end > new Date());
});

test('cash payment, then mobile money, then a subscription: all accepted; duplicates counted once', { skip }, async () => {
  const id = await active(-10);
  await rollover();
  assert.equal((await pay(id, 'cash-1', 'manual')).applied, true);
  assert.equal((await pay(id, 'cash-1', 'manual')).reason, 'duplicate_event');
  let t = await tenant(id);
  assert.equal(t.subscription_status, 'active');
  assert.ok(t.paid_through > days(27) && t.paid_through < days(32));
  assert.equal((await pay(id, 'momo-1', 'tranzak')).applied, true);
  t = await tenant(id);
  assert.ok(t.paid_through > days(55));
  const other = await active(-10);
  await pay(other, 'cash-2', 'manual');
  assert.equal((await pay(other, 'stripe-x', 'stripe')).applied, true);
  assert.equal((await tenant(other)).billing_provider, 'stripe');
  assert.equal((await pay(other, 'cash-3', 'manual')).reason, 'subscription_mismatch');
});

test('the internal helper is not callable by the app roles', { skip }, async () => {
  for (const role of ['wa_bot_runtime', 'wa_ingress_router', 'wa_billing_webhook', 'wa_maintenance']) {
    await assert.rejects(as(role, 'SELECT advance_tenant_periods(NULL)'), /permission denied/);
  }
});
