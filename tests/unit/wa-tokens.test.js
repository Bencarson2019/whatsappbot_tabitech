import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import {
  TokenError, assertMetaUrl, createTokenResolver, decryptToken, encryptToken, parseKeyRing, tokenFingerprint
} from '../../ingress/lib/wa-tokens.js';
import { createPipeline, parseWebhookPayload } from '../../ingress/pipeline.js';
import { registerWhatsAppTokenRoutes } from '../../ingress/whatsapp-tokens-admin.js';
import { fakeFetch, fakePool, json } from './helpers.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const k = () => crypto.randomBytes(32).toString('base64');
const K1 = k();
const K2 = k();
const TENANT_TOKEN = 'EAATenantOwnToken0123456789abcdef';
const ring = parseKeyRing(`k2:${K2},k1:${K1}`);

const asRow = (enc) => ({ key_id: enc.keyId, iv: enc.iv, ciphertext: enc.ciphertext, auth_tag: enc.authTag });

test('parseKeyRing: first key is active, bad input fails at boot', () => {
  assert.equal(parseKeyRing(undefined), null);
  assert.equal(parseKeyRing('  '), null);
  assert.equal(ring.activeKeyId, 'k2');
  assert.equal(ring.keys.size, 2);
  assert.throws(() => parseKeyRing(`k1:${Buffer.alloc(16).toString('base64')}`), /32 bytes/);
  assert.throws(() => parseKeyRing(`bad id:${K1}`), /key_id/);
  assert.throws(() => parseKeyRing(`k1:${K1},k1:${K2}`), /duplicate/);
  assert.throws(() => parseKeyRing(K1), /key_id/);
});

test('encrypt/decrypt round-trips, ciphertext does not contain the token, IVs are unique', () => {
  const a = encryptToken(ring, T1, TENANT_TOKEN);
  const b = encryptToken(ring, T1, TENANT_TOKEN);
  assert.equal(a.keyId, 'k2');
  assert.notDeepEqual(a.iv, b.iv);
  assert.equal(a.ciphertext.includes(Buffer.from(TENANT_TOKEN)), false);
  assert.equal(decryptToken(ring, T1, asRow(a)), TENANT_TOKEN);
});

test('ciphertext is bound to its tenant and its key', () => {
  const row = asRow(encryptToken(ring, T1, TENANT_TOKEN));
  assert.throws(() => decryptToken(ring, T2, row), TokenError);
  const tampered = { ...row, ciphertext: Buffer.from(row.ciphertext) };
  tampered.ciphertext[0] ^= 1;
  assert.throws(() => decryptToken(ring, T1, tampered), /failed to decrypt/);
  assert.throws(() => decryptToken(parseKeyRing(`k1:${K1}`), T1, row), /unknown key id "k2"/);
  assert.throws(() => decryptToken(null, T1, row), /not configured/);
  // An old key still decrypts after rotation.
  const old = asRow(encryptToken(parseKeyRing(`k1:${K1}`), T1, TENANT_TOKEN));
  assert.equal(decryptToken(ring, T1, old), TENANT_TOKEN);
});

test('assertMetaUrl only allows https graph.facebook.com', () => {
  assert.equal(assertMetaUrl('https://graph.facebook.com/v26.0/123/messages').hostname, 'graph.facebook.com');
  for (const bad of [
    'http://graph.facebook.com/x', 'https://graph.facebook.com.evil.io/x', 'https://evil.io/graph.facebook.com',
    'https://user:pw@graph.facebook.com/x', 'https://graph.facebook.com:8443/x', 'not a url'
  ]) assert.throws(() => assertMetaUrl(bad), TokenError, bad);
});

