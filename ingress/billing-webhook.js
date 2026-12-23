import crypto from 'node:crypto';
import express from 'express';
import { UUID_RE, createRateLimiter, logSecurityEvent } from './lib/security.js';
import {
  PREPAID_PROVIDERS, TransientError, createFlutterwaveClient, createTranzakClient, resolvePrepaidPayment,
  verifyFlutterwave, verifyTranzak
} from './billing-prepaid.js';
import { matchOffer, parseYearlyPrices, planPrices } from './lib/prices.js';

const STRIPE_TOLERANCE_SECONDS = 300;

// Quotas are decided server-side from the provider's price/plan id, never from customer-editable metadata.
export const PLAN_QUOTAS = { starter: 1000, growth: 3500, pro: 12000 };

// Explicit event allowlists. Anything not listed is acknowledged and ignored.
const ACTIONS = {
  stripe: {
    'invoice.paid': 'renew',
    'invoice.payment_failed': 'past_due',
    'customer.subscription.updated': 'upgrade',
    'customer.subscription.deleted': 'cancel'
  },
  paystack: {
    'charge.success': 'renew',
    'invoice.payment_failed': 'past_due',
    'subscription.create': 'upgrade',
    'subscription.disable': 'cancel'
  }
};

function hexEqual(a, b) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Stripe: header `t=<unix>,v1=<hmac>[,v1=...]`, HMAC-SHA256 over `${t}.${rawBody}`, with a replay tolerance. */
export function verifyStripe(rawBody, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !signatures.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowSeconds - Number(t)) > STRIPE_TOLERANCE_SECONDS) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return signatures.some((sig) => hexEqual(sig, expected));
}

/** Paystack: HMAC-SHA512 of the raw body keyed with the secret key, hex, in `x-paystack-signature`. */
export function verifyPaystack(rawBody, header, secret) {
  if (!header) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  return hexEqual(header.toLowerCase(), expected);
}

const toIso = (seconds) => (Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? new Date(Number(seconds) * 1000).toISOString() : null);

function extract(provider, payload) {
  if (provider === 'stripe') {
    const obj = payload?.data?.object ?? {};
    const isSubscription = String(payload?.type).startsWith('customer.subscription.');
    const line = obj.lines?.data?.[0];
    const item = obj.items?.data?.[0];
    // API versions from 2025-03-31 moved these fields; the first path in each pair is the current one.
    const parent = obj.parent?.subscription_details;
    const price = line?.pricing?.price_details?.price ?? line?.price ?? item?.price;
    return {
      eventId: payload?.id,
      eventType: payload?.type,
      eventTs: toIso(payload?.created),
      tenantId: obj.metadata?.tenant_id ?? parent?.metadata?.tenant_id ?? obj.subscription_details?.metadata?.tenant_id ?? line?.metadata?.tenant_id,
      subscriptionId: isSubscription ? obj.id : parent?.subscription ?? obj.subscription ?? null,
      priceRef: typeof price === 'string' ? price : price?.id ?? null,
      periodStart: toIso(line?.period?.start ?? item?.current_period_start ?? obj.current_period_start),
      periodEnd: toIso(line?.period?.end ?? item?.current_period_end ?? obj.current_period_end)
    };
  }
  const data = payload?.data ?? {};
  return {
    eventId: data.id != null ? `${payload?.event}:${data.id}` : data.reference ? `${payload?.event}:${data.reference}` : null,
    eventType: payload?.event,
    eventTs: data.paid_at ?? data.createdAt ?? data.created_at ?? null,
    tenantId: data.metadata?.tenant_id,
    subscriptionId: data.subscription?.subscription_code ?? data.subscription_code ?? null,
    priceRef: data.plan?.plan_code ?? data.plan_object?.plan_code ?? null,
    periodStart: null,
    periodEnd: null
  };
}

