// Connecting a WhatsApp number (/connect) on a real PostgreSQL, with a fake Meta. Same setup as inbox.pg.test.js:
// skipped unless INBOX_TEST_ADMIN_URL points at a throwaway database.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { registerInboxAdminRoutes, registerInboxRoutes } from '../../ingress/inbox.js';
import { registerOnboardingRoute } from '../../ingress/onboarding.js';
import { withTenant } from '../../ingress/lib/security.js';
import { createTokenResolver, parseKeyRing } from '../../ingress/lib/wa-tokens.js';
import { json } from '../unit/helpers.js';

const ADMIN_URL = process.env.INBOX_TEST_ADMIN_URL;
const skip = !ADMIN_URL && 'set INBOX_TEST_ADMIN_URL to run';
const PASSWORD = 'a long enough password';
const SECRET = 'meta-app-secret';
const signup = { appId: '111222333', appSecret: SECRET, configId: '444555666' };
const keyRing = parseKeyRing(`k1:${crypto.randomBytes(32).toString('base64')}`);
let admin; let pool; let server; let base; let A; let B; let resolver;
let logged = []; const realError = console.error; const realInfo = console.info;

// Fake Meta: a code opens one account, and a token only sees the numbers of its own account.
let accounts; let codes; let registerAnswer; let calls; let expiresIn; let dead;
const metaError = (code, status = 400) => json({ error: { code, message: `refused ${code}` } }, status);
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  assert.equal(u.origin, 'https://graph.facebook.com');
  const path = u.pathname.replace('/v26.0/', '');
  calls.push({ path, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
  if (path === 'oauth/access_token') {
    assert.equal(u.searchParams.get('client_id'), signup.appId);
    assert.equal(u.searchParams.get('client_secret'), SECRET);
    const waba = codes[u.searchParams.get('code')];
    delete codes[u.searchParams.get('code')]; // single use
    return waba ? json({ access_token: `EAAtoken-for-${waba}`, token_type: 'bearer', ...(expiresIn ? { expires_in: expiresIn } : {}) }) : metaError(100);
  }
  const waba = (init.headers.Authorization ?? '').replace('Bearer EAAtoken-for-', '');
  const account = accounts[waba];
  if (!account || dead) return metaError(190, 401);
  const [id, edge] = path.split('/');
  if (edge === 'phone_numbers') return id === waba ? json({ data: account.numbers.map((n) => ({ id: n.id, display_phone_number: n.display })) }) : metaError(100);
  if (edge === 'subscribed_apps') {
    if (id !== waba) return metaError(100);
    if (init.method === 'POST') { account.subscribed = true; return json({ success: true }); }
    return json({ data: account.subscribed ? [{ whatsapp_business_api_data: { id: signup.appId } }] : [] });
  }
  const number = account.numbers.find((n) => n.id === id);
  if (!number) return metaError(100);
  if (edge === 'register') {
    const refused = registerAnswer(JSON.parse(init.body));
    if (refused) return refused;
    number.live = true;
    return json({ success: true });
  }
  return json({ id, status: number.live ? 'CONNECTED' : 'PENDING', platform_type: number.live ? 'CLOUD_API' : 'NOT_APPLICABLE' });
};

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'x-wa-inbox': '1' }), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}
const bearer = { authorization: 'Bearer admin-test' };
const accept = async (path) => (await call(null, 'POST', '/api/inbox/set-password', { token: path.split('#invite=')[1], password: PASSWORD })).cookie;