test('resolver: tenant token, global fallback, caching, and no silent fallback on a broken row', async () => {
  const rows = { [T1]: asRow(encryptToken(ring, T1, TENANT_TOKEN)) };
  let pool;
  pool = fakePool((sql, params) => {
    if (sql.includes('FROM tenant_wa_credentials')) {
      assert.equal(pool.log.findLast((q) => q.sql.includes('set_config')).params[0], params[0]);
      return rows[params[0]] ? [rows[params[0]]] : [];
    }
    return [];
  });
  let clock = 0;
  const r = createTokenResolver({ runtimePool: pool, keyRing: ring, fallbackToken: 'GLOBAL', ttlMs: 1000, now: () => clock });
  assert.deepEqual(await r.resolve(T1), { token: TENANT_TOKEN, source: 'tenant' });
  assert.deepEqual(await r.resolve(T2), { token: 'GLOBAL', source: 'global' });
  const reads = () => pool.log.filter((q) => q.sql.includes('FROM tenant_wa_credentials')).length;
  assert.equal(reads(), 2);
  await r.getToken(T1);
  assert.equal(reads(), 2, 'cached');
  clock = 1001;
  await r.getToken(T1);
  assert.equal(reads(), 3, 'expired');
  r.invalidate(T2);
  rows[T2] = { ...asRow(encryptToken(ring, T1, 'x'.repeat(30))) }; // encrypted for another tenant
  await assert.rejects(r.getToken(T2), TokenError);

  const noFallback = createTokenResolver({ runtimePool: pool, keyRing: ring, fallbackToken: null });
  await assert.rejects(noFallback.getToken('33333333-3333-4333-8333-333333333333'), /WHATSAPP_TOKEN is not set/);
});

// ----------------------------------------------------------------------------------------------- pipeline

const AUDIO = Buffer.from('OggS fake');
const SHA = crypto.createHash('sha256').update(AUDIO).digest('hex');

function pipelineSetup({ resolver }) {
  const pool = fakePool((sql) => {
    if (sql.includes('resolve_wa_tenant')) return [{ tenant_id: T1, system_prompt: 'p' }];
    if (sql.includes('SELECT EXISTS')) return [{ seen: false }];
    if (sql.includes('WITH upserted_contact')) return [{ contact_id: 'c1', is_new_message: true, should_pause_bot: false }];
    if (sql.includes('SELECT role, content, metadata')) return [{ role: 'user', content: 'hi', metadata: {} }];
    if (sql.includes('consume_tenant_ai_quota')) return [{ allowed: true }];
    return [];
  });
  const fetchImpl = fakeFetch([
    [/graph\.facebook\.com\/v26\.0\/media1/, () => json({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'audio/ogg', sha256: SHA })],
    ['https://lookaside.fbsbx.com/', () => new Response(AUDIO, { headers: { 'content-type': 'audio/ogg' } })],
    [/graph\.facebook\.com\/v26\.0\/pn1\/messages/, () => json({ messages: [{ id: 'wamid.OUT' }] })],
    ['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: 'Bonjour' }] })]
  ]);
  const pipeline = createPipeline({
    runtimePool: pool, fetchImpl, tokenResolver: resolver,
    transcriber: { name: 'mock', transcribe: async () => ({ text: 'bonjour' }) },
    config: { whatsappToken: 'GLOBAL', anthropicApiKey: 'ak', anthropicModel: 'm' }
  });
  return { pool, fetchImpl, pipeline };
}

const payload = (type) => ({ entry: [{ changes: [{ value: {
  metadata: { phone_number_id: 'pn1' }, contacts: [{ profile: { name: 'A' } }],
  messages: [type === 'audio'
    ? { from: '2376', id: 'wamid.A', type: 'audio', audio: { id: 'media1', mime_type: 'audio/ogg' } }
    : { from: '2376', id: 'wamid.T', type: 'text', text: { body: 'hi' } }]
} }] }] });

test('pipeline sends replies and downloads media with the tenant token', async () => {
  const resolver = { getToken: async (t) => (t === T1 ? TENANT_TOKEN : 'GLOBAL') };
  const { fetchImpl, pipeline } = pipelineSetup({ resolver });
  await pipeline.processEvent(parseWebhookPayload(payload('audio')).messages[0]);
  const meta = fetchImpl.calls.filter((c) => /graph\.facebook\.com|fbsbx/.test(c.url));
  assert.equal(meta.length, 3, 'media lookup, download, send');
  for (const c of meta) assert.equal(c.init.headers.Authorization, `Bearer ${TENANT_TOKEN}`);
  const anthropic = fetchImpl.calls.find((c) => c.url.includes('anthropic'));
  assert.equal(JSON.stringify(anthropic.init).includes(TENANT_TOKEN), false);
});

test('pipeline: token failure dead-letters the send, refunds quota, sends nothing', async () => {
  const resolver = { getToken: async () => { throw new TokenError('tenant WhatsApp token failed to decrypt'); } };
  const { pool, fetchImpl, pipeline } = pipelineSetup({ resolver });
  await pipeline.processEvent(parseWebhookPayload(payload('text')).messages[0]);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('pn1/messages')).length, 0);
  const dl = pool.log.filter((q) => q.sql.includes('INSERT INTO wa_dead_letters'));
  assert.deepEqual(dl.map((q) => q.params[3]), ['whatsapp_send']);
  assert.equal(pool.log.filter((q) => q.sql.includes('refund_tenant_ai_quota')).length, 1);
});

