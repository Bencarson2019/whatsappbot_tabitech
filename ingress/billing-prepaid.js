// Flutterwave and Tranzak: one-off (pay-per-period) payments, mainly XAF mobile money in Cameroon / CEMAC.
//
// Neither provider signs its webhooks with a timestamped HMAC the way Stripe does:
//   * Flutterwave v3 sends the dashboard "secret hash" verbatim in `verif-hash`; v4 sends
//     `flutterwave-signature` = base64(HMAC-SHA256(rawBody, secretHash)).
//   * Tranzak (TPN) echoes the dashboard "auth key" in the JSON body as `authKey`.
// Both providers tell merchants to re-query the transaction before giving value, so the webhook is only a
// trigger: amount, currency, status and our reference are read from the provider's API, never from the body.

import crypto from 'node:crypto';
import { UUID_RE, safeEqual } from './lib/security.js';
import { offerCode } from './lib/prices.js';

export const PREPAID_PROVIDERS = ['flutterwave', 'tranzak'];

// Explicit allowlists. Anything else is acknowledged (200) and ignored.
export const PREPAID_EVENTS = {
  flutterwave: new Set(['charge.completed']),
  tranzak: new Set(['REQUEST.COMPLETED'])
};

const API_TIMEOUT_MS = 10_000;

/** Retryable failure (network, 5xx, 429): the webhook answers 500 so the provider delivers again. */
export class TransientError extends Error {}

// ------------------------------------------------------------------ payment reference
// Our reference carries the tenant: `wab-<tenant uuid>-<suffix>` (≤ 64 chars). Use it as Flutterwave `tx_ref`
// and Tranzak `mchTransactionRef` when creating the payment server-side. The tenant is read back from the
// reference the provider's API returns, and the plan from the amount paid, so nothing the payer can edit
// decides the tenant or the quota.
const REF_RE = /^wab-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[A-Za-z0-9]{6,20}$/i;

/** offer = { plan, months } adds the choice made on the pay page; see matchOffer(). */
export function buildPaymentReference(tenantId, offer) {
  if (!UUID_RE.test(String(tenantId))) throw new Error('tenantId must be a UUID');
  const suffix = `${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}${offer ? offerCode(offer.plan, offer.months) : ''}`;
  return `wab-${String(tenantId).toLowerCase()}-${suffix}`;
}

export function tenantFromReference(ref) {
  const m = REF_RE.exec(String(ref ?? ''));
  return m && UUID_RE.test(m[1]) ? m[1].toLowerCase() : null;
}

/** BILLING_PLAN_MAP key for a one-off payment: "<CURRENCY>:<amount>", e.g. "XAF:15000". XAF has no minor unit. */
export function amountKey(currency, amount) {
  const n = Number(amount);
  if (!currency || !Number.isFinite(n) || n <= 0) return null;
  return `${String(currency).toUpperCase()}:${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

// ------------------------------------------------------------------ webhook authenticity
/**
 * Flutterwave. v4 `flutterwave-signature` (base64 HMAC-SHA256 of the raw body, keyed with the secret hash) is
 * checked when present; otherwise the v3 `verif-hash` header must equal the secret hash. Constant-time both ways.
 */
export function verifyFlutterwave(rawBody, headers, secretHash) {
  if (!secretHash) return false;
  const signature = headers['flutterwave-signature'];
  if (signature) {
    const expected = crypto.createHmac('sha256', secretHash).update(rawBody).digest('base64');
    return safeEqual(String(signature).trim(), expected);
  }
  const verifHash = headers['verif-hash'];
  return Boolean(verifHash) && safeEqual(String(verifHash), secretHash);
}

/** Tranzak TPN: `authKey` in the body must equal the auth key configured for the webhook, and `appId` our app. */
export function verifyTranzak(payload, authKey, appId) {
  if (!authKey || !payload || typeof payload.authKey !== 'string' || !payload.authKey) return false;
  if (!safeEqual(payload.authKey, authKey)) return false;
  return !appId || payload.appId == null || String(payload.appId) === String(appId);
}

// ------------------------------------------------------------------ provider API clients
async function callJson(fetchImpl, url, init, label, { allow401 = false } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch (err) {
    throw new TransientError(`${label}: ${err.message}`);
  }
  // 401/403 means our own key is wrong or expired: keep the provider retrying until it is fixed, or the payment is lost.
  if (res.status >= 500 || res.status === 429 || (res.status === 403 || (res.status === 401 && !allow401))) throw new TransientError(`${label}: HTTP ${res.status}`);
  let body = null;
  try {
    body = await res.json();
  } catch {
    if (res.ok) throw new TransientError(`${label}: unreadable response`);
  }
  return { status: res.status, ok: res.ok, body };
}

/** GET /v3/transactions/:id/verify with the secret key. Returns the transaction, or null if not found / refused. */
export function createFlutterwaveClient({ secretKey, baseUrl = 'https://api.flutterwave.com', fetchImpl = fetch }) {
  return {
    async verifyTransaction(id) {
      if (!/^\d{1,20}$/.test(String(id))) return null;
      const { ok, body } = await callJson(
        fetchImpl,
        `${baseUrl}/v3/transactions/${encodeURIComponent(id)}/verify`,
        { method: 'GET', headers: { Authorization: `Bearer ${secretKey}`, Accept: 'application/json' } },
        'flutterwave verify'
      );
      if (!ok || body?.status !== 'success' || !body.data) return null;
      return body.data;
    },

    /** POST /v3/payments (Flutterwave Standard). Returns the hosted checkout URL. customer.email is required. */
    async createPayment({ txRef, amount, currency, redirectUrl, email, phone, name, title }) {
      const { ok, body } = await callJson(
        fetchImpl,
        `${baseUrl}/v3/payments`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            tx_ref: txRef, amount, currency, redirect_url: redirectUrl,
            customer: { email, ...(phone ? { phonenumber: phone } : {}), ...(name ? { name } : {}) },
            customizations: { title }
          })
        },
        'flutterwave create payment'
      );
      const link = body?.data?.link;
      if (!ok || body?.status !== 'success' || !link) throw new Error(`flutterwave create payment refused: ${body?.message ?? 'no link'}`);
      return link;
    }
  };
}

/** POST /auth/token (cached until 90% of expiresIn), then GET /xp021/v1/request/details?requestId=. */
export function createTranzakClient({ appId, appKey, baseUrl = 'https://dsapi.tranzak.me', fetchImpl = fetch }) {
  let cached = null; // { token, refreshAt }

  async function token(force = false) {
    if (!force && cached && Date.now() < cached.refreshAt) return cached.token;
    const { ok, body } = await callJson(
      fetchImpl,
      `${baseUrl}/auth/token`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ appId, appKey }) },
      'tranzak token'
    );
    const t = body?.data?.token;
    if (!ok || body?.success === false || !t) throw new TransientError('tranzak token: refused');
    const ttl = Number(body.data.expiresIn) > 0 ? Number(body.data.expiresIn) : 3600;
    cached = { token: t, refreshAt: Date.now() + ttl * 900 }; // 90% of expiresIn, in ms
    return t;
  }

  async function details(requestId, bearer, lastTry = false) {
    return callJson(
      fetchImpl,
      `${baseUrl}/xp021/v1/request/details?requestId=${encodeURIComponent(requestId)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${bearer}`, 'X-App-ID': appId, Accept: 'application/json' } },
      'tranzak details',
      { allow401: !lastTry }
    );
  }

  async function authed(path, init, label) {
    const send = async (bearer, allow401) => callJson(fetchImpl, `${baseUrl}${path}`, {
      ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${bearer}`, 'X-App-ID': appId, Accept: 'application/json' }
    }, label, { allow401 });
    let res = await send(await token(), true);
    if (res.status === 401) res = await send(await token(true), false);
    return res;
  }

  return {
    /** POST /xp021/v1/request/create. Returns { requestId, paymentAuthUrl } for the payer redirect. */
    async createPaymentRequest({ amount, currencyCode, description, mchTransactionRef, returnUrl }) {
      const { ok, body } = await authed('/xp021/v1/request/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, currencyCode, description, mchTransactionRef, returnUrl })
      }, 'tranzak create request');
      const url = body?.data?.links?.paymentAuthUrl;
      if (!ok || body?.success === false || !url) throw new Error(`tranzak create request refused: ${body?.errorMsg ?? body?.message ?? 'no paymentAuthUrl'}`);
      return { requestId: body.data.requestId ?? null, paymentAuthUrl: url };
    },

    async requestDetails(requestId) {
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(String(requestId))) return null;
      let res = await details(requestId, await token());
      if (res.status === 401) res = await details(requestId, await token(true), true); // token revoked early
      if (!res.ok || res.body?.success === false || !res.body?.data) return null;
      return res.body.data;
    }
  };
}

