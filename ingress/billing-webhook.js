import crypto from 'node:crypto';
import express from 'express';
import { UUID_RE, createRateLimiter } from './lib/security.js';

const STRIPE_TOLERANCE_SECONDS = 300;

// Quotas are decided server-side from the provider's price/plan id, never from customer-editable metadata.
const PLAN_QUOTAS = { starter: 1000, growth: 3500, pro: 12000 };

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
    const price = line?.price ?? obj.items?.data?.[0]?.price;
    return {
      eventId: payload?.id,
      eventType: payload?.type,
      eventTs: toIso(payload?.created),
      tenantId: obj.metadata?.tenant_id ?? obj.subscription_details?.metadata?.tenant_id ?? line?.metadata?.tenant_id,
      subscriptionId: isSubscription ? obj.id : obj.subscription ?? null,
      priceRef: price?.id ?? null,
      periodStart: toIso(line?.period?.start ?? obj.current_period_start),
      periodEnd: toIso(line?.period?.end ?? obj.current_period_end)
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
 * Env: STRIPE_WEBHOOK_SECRET and/or PAYSTACK_WEBHOOK_SECRET (at least one), BILLING_PLAN_MAP = JSON {"<price or plan id>": "starter|growth|pro"}
 */
export function registerBillingWebhook(app, pool) {
  const secrets = { stripe: process.env.STRIPE_WEBHOOK_SECRET, paystack: process.env.PAYSTACK_WEBHOOK_SECRET };
  const enabled = Object.keys(secrets).filter((p) => secrets[p]);
  if (!enabled.length) throw new Error('Billing webhook enabled but neither STRIPE_WEBHOOK_SECRET nor PAYSTACK_WEBHOOK_SECRET is set');
  for (const p of Object.keys(secrets)) if (!secrets[p]) console.warn(`billing: ${p} webhook disabled (no secret configured)`);

  let planMap = {};
  try {
    planMap = JSON.parse(process.env.BILLING_PLAN_MAP || '{}');
  } catch {
    throw new Error('BILLING_PLAN_MAP must be valid JSON');
  }

  const limiter = createRateLimiter({ windowMs: 60_000, max: 300, name: 'billing' });

  app.post('/webhooks/billing/:provider', limiter, express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const { provider } = req.params;
    if (!enabled.includes(provider)) return res.status(404).json({ error: 'Unknown provider' });
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Expected application/json' });

    const secret = secrets[provider];
    const valid = provider === 'stripe'
      ? verifyStripe(req.body, req.get('stripe-signature'), secret)
      : verifyPaystack(req.body, req.get('x-paystack-signature'), secret);
    if (!valid) return res.status(401).send('Invalid billing signature');

    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON' });
    }

    const evt = extract(provider, payload);
    const action = ACTIONS[provider][evt.eventType];
    if (!action || !evt.eventId) return res.status(200).json({ ignored: true });
    if (!evt.tenantId || !UUID_RE.test(String(evt.tenantId))) return res.status(200).json({ ignored: true, reason: 'no_tenant' });

    const planCode = evt.priceRef ? planMap[evt.priceRef] ?? null : null;
    const quota = planCode ? PLAN_QUOTAS[planCode] ?? null : null;
    const payloadHash = crypto.createHash('sha256').update(req.body).digest('hex');

    try {
      const { rows } = await pool.query(
        'SELECT * FROM apply_billing_transition($1,$2,$3,$4,$5::uuid,$6,$7::timestamptz,$8,$9::int,$10::timestamptz,$11::timestamptz,$12)',
        [
          provider, evt.eventId, evt.eventType, action, evt.tenantId, evt.subscriptionId,
          evt.eventTs ?? new Date().toISOString(), planCode, quota, evt.periodStart, evt.periodEnd, payloadHash
        ]
      );
      // Business-level outcomes (duplicate, stale, mismatch) are final: 200 so the provider stops retrying.
      return res.status(200).json(rows[0] ?? { ok: true });
    } catch (err) {
      console.error('billing transition failed', { provider, eventId: evt.eventId, error: err.message });
      return res.status(500).json({ error: 'Temporary failure' }); // provider will retry
    }
  });
}
