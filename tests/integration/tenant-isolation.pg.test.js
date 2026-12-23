// One client must never see or change another client's data (docs/security-rules.md). Runs against a real PostgreSQL
// with all migrations and the DEPLOY.md roles: scripts/ci-database.sh builds one. The rules are read from the
// database catalog, so a new table, policy, function or role is checked without editing this file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pg from 'pg';
import { withTenant } from '../../ingress/lib/security.js';
import { registerPortalRoutes } from '../../ingress/portal.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { fakeFetch, json } from '../unit/helpers.js';

const ADMIN_URL = process.env.DLQ_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set DLQ_TEST_ADMIN_URL to run';

// The only roles that may see across clients. Adding one is a security decision: update docs/security-rules.md too.
const BYPASS_ROLES = ['wa_admin', 'wa_billing_owner', 'wa_dlq_owner', 'wa_maintenance', 'wa_portal_owner'];
// Holds tenant_id but has no RLS: the app roles have no rights on it and go through resolve_wa_tenant().
const NO_RLS_TABLES = ['wa_phone_numbers'];
const APP_LOGINS = ['wa_bot_runtime', 'wa_ingress_router', 'wa_billing_app', 'wa_dlq_app'];

let admin;
let runtime;
const pools = {};
const T = {}; // T.a / T.b = { id, contact, phone }

const rows = async (sql, params) => (await admin.query(sql, params)).rows;
const q = (name) => pg.escapeIdentifier(name);

async function seed(name, secret) {
  const [{ id }] = await rows(
    "INSERT INTO tenants (business_name, system_prompt, billing_contact_wa_id) VALUES ($1, $2, '237675000000') RETURNING id",
    [name, `PROMPT ${secret}`]);
  const phone = `iso-${name}`;
  await rows("INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number) VALUES ($1, $2, '+237')", [id, phone]);
  // The same customer writes to both clients.
  const [{ id: contact }] = await rows(
    "INSERT INTO wa_contacts (tenant_id, wa_id, profile_name, bot_paused) VALUES ($1, '237699000000', $2, FALSE) RETURNING id",
    [id, secret]);
  await rows("INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content) VALUES ($1, $2, $3, 'user', $4)",
    [id, contact, `wamid.iso.${name}`, `MESSAGE ${secret}`]);
  await rows(`INSERT INTO wa_dead_letters (tenant_id, contact_id, failed_stage, error_message) VALUES ($1, $2, 'claude_call', $3)`,
    [id, contact, secret]);
  await rows(`INSERT INTO tenant_wa_credentials (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint)
    VALUES ($1, 'k1', decode(repeat('00', 12), 'hex'), decode(repeat('00', 30), 'hex'), decode(repeat('00', 16), 'hex'), 'abcdef123456')`, [id]);
  return { id, contact, phone };
}

before(async () => {
  if (skip) return;
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  for (const role of APP_LOGINS) {
    const url = new URL(ADMIN_URL);
    url.username = role;
    // One connection each, so context left behind by a transaction would be seen by the next query.
    pools[role] = new pg.Pool({ connectionString: url.toString(), max: 1 });
  }
  runtime = pools.wa_bot_runtime;
  await admin.query('TRUNCATE wa_dead_letters, wa_messages, wa_contacts, tenants CASCADE');
  T.a = await seed('A', 'secret-of-a');
  T.b = await seed('B', 'secret-of-b');
});

after(async () => {
  for (const pool of Object.values(pools)) await pool.end();
  await admin?.end();
});

/** Tables that hold client data: every table with a tenant_id column, plus tenants itself. */
const tenantTables = () => rows(`
  SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AS forced,
         CASE WHEN c.relname = 'tenants' THEN 'id' ELSE 'tenant_id' END AS key
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND (c.relname = 'tenants' OR EXISTS (
      SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))
  ORDER BY 1`);

const canUse = async (role, table, privilege) =>
  (await rows('SELECT has_any_column_privilege($1, $2::regclass, $3) AS ok', [role, `public.${q(table)}`, privilege]))[0].ok;

// ---------------------------------------------------------------- how the database is set up

test('every table with client data forces row-level security', { skip }, async () => {
  const open = (await tenantTables()).filter((t) => !t.forced).map((t) => t.name);
  assert.deepEqual(open, NO_RLS_TABLES);
  for (const table of NO_RLS_TABLES) {
    for (const role of APP_LOGINS) {
      for (const right of ['SELECT', 'INSERT', 'UPDATE']) assert.equal(await canUse(role, table, right), false, `${role} ${right} ${table}`);
    }
  }
});