/** A client made the way Tabitech does it, without a number. */
async function makeTenant(name) {
  const made = await call(null, 'POST', '/api/admin/tenants/onboard', { business_name: name, plan_code: 'growth', subscription_status: 'trialing', phone_number_id: '', display_phone_number: '' }, bearer);
  assert.equal(made.status, 201);
  assert.equal(made.body.phone, null);
  const { id } = made.body.tenant;
  const login = await call(null, 'POST', `/api/admin/tenants/${id}/portal-users`, { email: `${crypto.randomUUID()}@x.cm`, display_name: name }, bearer);
  return { id, owner: await accept(login.body.invite_path) };
}
const status = async (t) => (await call(t.owner, 'GET', '/api/inbox/whatsapp')).body;
const connect = (t, waba, phone, cookie = t.owner) => {
  const code = `code-${crypto.randomUUID()}`;
  codes[code] = waba;
  return call(cookie, 'POST', '/api/inbox/whatsapp/connect', { code, waba_id: waba, phone_number_id: phone });
};
const finish = (t, phone, pin) => call(t.owner, 'POST', '/api/inbox/whatsapp/finish', { phone_number_id: phone, ...(pin ? { pin } : {}) });
const stored = async (t) => (await admin.query('SELECT * FROM tenant_wa_credentials WHERE tenant_id = $1', [t.id])).rows[0];
const numbersOf = async (t) => (await admin.query('SELECT phone_number_id FROM wa_phone_numbers WHERE tenant_id = $1 ORDER BY 1', [t.id])).rows.map((r) => r.phone_number_id);

