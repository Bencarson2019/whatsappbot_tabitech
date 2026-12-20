// Runs the retry worker against a real PostgreSQL with all migrations applied. Skipped unless
// DLQ_TEST_ADMIN_URL (a superuser on a throwaway database) is set, e.g.:
//   DLQ_TEST_ADMIN_URL=postgres://postgres@localhost:5432/wb_test node --test tests/integration/
// It creates a login role wa_dlq_test IN ROLE wa_dlq_worker and connects as it, so RLS and grants are real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createRetryWorker } from '../../ingress/lib/dlq-retry.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { fakeFetch, json } from '../unit/helpers.js';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';
let admin;
let workerPool;
let tenantA;
let tenantB;

const quiet = { info() {}, warn() {}, error() {} };

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_dlq_test') THEN
      CREATE ROLE wa_dlq_test LOGIN PASSWORD 'test' IN ROLE wa_dlq_worker; END IF; END $$`);
  const url = new URL(ADMIN_URL);
  url.username = 'wa_dlq_test';
  url.password = 'test';
  workerPool = new pg.Pool({ connectionString: url.toString() });
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
  tenantA = (await admin.query("INSERT INTO tenants (business_name, system_prompt) VALUES ('A', 'Shop A') RETURNING id")).rows[0].id;
  tenantB = (await admin.query("INSERT INTO tenants (business_name) VALUES ('B') RETURNING id")).rows[0].id;
});

after(async () => {
  await workerPool?.end();
  await admin?.end();
});

async function seedMessage(tenantId, waId, wamid, { at = 'NOW()' } = {}) {
  const c = (await admin.query(
    `INSERT INTO wa_contacts (tenant_id, wa_id) VALUES ($1, $2)
     ON CONFLICT (tenant_id, wa_id) DO UPDATE SET updated_at = NOW() RETURNING id`, [tenantId, waId])).rows[0].id;
  await admin.query(
    `INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, created_at)
     VALUES ($1, $2, $3, 'user', 'Bonjour, prix ?', ${at})`, [tenantId, c, wamid]);
  return c;
}

async function seedDead(tenantId, contactId, wamid, stage, extra = {}) {
  const evt = { phoneNumberId: 'pn1', waId: extra.waId ?? '2376', wamid, kind: 'text', textBody: 'Bonjour, prix ?', ...extra.evt };
  const { rows } = await admin.query(
    `INSERT INTO wa_dead_letters (tenant_id, contact_id, wa_message_id, failed_stage, payload_snapshot, retry_count, max_retries, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, NOW() - INTERVAL '1 second', ${extra.createdAt ?? 'NOW()'}) RETURNING id`,
    [tenantId, contactId, wamid, stage, JSON.stringify(evt), extra.retryCount ?? 0, extra.maxRetries ?? 5]);
  return rows[0].id;
}

const dead = async (id) => (await admin.query('SELECT * FROM wa_dead_letters WHERE id = $1', [id])).rows[0];

function makeWorker({ claudeStatus = 200, workerId = 'it-1' } = {}) {
  const fetchImpl = fakeFetch([
    ['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: 'Il coûte 5000 FCFA.' }] }, claudeStatus)],
    [/graph\.facebook\.com\/v26\.0\/pn1\/messages/, () => json({ messages: [{ id: `wamid.OUT.${Math.random()}` }] })]
  ]);
  const pipeline = createPipeline({ runtimePool: workerPool, fetchImpl, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  return { fetchImpl, worker: createRetryWorker({ pool: workerPool, pipeline, workerId, log: quiet }) };
}

test('the worker role cannot read dead letters outside a tenant context', { skip }, async () => {
  await seedDead(tenantA, null, 'wamid.rls', 'claude_call', { maxRetries: 0 });
  const { rows } = await workerPool.query('SELECT count(*)::int AS n FROM wa_dead_letters');
  assert.equal(rows[0].n, 0);
  await assert.rejects(workerPool.query('DELETE FROM wa_dead_letters'), /permission denied/);
  await admin.query("DELETE FROM wa_dead_letters WHERE wa_message_id = 'wamid.rls'");
});

test('claude_call row: answered, quota consumed, row resolved', { skip }, async () => {
  const c = await seedMessage(tenantA, '2376', 'wamid.1');
  const id = await seedDead(tenantA, c, 'wamid.1', 'claude_call');
  const { worker, fetchImpl } = makeWorker();
  const before = (await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [tenantA])).rows[0].ai_replies_used;

  assert.equal(await worker.runOnce(), 1);
  const d = await dead(id);
  assert.equal(d.status, 'resolved');
  assert.equal(d.resolution, 'replied');
  assert.equal(d.retry_count, 1);
  assert.equal(d.locked_by, null);
  assert.equal(fetchImpl.calls.length, 2);
  const after = (await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [tenantA])).rows[0].ai_replies_used;
  assert.equal(after, before + 1);
  const replies = await admin.query("SELECT content FROM wa_messages WHERE contact_id = $1 AND role = 'assistant'", [c]);
  assert.deepEqual(replies.rows.map((r) => r.content), ['Il coûte 5000 FCFA.']);

  // A second run finds nothing to do.
  assert.equal(await worker.runOnce(), 0);
});

test('failure: quota refunded, row back to pending with backoff; last attempt exhausts it', { skip }, async () => {
  const c = await seedMessage(tenantB, '2377', 'wamid.2');
  const id = await seedDead(tenantB, c, 'wamid.2', 'claude_call', { waId: '2377', maxRetries: 2 });
  const { worker } = makeWorker({ claudeStatus: 529 });
  const used = async () => (await admin.query('SELECT ai_replies_used FROM tenants WHERE id = $1', [tenantB])).rows[0].ai_replies_used;
  const u0 = await used();

  await worker.runOnce();
  let d = await dead(id);
  assert.equal(d.status, 'pending');
  assert.equal(d.retry_count, 1);
  assert.match(d.error_message, /529/);
  assert.ok(d.next_attempt_at > new Date(Date.now() + 20_000), 'backoff pushes the next attempt out');
  assert.equal(await used(), u0, 'quota refunded');

  await admin.query("UPDATE wa_dead_letters SET next_attempt_at = NOW() - INTERVAL '1 second' WHERE id = $1", [id]);
  await worker.runOnce();
  d = await dead(id);
  assert.equal(d.status, 'exhausted');
  assert.equal(d.resolution, 'max_retries');
  assert.equal(d.retry_count, 2);
});

test('claim closes expired rows and reclaims rows whose lease ran out', { skip }, async () => {
  const c = await seedMessage(tenantA, '2378', 'wamid.3');
  const old = await seedDead(tenantA, c, 'wamid.3', 'claude_call', { waId: '2378', createdAt: "NOW() - INTERVAL '13 hours'" });
  const { rows } = await workerPool.query('SELECT * FROM claim_wa_dead_letters($1, 10, 300, 43200)', ['it-x']);
  assert.equal(rows.length, 0);
  const d = await dead(old);
  assert.equal(d.status, 'exhausted');
  assert.equal(d.resolution, 'expired');

  const c2 = await seedMessage(tenantA, '2379', 'wamid.4');
  const stale = await seedDead(tenantA, c2, 'wamid.4', 'claude_call', { waId: '2379' });
  await admin.query("UPDATE wa_dead_letters SET status = 'retrying', locked_by = 'dead-worker', locked_until = NOW() - INTERVAL '1 second', retry_count = 1 WHERE id = $1", [stale]);
  const re = await workerPool.query('SELECT * FROM claim_wa_dead_letters($1, 10, 300, 43200)', ['it-y']);
  assert.deepEqual(re.rows.map((r) => [Number(r.id), r.retry_count]), [[Number(stale), 2]]);
  // the dead worker can no longer finish it
  await admin.query("UPDATE wa_dead_letters SET status = 'resolved' WHERE id = $1", [stale]);
});

test('two workers claiming at once never get the same row', { skip }, async () => {
  const ids = [];
  for (let i = 0; i < 20; i += 1) {
    const c = await seedMessage(tenantB, `24${i}`, `wamid.c${i}`);
    ids.push(await seedDead(tenantB, c, `wamid.c${i}`, 'claude_call', { waId: `24${i}` }));
  }
  const claim = (w) => workerPool.query('SELECT id FROM claim_wa_dead_letters($1, 15, 300, 43200)', [w]);
  const [a, b] = await Promise.all([claim('A'), claim('B')]);
  const got = [...a.rows, ...b.rows].map((r) => Number(r.id));
  assert.equal(new Set(got).size, got.length);
  assert.equal(got.length, 20);
});

test('bad arguments to the claim are rejected', { skip }, async () => {
  await assert.rejects(workerPool.query("SELECT * FROM claim_wa_dead_letters('', 10, 300, 3600)"), /p_worker/);
  await assert.rejects(workerPool.query("SELECT * FROM claim_wa_dead_letters('w', 1000, 300, 3600)"), /p_limit/);
  await assert.rejects(workerPool.query("SELECT * FROM claim_wa_dead_letters('w', 10, 5, 3600)"), /p_lease_seconds/);
});