test('every row-level security policy is tied to the current client', { skip }, async () => {
  const policies = await rows("SELECT tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public'");
  assert.ok(policies.length >= 6);
  for (const p of policies) {
    for (const rule of [p.qual, p.with_check].filter(Boolean)) {
      assert.match(rule, /tenant_id|\bid = /, `${p.tablename}.${p.policyname}`);
      assert.match(rule, /current_setting\('app\.current_tenant_id'/, `${p.tablename}.${p.policyname}`);
      assert.doesNotMatch(rule, /\bOR\b/, `${p.tablename}.${p.policyname} has an OR: review it by hand`);
    }
  }
});

test('only the approved roles can see across clients, and no app login can become one', { skip }, async () => {
  const bypass = await rows("SELECT rolname FROM pg_roles WHERE rolbypassrls AND NOT rolsuper AND rolname NOT LIKE 'pg\\_%' ORDER BY 1");
  assert.deepEqual(bypass.map((r) => r.rolname), BYPASS_ROLES);
  assert.deepEqual(await rows("SELECT rolname FROM pg_roles WHERE rolsuper AND rolname LIKE 'wa\\_%'"), []);
  for (const login of APP_LOGINS) {
    for (const role of BYPASS_ROLES) {
      const [{ member }] = await rows("SELECT pg_has_role($1, $2, 'MEMBER') AS member", [login, role]);
      assert.equal(member, false, `${login} is a member of ${role}`);
    }
  }
});

test('elevated functions pin search_path and are closed to PUBLIC', { skip }, async () => {
  const fns = await rows(`
    SELECT p.oid::regprocedure::text AS name, p.prosecdef, array_to_string(p.proconfig, ';') AS config, r.rolsuper AS super,
           EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS public
    FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
    WHERE p.pronamespace = 'public'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`);
  assert.ok(fns.length >= 10);
  for (const f of fns) {
    assert.equal(f.public, false, `${f.name} can be run by PUBLIC`);
    if (!f.prosecdef) continue;
    assert.match(f.config ?? '', /search_path=pg_catalog, public, pg_temp/, `${f.name} does not pin search_path`);
    assert.equal(f.super, false, `${f.name} runs as a superuser`);
  }
});

test('only the billing role can change a subscription', { skip }, async () => {
  const allowed = await rows(`
    SELECT r.rolname FROM pg_roles r, pg_proc p
    WHERE p.proname = 'apply_billing_transition' AND r.rolcanlogin AND NOT r.rolsuper
      AND has_function_privilege(r.oid, p.oid, 'EXECUTE') ORDER BY 1`);
  assert.deepEqual(allowed.map((r) => r.rolname), ['wa_billing_app']);
});

test('PUBLIC has no rights on any table or view, and views do not bypass row-level security', { skip }, async () => {
  assert.deepEqual(await rows(`
    SELECT c.relname FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm') AND a.grantee = 0`), []);
  assert.deepEqual(await rows(`
    SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
      AND (relkind = 'm' OR (relkind = 'v' AND NOT COALESCE(reloptions::text, '') ~ 'security_invoker=(true|on|1)'))`), []);
});

test('rows that point at a contact are tied to a contact of the same client', { skip }, async () => {
  const missing = await rows(`
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = c.oid AND attname = 'contact_id' AND NOT attisdropped)
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.convalidated
          AND k.confrelid = 'public.wa_contacts'::regclass
          AND (SELECT array_agg(attname::text ORDER BY attname) FROM pg_attribute
               WHERE attrelid = c.oid AND attnum = ANY (k.conkey)) = ARRAY['contact_id', 'tenant_id'])`);
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- what the app's own logins can really do

test('each login sees its current client only, and nothing without one', { skip }, async () => {
  let checked = 0;
  for (const role of APP_LOGINS) {
    for (const { name, key } of await tenantTables()) {
      const [{ ok }] = await rows('SELECT has_column_privilege($1, $2::regclass, $3, $4) AS ok', [role, `public.${q(name)}`, key, 'SELECT']);
      if (!ok) {
        await assert.rejects(pools[role].query(`SELECT ${q(key)} FROM ${q(name)}`), /permission denied/, `${role} ${name}`);
        continue;
      }
      const sql = `SELECT DISTINCT ${q(key)}::text AS id FROM ${q(name)}`;
      assert.deepEqual((await pools[role].query(sql)).rows, [], `${role} reads ${name} with no client set`);
      const seen = await withTenant(pools[role], T.a.id, async (c) => (await c.query(sql)).rows.map((r) => r.id));
      assert.ok(seen.every((id) => id === T.a.id), `${role} reads another client's rows in ${name}`);
      assert.deepEqual((await pools[role].query(sql)).rows, [], `${role} keeps the client set after the transaction`);
      checked += 1;
    }
  }
  assert.ok(checked >= 6, `only ${checked} readable tables checked`);
});

test("client A cannot add, change or attach to client B's rows", { skip }, async () => {
  const asA = (sql, params) => withTenant(runtime, T.a.id, (c) => c.query(sql, params));
  await assert.rejects(asA("INSERT INTO wa_contacts (tenant_id, wa_id) VALUES ($1, '1')", [T.b.id]), /row-level security/);
  await assert.rejects(asA("INSERT INTO wa_messages (tenant_id, contact_id, role, content) VALUES ($1, $2, 'user', 'x')", [T.b.id, T.b.contact]), /row-level security/);
  await assert.rejects(asA("INSERT INTO wa_messages (tenant_id, contact_id, role, content) VALUES ($1, $2, 'user', 'x')", [T.a.id, T.b.contact]), /fk_wa_messages_contact_tenant/);
  assert.equal((await asA("UPDATE wa_contacts SET profile_name = 'stolen' WHERE id = $1", [T.b.contact])).rowCount, 0);
  await assert.rejects(asA('UPDATE wa_contacts SET tenant_id = $1 WHERE id = $2', [T.b.id, T.a.contact]), /row-level security/);
  await assert.rejects(asA('UPDATE tenants SET plan_code = $1', ['pro']), /permission denied/);
  await assert.rejects(asA('DELETE FROM wa_messages'), /permission denied/);
  await assert.rejects(asA("UPDATE wa_messages SET content = 'rewritten'"), /permission denied/);
});

test("the portal shows one client's data and cannot touch another's contact", { skip }, async (t) => {
  const previous = process.env.ADMIN_API_TOKEN;
  process.env.ADMIN_API_TOKEN = 'isolation-test-token';
  const app = express();
  registerPortalRoutes(app, runtime);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = previous;
  });
  await rows('UPDATE wa_contacts SET bot_paused = TRUE');
  const base = `http://127.0.0.1:${server.address().port}/api/portal`;
  const headers = { Authorization: 'Bearer isolation-test-token', 'Content-Type': 'application/json' };

  const body = await (await fetch(`${base}/summary?tenant_id=${T.a.id}`, { headers })).text();
  assert.match(body, /secret-of-a/);
  assert.doesNotMatch(body, /secret-of-b/);
  assert.ok(!body.includes(T.b.id));

  const resume = await fetch(`${base}/contacts/${T.b.contact}/resume`, { method: 'POST', headers, body: JSON.stringify({ tenant_id: T.a.id }) });
  assert.equal(resume.status, 404);
  assert.equal((await rows('SELECT bot_paused FROM wa_contacts WHERE id = $1', [T.b.contact]))[0].bot_paused, true);
  await rows('UPDATE wa_contacts SET bot_paused = FALSE');
});

test("the AI is only given the client's own prompt and messages, even for a shared customer", { skip }, async () => {
  const fetchImpl = fakeFetch([
    ['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: 'Bonjour' }] })],
    [/graph\.facebook\.com/, () => json({ messages: [{ id: 'wamid.iso.out' }] })]
  ]);
  const pipeline = createPipeline({
    runtimePool: runtime, ingressPool: pools.wa_ingress_router, fetchImpl,
    config: { whatsappToken: 'tok', graphVersion: 'v26.0', anthropicApiKey: 'ak', anthropicModel: 'm' }
  });
  await pipeline.processEvent({ phoneNumberId: T.a.phone, waId: '237699000000', wamid: 'wamid.iso.in', kind: 'text', textBody: 'Salut' });

  const sent = fetchImpl.calls.find((c) => c.url.startsWith('https://api.anthropic.com/')).init.body;
  assert.match(sent, /PROMPT secret-of-a/);
  assert.match(sent, /MESSAGE secret-of-a/);
  assert.doesNotMatch(sent, /secret-of-b/);
  const [{ n }] = await rows('SELECT count(*)::int AS n FROM wa_messages WHERE tenant_id = $1', [T.b.id]);
  assert.equal(n, 1);
});
