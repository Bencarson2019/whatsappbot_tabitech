import crypto from 'node:crypto';
import express from 'express';
import { createRateLimiter } from './lib/security.js';
import { MAX_NUMBER_NAME, findNumber, isNumberLimit, readNumbers } from './lib/numbers.js';
import { assertMetaUrl, encryptToken, tokenFingerprint } from './lib/wa-tokens.js';

const ID_RE = /^[0-9]{1,32}$/;
const CODE_RE = /^[\x21-\x7e]{10,4096}$/;
const PIN_RE = /^[0-9]{6}$/;

/** Meta said no. The message is Meta's own; it never contains the request, which can hold the app secret. */
class GraphError extends Error {
  constructor(status, err) {
    super(err?.error_user_msg || err?.message || `Meta returned ${status}`);
    this.name = 'GraphError';
    this.status = status;
    this.code = err?.code ?? null;
  }
}

// What the owner can do about a refused registration (Meta error codes 133xxx).
const REGISTER_PROBLEMS = { 133005: 'needs_pin', 133006: 'not_verified', 133008: 'wait', 133009: 'wait', 133015: 'wait', 133016: 'blocked_72h' };

/**
 * "Connect WhatsApp" for a client's owner (public/connect.html): Meta's Embedded Signup.
 *   GET  /whatsapp          the client's numbers and whether each one really works at Meta
 *   POST /whatsapp/connect  { code, waba_id, phone_number_id } from Meta's window
 *   POST /whatsapp/finish   { phone_number_id, pin? } repeats the last steps for a number already saved
 *   POST /whatsapp/number   { phone_number_id, label, main } names a number, or makes it the main one
 * Called by registerInboxRoutes with its own helpers: the client always comes from the session. The ids in the request
 * are only believed when the token Meta gives us for the code can open them.
 * signup: { appId, appSecret, configId }, or null when connecting in a few clicks is off (status still works).
 */