/**
 * @param app   express app
 * @param pool  pg Pool connected as a role that was granted wa_billing_webhook
 * @param opts  { env = process.env, fetchImpl = fetch } (overridable for tests)
 *
 * Env (each provider is enabled only when all of its variables are set):
 *   stripe:      STRIPE_WEBHOOK_SECRET
 *   paystack:    PAYSTACK_WEBHOOK_SECRET
 *   flutterwave: FLUTTERWAVE_WEBHOOK_HASH (dashboard "secret hash"), FLUTTERWAVE_SECRET_KEY (API re-verification),
 *                optional FLUTTERWAVE_API_BASE
 *   tranzak:     TRANZAK_WEBHOOK_AUTH_KEY (webhook auth key), TRANZAK_APP_ID, TRANZAK_APP_KEY,
 *                optional TRANZAK_API_BASE (https://sandbox.dsapi.tranzak.me for sandbox)
 *   BILLING_PLAN_MAP = JSON {"<price or plan id>" | "<CURRENCY>:<amount>": "starter|growth|pro"}
 *     Subscription providers map their price/plan id; prepaid providers map the exact amount paid, e.g. "XAF:15000".
 *   BILLING_YEARLY_PRICES = JSON {"starter": <amount for 12 months>, ...} in BILLING_CURRENCY (default XAF), prepaid only.
 *     Optional: without it no yearly plan is offered.
 */