test('pipeline without a resolver keeps using the global token', async () => {
  const { fetchImpl, pipeline } = pipelineSetup({ resolver: null });
  await pipeline.processEvent(parseWebhookPayload(payload('text')).messages[0]);
  const send = fetchImpl.calls.find((c) => c.url.includes('pn1/messages'));
  assert.equal(send.init.headers.Authorization, 'Bearer GLOBAL');
});

// ----------------------------------------------------------------------------------------------- admin API

async function adminServer({ phones = ['pn1'], graphStatus = 200, keyRing = ring } = {}) {
  process.env.ADMIN_API_TOKEN = 'admin-secret';
  const store = new Map();
  const pool = fakePool((sql, params) => {
    if (sql.startsWith('SELECT id FROM tenants')) return params[0] === T1 ? [{ id: T1 }] : [];
    if (sql.includes('FROM wa_phone_numbers')) return phones.map((p) => ({ phone_number_id: p }));
    if (sql.includes('INSERT INTO tenant_wa_credentials')) {
      const [tenantId, keyId, iv, ciphertext, authTag, fp, waba, verified] = params;
      const rotated = store.has(tenantId);
      store.set(tenantId, { tenant_id: tenantId, key_id: keyId, iv, ciphertext, auth_tag: authTag, token_fingerprint: fp, waba_id: waba, last_verified_at: verified, updated_at: 'now' });
      return [{ ...store.get(tenantId), rotated }];
    }
    if (sql.includes('SELECT key_id, token_fingerprint')) return store.has(params[0]) ? [store.get(params[0])] : [];
    if (sql.startsWith('DELETE FROM tenant_wa_credentials')) {
      const row = store.get(params[0]);
      store.delete(params[0]);
      return row ? [row] : [];
    }
    if (sql.includes('WHERE key_id <> $1')) return [...store.values()].filter((r) => r.key_id !== params[0]);
    if (sql.startsWith('UPDATE tenant_wa_credentials')) {
      Object.assign(store.get(params[0]), { key_id: params[1], iv: params[2], ciphertext: params[3], auth_tag: params[4] });
    }
    return [];
  });
  const fetchImpl = fakeFetch([[/^https:\/\/graph\.facebook\.com\/v26\.0\/pn1\?fields=id$/, () => json({ id: 'pn1' }, graphStatus)]]);
  const invalidated = [];
  const app = express();
  registerWhatsAppTokenRoutes(app, pool, { keyRing, fetchImpl, tokenResolver: { invalidate: (t) => invalidated.push(t) } });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, body, auth = 'admin-secret') => fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
  return { store, fetchImpl, invalidated, call, close: () => new Promise((r) => server.close(r)) };
}