// ------------------------------------------------------------------ verified payment
const toIso = (value) => {
  if (value == null || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Turns a verified webhook into the payment we act on, by re-reading it from the provider.
 * Returns { ignored: reason } or { eventId, eventType, eventTs, tenantId, reference, priceRef }.
 * Throws TransientError when the provider API could not be reached.
 */
export async function resolvePrepaidPayment(provider, payload, clients) {
  if (provider === 'flutterwave') {
    const eventType = payload?.event ?? payload?.type;
    if (!PREPAID_EVENTS.flutterwave.has(eventType)) return { ignored: 'event_not_handled' };
    const id = payload?.data?.id;
    if (id == null) return { ignored: 'no_transaction_id' };

    const tx = await clients.flutterwave.verifyTransaction(id);
    if (!tx) return { ignored: 'verify_failed' };
    if (String(tx.id) !== String(id)) return { ignored: 'verify_mismatch' };
    if (payload.data.tx_ref != null && tx.tx_ref !== payload.data.tx_ref) return { ignored: 'verify_mismatch' };
    if (tx.status !== 'successful') return { ignored: 'payment_not_successful' };

    return {
      eventId: `tx:${tx.id}`,
      eventType,
      eventTs: toIso(tx.created_at),
      tenantId: tenantFromReference(tx.tx_ref),
      reference: tx.tx_ref,
      priceRef: amountKey(tx.currency, tx.amount)
    };
  }

  if (provider === 'tranzak') {
    const eventType = payload?.eventType;
    if (!PREPAID_EVENTS.tranzak.has(eventType)) return { ignored: 'event_not_handled' };
    const requestId = payload?.resource?.requestId ?? payload?.resourceId;
    if (!requestId) return { ignored: 'no_request_id' };

    const req = await clients.tranzak.requestDetails(requestId);
    if (!req) return { ignored: 'verify_failed' };
    if (String(req.requestId) !== String(requestId)) return { ignored: 'verify_mismatch' };
    if (payload.resource?.mchTransactionRef != null && req.mchTransactionRef !== payload.resource.mchTransactionRef) {
      return { ignored: 'verify_mismatch' };
    }
    if (req.status !== 'SUCCESSFUL') return { ignored: 'payment_not_successful' };

    return {
      eventId: `req:${req.requestId}`,
      eventType,
      eventTs: toIso(req.transactionTime ?? payload?.resource?.transactionTime ?? payload?.creationDateTime ?? req.createdAt),
      tenantId: tenantFromReference(req.mchTransactionRef),
      reference: req.mchTransactionRef,
      priceRef: amountKey(req.currencyCode, req.amount)
    };
  }

  return { ignored: 'unknown_provider' };
}