before(async () => {
  if (skip) return;
  process.env.ADMIN_API_TOKEN = 'admin-test';
  for (const name of ['error', 'info']) console[name] = (...args) => { logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
  admin = new pg.Pool({ connectionString: ADMIN_URL });
  await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_inbox_test') THEN
    CREATE ROLE wa_inbox_test LOGIN PASSWORD 'test' IN ROLE wa_bot_runtime; END IF; END $$`);
  const url = new URL(ADMIN_URL);
  url.username = 'wa_inbox_test';
  url.password = 'test';
  pool = new pg.Pool({ connectionString: url.toString() });
  await admin.query('TRUNCATE tenants CASCADE');
  resolver = createTokenResolver({ runtimePool: pool, keyRing });
  const app = express();
  const open = (_req, _res, next) => next();
  registerInboxRoutes(app, pool, { connect: { signup, keyRing, tokenResolver: resolver, getToken: resolver.getToken, fetchImpl } });
  registerInboxAdminRoutes(app, pool, { limiter: open });
  registerOnboardingRoute(app, admin, { limiter: open });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  if (skip) return;
  await admin.query('TRUNCATE tenants CASCADE');
  resolver.invalidate();
  calls = []; codes = {}; expiresIn = 0; dead = false; logged = [];
  registerAnswer = () => null;
  accounts = {
    1001: { numbers: [{ id: '5001', display: '+237 6 75 00 00 01' }, { id: '5002', display: '+237 6 75 00 00 02' }] },
    2002: { numbers: [{ id: '6001', display: '+237 6 99 00 00 01' }] }
  };
  A = await makeTenant('A');
  B = await makeTenant('B');
});
after(async () => { console.error = realError; console.info = realInfo; server?.close(); await pool?.end(); await admin?.end(); });

test('an owner connects a number: token encrypted, webhooks on, number registered, bot can route', { skip }, async () => {
  assert.equal((await call(A.owner, 'GET', '/api/inbox/me')).body.needs_number, true);
  const first = await status(A);
  assert.deepEqual(first.numbers, []);
  assert.deepEqual(first.signup, { app_id: signup.appId, config_id: signup.configId, version: 'v26.0' });

  const r = await connect(A, '1001', '5001');
  assert.deepEqual([r.status, r.body], [200, { phone_number_id: '5001', state: 'ready' }]);
  const order = calls.filter((c) => c.method === 'POST').map((c) => c.path);
  assert.deepEqual(order, ['1001/subscribed_apps', '5001/register']);
  assert.match(calls.at(-1).body.pin, /^\d{6}$/);

  assert.deepEqual((await status(A)).numbers, [{ phone_number_id: '5001', display_phone_number: '+237 6 75 00 00 01', label: null, is_main: true, state: 'ready' }]);
  assert.equal((await call(A.owner, 'GET', '/api/inbox/me')).body.needs_number, false);
  assert.equal((await admin.query("SELECT tenant_id FROM resolve_wa_tenant('5001')")).rows[0].tenant_id, A.id);
  assert.equal(await resolver.getToken(A.id), 'EAAtoken-for-1001');
  const row = await stored(A);
  assert.equal(row.waba_id, '1001');
  assert.equal(row.token_expires_at, null);
  assert.equal(row.ciphertext.includes('EAAtoken'), false);

  // Again: nothing is registered twice (Meta allows 10 registrations in 72 hours).
  calls = [];
  assert.equal((await connect(A, '1001', '5001')).body.state, 'ready');
  assert.equal(calls.some((c) => c.path.endsWith('/register')), false);
  assert.deepEqual(await numbersOf(A), ['5001']);
});

test("no client can take, see or finish another client's number", { skip }, async () => {
  await connect(A, '1001', '5001');
  const before = await stored(A);

  // B even has a valid Meta login for A's account.
  const taken = await connect(B, '1001', '5001');
  assert.deepEqual([taken.status, taken.body.error], [409, 'taken']);
  assert.equal(await stored(B), undefined);
  assert.deepEqual(await numbersOf(B), []);
  assert.deepEqual(await stored(A), before);

  assert.deepEqual((await status(B)).numbers, []);
  assert.equal((await finish(B, '5001')).status, 404);
  // Ids typed by hand, with a login for another account.
  const code = 'code-of-account-2002';
  codes[code] = '2002';
  const wrongAccount = await call(B.owner, 'POST', '/api/inbox/whatsapp/connect', { code, waba_id: '1001', phone_number_id: '5002' });
  assert.equal(wrongAccount.status, 502);
  assert.equal((await connect(B, '2002', '5002')).body.error, 'not_shared');
  assert.deepEqual(await numbersOf(B), []);
  // A tenant_id in the request changes nothing.
  codes.x1234567890 = '2002';
  await call(B.owner, 'POST', '/api/inbox/whatsapp/connect', { code: 'x1234567890', waba_id: '2002', phone_number_id: '6001', tenant_id: A.id });
  assert.deepEqual([await numbersOf(A), await numbersOf(B)], [['5001'], ['6001']]);
});

test('the database function refuses to work without a client, and the app cannot write the tables itself', { skip }, async () => {
  const sql = "SELECT connect_current_tenant_whatsapp('1', '2', 'x', '{2}', 'k1', decode(repeat('00',12),'hex'), '\\x01', decode(repeat('00',16),'hex'), '0123456789ab', NULL)";
  await assert.rejects(pool.query(sql), /no client set/);
  await assert.rejects(withTenant(pool, A.id, (c) => c.query(sql.replace("'{2}'", "'{3}'"))), /must be in the account/);
  await assert.rejects(withTenant(pool, A.id, (c) => c.query('UPDATE tenant_wa_credentials SET waba_id = NULL')), /permission denied/);
  await assert.rejects(withTenant(pool, A.id, (c) => c.query('SELECT * FROM wa_phone_numbers')), /permission denied/);
});

test('only the owner, signed in, may connect', { skip }, async () => {
  const added = await call(A.owner, 'POST', '/api/inbox/staff', { email: `${crypto.randomUUID()}@x.cm`, display_name: 'M', role: 'manager' });
  const manager = await accept(added.body.invite_path);
  for (const [cookie, expected] of [[manager, 403], [null, 401]]) {
    assert.equal((await call(cookie, 'GET', '/api/inbox/whatsapp')).status, expected);
    assert.equal((await connect(A, '1001', '5001', cookie)).status, expected);
    assert.equal((await call(cookie, 'POST', '/api/inbox/whatsapp/finish', { phone_number_id: '5001' })).status, expected);
  }
  assert.equal((await call(manager, 'GET', '/api/inbox/me')).body.needs_number, false);
  const noHeader = await fetch(`${base}/api/inbox/whatsapp/connect`, { method: 'POST', headers: { cookie: A.owner, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  assert.deepEqual(calls, []);
});

test('a number with a PIN is saved and finished with the PIN', { skip }, async () => {
  registerAnswer = ({ pin }) => (pin === '123456' ? null : metaError(133005));
  assert.equal((await connect(A, '1001', '5001')).body.state, 'needs_pin');
  assert.equal((await status(A)).numbers[0].state, 'unfinished');
  assert.equal((await finish(A, '5001', '000000')).body.state, 'wrong_pin');
  assert.equal((await finish(A, '5001', '12')).status, 400);
  assert.equal((await finish(A, '5001', '123456')).body.state, 'ready');
  assert.equal((await status(A)).numbers[0].state, 'ready');
  accounts[1001].subscribed = false;
  assert.equal((await status(A)).numbers[0].state, 'unfinished', 'registered but nobody hears its messages');
  assert.equal((await finish(A, '5001')).body.state, 'ready');
});

test('a failure at Meta after saving can be finished later; one before saving changes nothing', { skip }, async () => {
  const used = await call(A.owner, 'POST', '/api/inbox/whatsapp/connect', { code: 'expired-code', waba_id: '1001', phone_number_id: '5001' });
  assert.deepEqual([used.status, used.body.error], [502, 'meta']);
  assert.equal(await stored(A), undefined);
  registerAnswer = () => metaError(1, 500);
  assert.equal((await connect(A, '1001', '5001')).body.state, 'unfinished');
  registerAnswer = () => metaError(133016);
  assert.equal((await finish(A, '5001')).body.state, 'blocked_72h');
  registerAnswer = () => null;
  assert.equal((await finish(A, '5001')).body.state, 'ready');
});

test('a second number must be in the same account; a number Tabitech switched off stays off', { skip }, async () => {
  await connect(A, '1001', '5001');
  assert.equal((await connect(A, '1001', '5002')).body.state, 'ready');
  const other = await connect(A, '2002', '6001');
  assert.deepEqual([other.status, other.body.error], [409, 'other_account']);
  assert.equal((await stored(A)).waba_id, '1001');
  assert.deepEqual(await numbersOf(A), ['5001', '5002']);
  await admin.query("UPDATE wa_phone_numbers SET is_active = FALSE WHERE phone_number_id = '5002'");
  assert.equal((await connect(A, '1001', '5002')).body.error, 'switched_off');
});

test('a number more than the plan includes is refused and changes nothing; reconnecting still works', { skip }, async () => {
  await admin.query("UPDATE tenants SET plan_code = 'starter' WHERE id = $1", [A.id]);
  accounts[1001].numbers.push({ id: '5003', display: '+237 6 75 00 00 03' });
  await connect(A, '1001', '5001');
  await connect(A, '1001', '5002');
  const before = await stored(A);
  const refused = await connect(A, '1001', '5003');
  assert.deepEqual([refused.status, refused.body.error], [409, 'number_limit']);
  assert.deepEqual(await stored(A), before);
  assert.deepEqual(await numbersOf(A), ['5001', '5002']);
  assert.equal((await connect(A, '1001', '5002')).body.state, 'ready');
  assert.equal((await status(A)).max_numbers, 2);
});

test('two connections at once for one client never leave a number without its token', { skip }, async () => {
  const results = await Promise.all([connect(A, '1001', '5001'), connect(A, '2002', '6001')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(await numbersOf(A), [(await stored(A)).waba_id === '1001' ? '5001' : '6001']);
});

test('an expiring token shows its date, and withdrawn access is reported and repaired by reconnecting', { skip }, async () => {
  expiresIn = 60 * 24 * 3600;
  await connect(A, '1001', '5001');
  const days = (new Date((await status(A)).token_expires_at) - Date.now()) / 86_400_000;
  assert.ok(days > 59 && days <= 60);
  dead = true;
  assert.equal((await status(A)).numbers[0].state, 'lost');
  dead = false; expiresIn = 0;
  assert.equal((await connect(A, '1001', '5001')).body.state, 'ready');
  assert.equal((await status(A)).token_expires_at, null);
});

test('no answer or log line contains the code, the token or the app secret', { skip }, async () => {
  const bodies = [];
  bodies.push(await connect(A, '1001', '5001'), await call(A.owner, 'GET', '/api/inbox/whatsapp'));
  bodies.push(await call(A.owner, 'POST', '/api/inbox/whatsapp/connect', { code: 'code-secret-expired', waba_id: '1001', phone_number_id: '5001' }));
  assert.ok(logged.some((l) => l.includes('whatsapp_connected')));
  assert.doesNotMatch(JSON.stringify(bodies.map((b) => b.body)) + logged.join('\n'), /EAAtoken|meta-app-secret|code-/);
});