test('admin: set, read status, rotate, delete; token never returned or logged', async (t) => {
  const s = await adminServer();
  t.after(s.close);
  const logs = [];
  const orig = { info: console.info, error: console.error };
  console.info = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  t.after(() => Object.assign(console, orig));
  const path = `/api/admin/tenants/${T1}/whatsapp-token`;

  assert.equal((await s.call('PUT', path, { access_token: TENANT_TOKEN }, null)).status, 401);
  assert.deepEqual(await (await s.call('GET', path)).json(), { uses: 'global_token' });

  const set = await s.call('PUT', path, { access_token: TENANT_TOKEN, waba_id: '123456' });
  const setText = await set.text();
  assert.equal(set.status, 200, setText);
  assert.equal(setText.includes(TENANT_TOKEN), false);
  const body = JSON.parse(setText);
  assert.equal(body.uses, 'tenant_token');
  assert.equal(body.token_fingerprint, tokenFingerprint(TENANT_TOKEN));
  assert.equal(body.key_id, 'k2');
  assert.ok(body.last_verified_at);
  assert.equal(s.fetchImpl.calls[0].init.headers.Authorization, `Bearer ${TENANT_TOKEN}`);
  assert.equal(decryptToken(ring, T1, s.store.get(T1)), TENANT_TOKEN);
  assert.deepEqual(s.invalidated, [T1]);

  const status = await (await s.call('GET', path)).text();
  assert.equal(status.includes(TENANT_TOKEN), false);
  assert.equal(JSON.parse(status).waba_id, '123456');

  const rotated = 'EAARotatedToken9876543210zyxwvu';
  assert.equal((await s.call('PUT', path, { access_token: rotated })).status, 200);
  assert.equal(decryptToken(ring, T1, s.store.get(T1)), rotated);
  assert.ok(logs.some((l) => l.includes('wa_token_rotated')));

  const del = await (await s.call('DELETE', path)).json();
  assert.deepEqual(del, { removed: true, uses: 'global_token' });
  assert.equal(s.store.size, 0);

  // Malformed JSON carrying a token is rejected without echoing or logging it.
  const bad = await s.call('PUT', path, `{"access_token":"${TENANT_TOKEN}"`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.text()).includes(TENANT_TOKEN), false);

  for (const line of logs) {
    assert.equal(line.includes(TENANT_TOKEN), false, line);
    assert.equal(line.includes(rotated), false, line);
  }
});

test('admin: input validation, verification failures, missing keys', async (t) => {
  const s = await adminServer({ graphStatus: 401 });
  t.after(s.close);
  const path = `/api/admin/tenants/${T1}/whatsapp-token`;
  assert.equal((await s.call('PUT', '/api/admin/tenants/not-a-uuid/whatsapp-token', { access_token: TENANT_TOKEN })).status, 400);
  assert.equal((await s.call('PUT', path, { access_token: 'short' })).status, 400);
  assert.equal((await s.call('PUT', path, { access_token: 'EAA has spaces in it 0123456789' })).status, 400);
  assert.equal((await s.call('PUT', path, { access_token: TENANT_TOKEN, waba_id: 'abc' })).status, 400);
  assert.equal((await s.call('PUT', `/api/admin/tenants/${T2}/whatsapp-token`, { access_token: TENANT_TOKEN })).status, 404);

  const rejected = await s.call('PUT', path, { access_token: TENANT_TOKEN });
  assert.equal(rejected.status, 422);
  assert.equal((await rejected.json()).reason, 'graph_status_401');
  assert.equal(s.store.size, 0, 'nothing stored when Meta refuses the token');

  const skipped = await (await s.call('PUT', path, { access_token: TENANT_TOKEN, skip_verification: true })).json();
  assert.equal(skipped.uses, 'tenant_token');
  assert.equal(skipped.last_verified_at, null);

  const noPhones = await adminServer({ phones: [] });
  t.after(noPhones.close);
  assert.equal((await noPhones.call('PUT', path, { access_token: TENANT_TOKEN })).status, 409);

  const noKeys = await adminServer({ keyRing: null });
  t.after(noKeys.close);
  assert.equal((await noKeys.call('PUT', path, { access_token: TENANT_TOKEN })).status, 503);
});

test('admin: re-encrypt moves rows to the active key', async (t) => {
  const s = await adminServer();
  t.after(s.close);
  const old = encryptToken(parseKeyRing(`k1:${K1}`), T1, TENANT_TOKEN);
  s.store.set(T1, { tenant_id: T1, ...asRow(old), token_fingerprint: tokenFingerprint(TENANT_TOKEN) });
  const res = await (await s.call('POST', '/api/admin/whatsapp-tokens/reencrypt')).json();
  assert.deepEqual(res, { active_key_id: 'k2', reencrypted: 1, failed_tenant_ids: [] });
  assert.equal(s.store.get(T1).key_id, 'k2');
  assert.equal(decryptToken(parseKeyRing(`k2:${K2}`), T1, s.store.get(T1)), TENANT_TOKEN);
  assert.deepEqual(s.invalidated, [undefined]);
});