export function registerBillingWebhook(app, pool, { env = process.env, fetchImpl = fetch } = {}) {
  // Returns { enabled, clients, planMap, monthPrices, yearlyPrices, quotas } for the checkout and notice sender.
  const secrets = {
    stripe: env.STRIPE_WEBHOOK_SECRET,
    paystack: env.PAYSTACK_WEBHOOK_SECRET,
    flutterwave: env.FLUTTERWAVE_WEBHOOK_HASH && env.FLUTTERWAVE_SECRET_KEY ? env.FLUTTERWAVE_WEBHOOK_HASH : undefined,
    tranzak: env.TRANZAK_WEBHOOK_AUTH_KEY && env.TRANZAK_APP_ID && env.TRANZAK_APP_KEY ? env.TRANZAK_WEBHOOK_AUTH_KEY : undefined
  };
  const enabled = Object.keys(secrets).filter((p) => secrets[p]);
  if (!enabled.length) throw new Error('Billing webhook enabled but no billing provider is fully configured');
  for (const p of Object.keys(secrets)) if (!secrets[p]) console.warn(`billing: ${p} webhook disabled (not configured)`);

  const clients = {
    flutterwave: secrets.flutterwave
      ? createFlutterwaveClient({ secretKey: env.FLUTTERWAVE_SECRET_KEY, baseUrl: env.FLUTTERWAVE_API_BASE || undefined, fetchImpl })
      : null,
    tranzak: secrets.tranzak
      ? createTranzakClient({ appId: env.TRANZAK_APP_ID, appKey: env.TRANZAK_APP_KEY, baseUrl: env.TRANZAK_API_BASE || undefined, fetchImpl })
      : null
  };

  let planMap = {};
  try {
    planMap = JSON.parse(env.BILLING_PLAN_MAP || '{}');
  } catch {
    throw new Error('BILLING_PLAN_MAP must be valid JSON');
  }
  if (PREPAID_PROVIDERS.some((p) => secrets[p]) && !Object.keys(planMap).some((k) => /^[A-Z]{3}:\d/.test(k))) {
    console.warn('billing: Flutterwave/Tranzak enabled but BILLING_PLAN_MAP has no "<CURRENCY>:<amount>" keys; payments will be ignored');
  }

  const currency = (env.BILLING_CURRENCY || 'XAF').toUpperCase();
  const monthPrices = planPrices(planMap, currency);
  const yearlyPrices = parseYearlyPrices(env.BILLING_YEARLY_PRICES, monthPrices);

  const limiter = createRateLimiter({ windowMs: 60_000, max: 300, name: 'billing' });

  const transition = (provider, evt, action, planCode, quota, payloadHash) =>
    pool.query(
      'SELECT * FROM apply_billing_transition($1,$2,$3,$4,$5::uuid,$6,$7::timestamptz,$8,$9::int,$10::timestamptz,$11::timestamptz,$12)',
      [
        provider, evt.eventId, evt.eventType, action, evt.tenantId, evt.subscriptionId ?? null,
        evt.eventTs ?? new Date().toISOString(), planCode, quota, evt.periodStart ?? null, evt.periodEnd ?? null, payloadHash
      ]
    );

  app.post('/webhooks/billing/:provider', limiter, express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const { provider } = req.params;
    if (!enabled.includes(provider)) return res.status(404).json({ error: 'Unknown provider' });
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Expected application/json' });

    const secret = secrets[provider];
    // Header-based schemes are checked before parsing. Tranzak carries its key in the body, checked right after.
    let valid = true;
    if (provider === 'stripe') valid = verifyStripe(req.body, req.get('stripe-signature'), secret);
    else if (provider === 'paystack') valid = verifyPaystack(req.body, req.get('x-paystack-signature'), secret);
    else if (provider === 'flutterwave') {
      valid = verifyFlutterwave(req.body, { 'flutterwave-signature': req.get('flutterwave-signature'), 'verif-hash': req.get('verif-hash') }, secret);
    }
    if (!valid) {
      logSecurityEvent('webhook_signature_invalid', req);
      return res.status(401).send('Invalid billing signature');
    }

    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    if (provider === 'tranzak' && !verifyTranzak(payload, secret, env.TRANZAK_APP_ID)) {
      logSecurityEvent('webhook_signature_invalid', req);
      return res.status(401).send('Invalid billing signature');
    }

    const payloadHash = crypto.createHash('sha256').update(req.body).digest('hex');

    if (PREPAID_PROVIDERS.includes(provider)) {
      let evt;
      try {
        evt = await resolvePrepaidPayment(provider, payload, clients);
      } catch (err) {
        if (err instanceof TransientError) {
          console.error('billing verify unavailable', { provider, error: err.message });
        } else {
          console.error('billing verify error', { provider, error: err.message });
        }
        return res.status(500).json({ error: 'Temporary failure' }); // provider will retry
      }
      if (evt.ignored) {
        if (evt.ignored.startsWith('verify_')) console.warn('billing: payment could not be verified', { provider, reason: evt.ignored });
        return res.status(200).json({ ignored: true, reason: evt.ignored });
      }
      if (!evt.tenantId) return res.status(200).json({ ignored: true, reason: 'no_tenant' });

      const offer = matchOffer(evt.priceRef, evt.reference, { planMap, yearlyPrices, currency });
      const quota = PLAN_QUOTAS[offer.plan] ?? null;
      if (quota == null) {
        // Paid, but not an amount we sell: needs a human (refund or manual credit), never a silent renewal.
        console.warn('billing: prepaid amount matches no plan', { provider, eventId: evt.eventId, tenantId: evt.tenantId, priceRef: evt.priceRef });
        return res.status(200).json({ ignored: true, reason: offer.problem ?? 'unknown_amount' });
      }
      try {
        const { rows } = await pool.query(
          'SELECT * FROM apply_prepaid_payment($1,$2,$3,$4::uuid,$5::timestamptz,$6,$7::int,$8::int,$9::jsonb,$10)',
          [provider, evt.eventId, evt.eventType, evt.tenantId, evt.eventTs ?? new Date().toISOString(), offer.plan, quota,
            offer.months, JSON.stringify(monthPrices), payloadHash]
        );
        return res.status(200).json(rows[0] ?? { ok: true });
      } catch (err) {
        console.error('billing transition failed', { provider, eventId: evt.eventId, error: err.message });
        return res.status(500).json({ error: 'Temporary failure' });
      }
    }

    const evt = extract(provider, payload);
    const action = ACTIONS[provider][evt.eventType];
    if (!action || !evt.eventId) return res.status(200).json({ ignored: true });
    if (!evt.tenantId || !UUID_RE.test(String(evt.tenantId))) return res.status(200).json({ ignored: true, reason: 'no_tenant' });

    const planCode = evt.priceRef ? planMap[evt.priceRef] ?? null : null;
    const quota = planCode ? PLAN_QUOTAS[planCode] ?? null : null;

    // Only a price we sell buys time. Otherwise any small charge carrying a tenant_id would renew that tenant.
    if ((action === 'renew' || action === 'upgrade') && quota == null) {
      console.warn('billing: price matches no plan', { provider, eventId: evt.eventId, tenantId: evt.tenantId, priceRef: evt.priceRef });
      return res.status(200).json({ ignored: true, reason: 'unknown_price' });
    }

    try {
      const { rows } = await transition(provider, evt, action, planCode, quota, payloadHash);
      // Business-level outcomes (duplicate, stale, mismatch) are final: 200 so the provider stops retrying.
      return res.status(200).json(rows[0] ?? { ok: true });
    } catch (err) {
      console.error('billing transition failed', { provider, eventId: evt.eventId, error: err.message });
      return res.status(500).json({ error: 'Temporary failure' }); // provider will retry
    }
  });

  // Shared with the "Pay now" checkout and the billing-notice sender.
  return { enabled, clients, planMap, monthPrices, yearlyPrices, quotas: PLAN_QUOTAS };
}