export function registerConnectRoutes(router, { owner, handle, inTenant, audit }, {
  signup, keyRing, tokenResolver, getToken, graphVersion = 'v26.0', fetchImpl = fetch, timeoutMs = 20_000
}) {
  const json = express.json({ limit: '8kb' });
  const statusLimiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'connect-status', keyFn: (req) => req.staff.tenant_id });
  const connectLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 10, name: 'connect-write', keyFn: (req) => req.staff.tenant_id });

  async function graph(path, { token, method = 'GET', query, body } = {}) {
    const url = assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${path}`);
    if (query) url.search = new URLSearchParams(query).toString();
    const res = await fetchImpl(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new GraphError(res.status, data?.error);
    return data;
  }

  /** Answers a problem at Meta in place of the generic 500. */
  const withMeta = (fn) => handle(async (req, res) => {
    try {
      return await fn(req, res);
    } catch (err) {
      if (!['GraphError', 'TokenError', 'TimeoutError'].includes(err.name) && !(err instanceof TypeError && err.cause)) throw err;
      console.error('connect whatsapp: meta request failed', { tenantId: req.staff.tenant_id, code: err.code, error: err.message });
      return res.status(502).json({ error: 'meta', detail: err.name === 'GraphError' ? String(err.message).slice(0, 300) : null });
    }
  });

  const account = (req) => inTenant(req, async (client) => ({
    numbers: await readNumbers(client),
    max: (await client.query('SELECT wa_number_limit(plan_code) AS max FROM tenants WHERE id = $1::uuid', [req.staff.tenant_id])).rows[0].max,
    credentials: (await client.query(
      'SELECT waba_id, token_expires_at FROM tenant_wa_credentials WHERE tenant_id = $1::uuid', [req.staff.tenant_id]
    )).rows[0] ?? null
  }));

  const numberState = (token, id) => graph(id, { token, query: { fields: 'status,platform_type' } });
  const isRegistered = (n) => n.platform_type === 'CLOUD_API' && n.status === 'CONNECTED';

  /** Webhooks first, so a registered number never receives messages that nobody hears. Safe to repeat. */
  async function finish(token, wabaId, phoneNumberId, pin) {
    await graph(`${wabaId}/subscribed_apps`, { token, method: 'POST' });
    if (isRegistered(await numberState(token, phoneNumberId))) return 'ready';
    try {
      // A number with no PIN yet gets this one. The owner can change it in WhatsApp Manager without knowing it.
      await graph(`${phoneNumberId}/register`, {
        token, method: 'POST', body: { messaging_product: 'whatsapp', pin: pin ?? String(crypto.randomInt(1_000_000)).padStart(6, '0') }
      });
      return 'ready';
    } catch (err) {
      const problem = err.name === 'GraphError' && REGISTER_PROBLEMS[err.code];
      if (!problem) throw err;
      return problem === 'needs_pin' && pin ? 'wrong_pin' : problem;
    }
  }

  router.get('/whatsapp', ...owner, statusLimiter, handle(async (req, res) => {
    const { numbers, max, credentials } = await account(req);
    const wabaId = credentials?.waba_id;
    let token = null;
    let subscribed = null; // null = could not be checked
    let lost = false;
    if (wabaId && numbers.length) {
      try {
        token = await getToken(req.staff.tenant_id);
        if (signup) {
          const apps = (await graph(`${wabaId}/subscribed_apps`, { token })).data ?? [];
          subscribed = apps.some((a) => a.whatsapp_business_api_data?.id === signup.appId);
        }
      } catch (err) {
        lost = err.name === 'TokenError' || err.code === 190; // 190: the token was withdrawn or has expired
        console.error('connect whatsapp: status check failed', { tenantId: req.staff.tenant_id, code: err.code, error: err.message });
      }
    }
    const list = await Promise.all(numbers.map(async (n) => {
      const answer = (state) => ({ phone_number_id: n.phone_number_id, display_phone_number: n.display_phone_number, label: n.label, is_main: n.is_main, state });
      if (!wabaId) return answer('managed'); // set up by Tabitech without an account id: nothing to check here
      if (lost) return answer('lost');
      try {
        const registered = isRegistered(await numberState(token, n.phone_number_id));
        return answer(!registered || subscribed === false ? 'unfinished' : subscribed === null && signup ? 'unknown' : 'ready');
      } catch (err) {
        return answer(err.code === 190 ? 'lost' : 'unknown');
      }
    }));
    res.json({
      numbers: list, max_numbers: max, token_expires_at: credentials?.token_expires_at ?? null,
      signup: signup ? { app_id: signup.appId, config_id: signup.configId, version: graphVersion } : null
    });
  }));

  router.post('/whatsapp/connect', ...owner, connectLimiter, json, withMeta(async (req, res) => {
    if (!signup || !keyRing) return res.status(503).json({ error: 'signup_off' });
    const { code, waba_id: wabaId, phone_number_id: phoneNumberId } = req.body ?? {};
    if (typeof code !== 'string' || !CODE_RE.test(code) || !ID_RE.test(String(wabaId)) || !ID_RE.test(String(phoneNumberId))) {
      return res.status(400).json({ error: 'bad_request' });
    }
    // The code lives 30 seconds, so it is used before anything else.
    const grant = await graph('oauth/access_token', { query: { client_id: signup.appId, client_secret: signup.appSecret, code } });
    const token = grant.access_token;
    if (typeof token !== 'string' || !token) throw new GraphError(502, null);
    const expiresAt = Number(grant.expires_in) > 0 ? new Date(Date.now() + Number(grant.expires_in) * 1000).toISOString() : null;

    const inAccount = (await graph(`${wabaId}/phone_numbers`, { token, query: { fields: 'id,display_phone_number', limit: '100' } })).data ?? [];
    const number = inAccount.find((n) => String(n.id) === String(phoneNumberId));
    if (!number) return res.status(422).json({ error: 'not_shared' });

    const enc = encryptToken(keyRing, req.staff.tenant_id, token);
    const saved = await inTenant(req, async (client) => (await client.query(
      'SELECT connect_current_tenant_whatsapp($1, $2, $3, $4::text[], $5, $6, $7, $8, $9, $10::timestamptz) AS result',
      [String(wabaId), String(phoneNumberId), String(number.display_phone_number || phoneNumberId).slice(0, 32), inAccount.map((n) => String(n.id)),
        enc.keyId, enc.iv, enc.ciphertext, enc.authTag, tokenFingerprint(token), expiresAt]
    )).rows[0].result).catch((err) => { if (isNumberLimit(err)) return 'number_limit'; throw err; });
    if (saved !== 'saved') {
      audit('whatsapp_connect_refused', req, { phone_number_id: String(phoneNumberId), reason: saved });
      return res.status(409).json({ error: saved });
    }
    tokenResolver?.invalidate(req.staff.tenant_id);
    audit('whatsapp_connected', req, { phone_number_id: String(phoneNumberId), waba_id: String(wabaId), token_fingerprint: tokenFingerprint(token), token_expires_at: expiresAt });

    // The number is saved: from here on a problem is repaired with /whatsapp/finish, not by starting again.
    let state = 'unfinished';
    try {
      state = await finish(token, String(wabaId), String(phoneNumberId));
    } catch (err) {
      console.error('connect whatsapp: not finished', { tenantId: req.staff.tenant_id, code: err.code, error: err.message });
    }
    return res.json({ phone_number_id: String(phoneNumberId), state });
  }));

  router.post('/whatsapp/finish', ...owner, connectLimiter, json, withMeta(async (req, res) => {
    const { phone_number_id: phoneNumberId, pin } = req.body ?? {};
    if (typeof phoneNumberId !== 'string' || (pin != null && !PIN_RE.test(String(pin)))) return res.status(400).json({ error: 'bad_request' });
    const { numbers, credentials } = await account(req);
    if (!credentials?.waba_id || !findNumber(numbers, phoneNumberId)) return res.status(404).json({ error: 'not_found' });
    const state = await finish(await getToken(req.staff.tenant_id), credentials.waba_id, phoneNumberId, pin == null ? undefined : String(pin));
    audit('whatsapp_finish', req, { phone_number_id: phoneNumberId, state });
    return res.json({ phone_number_id: phoneNumberId, state });
  }));

  router.post('/whatsapp/number', ...owner, json, handle(async (req, res) => {
    const { phone_number_id: phoneNumberId, label = '', main = false } = req.body ?? {};
    if (typeof phoneNumberId !== 'string' || typeof label !== 'string' || label.trim().length > MAX_NUMBER_NAME || typeof main !== 'boolean') {
      return res.status(400).json({ error: 'bad_request' });
    }
    const { rows: [row] } = await inTenant(req, (client) => client.query('SELECT update_current_tenant_number($1, $2, $3) AS found', [phoneNumberId, label, main]));
    if (!row.found) return res.status(404).json({ error: 'not_found' });
    audit('whatsapp_number_changed', req, { phone_number_id: phoneNumberId, main });
    return res.json({ ok: true });
  }));
}
