// "Pay now" links for prepaid billing (Flutterwave / Tranzak, XAF).
//
// A pay link is https://<PUBLIC_BASE_URL>/pay/<token>. The token names a tenant, a plan and an expiry, signed with
// PAY_LINK_SECRET, so it can go in a WhatsApp template button without any login. Opening it shows a small page
// with one button per enabled provider; pressing one creates the payment at the provider on the spot (so links in
// old messages never point at an expired checkout) and redirects there. The webhooks then renew the tenant.

import crypto from 'node:crypto';
import { requireBearer, UUID_RE, createRateLimiter } from './lib/security.js';
import { buildPaymentReference } from './billing-prepaid.js';
import { planPrices } from './lib/prices.js';

export { planPrices };

export const PAY_LINK_TTL_DAYS = 14;
// Above this, some personal Mobile Money accounts refuse a single payment (operators set the limit by account level), so
// the page says what else the client can do. Only a hint: the payment is still offered.
const MOMO_HINT_ABOVE_XAF = 500_000;
const PLAN_NAMES = { starter: 'Starter', growth: 'Growth', pro: 'Pro' };

// ------------------------------------------------------------------ tokens
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function sign(payload, secret) {
  return b64url(crypto.createHmac('sha256', secret).update(payload).digest().subarray(0, 16));
}

/** `<tenant hex>.<plan>.<expiry base36>.<sig>` — about 75 characters, URL-safe. */
export function signPayToken({ tenantId, plan, expiresAt }, secret) {
  if (!secret) throw new Error('PAY_LINK_SECRET is not set');
  if (!UUID_RE.test(String(tenantId))) throw new Error('tenantId must be a UUID');
  if (!/^[a-z]{2,20}$/.test(String(plan))) throw new Error('bad plan');
  const payload = `${String(tenantId).replace(/-/g, '').toLowerCase()}.${plan}.${Math.floor(expiresAt / 1000).toString(36)}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyPayToken(token, secret, now = Date.now()) {
  if (!secret || typeof token !== 'string' || token.length > 200) return null;
  const m = /^([0-9a-f]{32})\.([a-z]{2,20})\.([0-9a-z]{1,10})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!m) return null;
  const expected = sign(`${m[1]}.${m[2]}.${m[3]}`, secret);
  const a = Buffer.from(m[4]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const expiresAt = parseInt(m[3], 36) * 1000;
  if (!Number.isFinite(expiresAt) || expiresAt < now) return null;
  const h = m[1];
  const tenantId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return UUID_RE.test(tenantId) ? { tenantId, plan: m[2], expiresAt } : null;
}

export const formatAmount = (amount, currency) =>
  `${String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')} ${currency}`;

export function createPayLinkFactory({ secret, baseUrl, ttlDays = PAY_LINK_TTL_DAYS }) {
  return (tenantId, plan, now = Date.now()) => {
    const token = signPayToken({ tenantId, plan, expiresAt: now + ttlDays * 86_400_000 }, secret);
    return { token, url: `${baseUrl.replace(/\/+$/, '')}/pay/${token}` };
  };
}

// ------------------------------------------------------------------ pages
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const T = {
  fr: {
    title: 'Paiement', heading: 'Renouveler votre abonnement', plan: 'Formule', amount: 'Montant', period: '1 mois', yearly: '12 mois', perYear: 'pour 12 mois', perMonth: 'pour 1 mois',
    saving: (v) => `Vous économisez ${v} par rapport à 12 paiements mensuels.`,
    monthlyQuota: 'Vos réponses IA sont renouvelées chaque mois.',
    bigAmount: 'Certains comptes Mobile Money n’acceptent pas ce montant en une seule fois. Dans ce cas, payez par carte ou contactez-nous.',
    tranzak: 'Payer avec Mobile Money (MTN / Orange)', flutterwave: 'Payer par carte ou Mobile Money (Flutterwave)',
    expired: 'Ce lien de paiement a expiré ou est invalide. Demandez un nouveau lien.',
    unavailable: 'Le paiement est momentanément indisponible. Réessayez dans quelques minutes.',
    done: 'Merci ! Votre paiement est en cours de confirmation. Votre assistant WhatsApp sera réactivé automatiquement.',
    noProvider: 'Aucun moyen de paiement n’est disponible pour ce compte. Contactez-nous.'
  },
  en: {
    title: 'Payment', heading: 'Renew your subscription', plan: 'Plan', amount: 'Amount', period: '1 month', yearly: '12 months', perYear: 'for 12 months', perMonth: 'for 1 month',
    saving: (v) => `You save ${v} compared with 12 monthly payments.`,
    monthlyQuota: 'Your AI replies are renewed every month.',
    bigAmount: 'Some Mobile Money accounts cannot pay this amount at once. If yours cannot, pay by card or contact us.',
    tranzak: 'Pay with Mobile Money (MTN / Orange)', flutterwave: 'Pay by card or Mobile Money (Flutterwave)',
    expired: 'This payment link has expired or is invalid. Please ask for a new link.',
    unavailable: 'Payment is temporarily unavailable. Please try again in a few minutes.',
    done: 'Thank you! Your payment is being confirmed. Your WhatsApp assistant will be reactivated automatically.',
    noProvider: 'No payment method is available for this account. Please contact us.'
  }
};

function page(lang, body, status = 200) {
  const t = T[lang] ?? T.fr;
  return {
    status,
    html: `<!DOCTYPE html><html lang="${lang === 'en' ? 'en' : 'fr'}"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">` +
      `<title>${esc(t.title)}</title><link rel="stylesheet" href="/pay.css"></head><body><main>${body}</main></body></html>`
  };
}

// Browsers apply form-action to the redirect after a form post too, so the site-wide form-action 'self' silently blocks
// the jump to Tranzak or Flutterwave. Only the pay pages allow it; everything else on them stays locked down.
const PAY_CSP =
  "default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self' https:; frame-ancestors 'none'";

const bothPages = (key, status) => page('fr', `<p>${esc(T.fr[key])}</p><p lang="en">${esc(T.en[key])}</p>`, status);

const send = (res, { status, html }) =>
  res.status(status).set('Cache-Control', 'no-store').set('Content-Security-Policy', PAY_CSP).type('html').send(html);

// ------------------------------------------------------------------ routes
/**
 * @param billing  return value of registerBillingWebhook: { enabled, clients, planMap, yearlyPrices }
 * @param pool     billing pool (wa_billing_webhook member): get_billing_checkout()
 * Env: PAY_LINK_SECRET, PUBLIC_BASE_URL, BILLING_CURRENCY (default XAF)
 */
export function registerCheckoutRoutes(app, pool, billing, { env = process.env, limiter } = {}) {
  const secret = env.PAY_LINK_SECRET;
  const baseUrl = env.PUBLIC_BASE_URL;
  if (!secret || secret.length < 32 || !baseUrl) {
    console.warn('billing: "Pay now" links disabled (set PAY_LINK_SECRET of 32+ chars and PUBLIC_BASE_URL)');
    return null;
  }
  const currency = (env.BILLING_CURRENCY || 'XAF').toUpperCase();
  const prices = planPrices(billing.planMap, currency);
  const yearly = billing.yearlyPrices ?? {};
  const providers = ['tranzak', 'flutterwave'].filter((p) => billing.enabled.includes(p) && billing.clients[p]);
  const makeLink = createPayLinkFactory({ secret, baseUrl });
  const lim = limiter ?? createRateLimiter({ windowMs: 60_000, max: 60, name: 'pay' });
  const returnUrl = `${baseUrl.replace(/\/+$/, '')}/pay/done`;

  async function load(token) {
    const claim = verifyPayToken(token, secret);
    if (!claim || !Object.hasOwn(prices, claim.plan)) return null;
    const { rows } = await pool.query('SELECT * FROM get_billing_checkout($1::uuid)', [claim.tenantId]);
    if (!rows[0]) return null;
    return { claim, tenant: rows[0], amount: prices[claim.plan], yearAmount: yearly[claim.plan] ?? null };
  }

  app.get('/pay/done', lim, (req, res) => {
    const lang = req.query.lang === 'en' ? 'en' : 'fr';
    send(res, page(lang, `<h1>${esc(T[lang].heading)}</h1><p>${esc(T[lang].done)}</p>`));
  });

  app.get('/pay/:token', lim, async (req, res) => {
    let ctx;
    try {
      ctx = await load(req.params.token);
    } catch (err) {
      console.error('pay page failed', err.message);
      return send(res, bothPages('unavailable', 503));
    }
    if (!ctx) return send(res, bothPages('expired', 404));
    const lang = ctx.tenant.billing_language === 'en' ? 'en' : 'fr';
    const t = T[lang];
    const usable = providers.filter((p) => p !== 'flutterwave' || ctx.tenant.billing_email);
    const plan = PLAN_NAMES[ctx.claim.plan] ?? ctx.claim.plan;
    const buttons = (query = '') => usable.map((p) =>
      `<form method="post" action="/pay/${esc(req.params.token)}/${p}${query}"><button type="submit">${esc(t[p])}</button></form>`).join('');
    const head = `<h1>${esc(t.heading)}</h1><p class="biz">${esc(ctx.tenant.business_name)}</p>`;
    if (!usable.length || ctx.yearAmount == null) {
      return send(res, page(lang, `${head}<dl><dt>${esc(t.plan)}</dt><dd>${esc(plan)} (${esc(t.period)})</dd>` +
        `<dt>${esc(t.amount)}</dt><dd>${esc(formatAmount(ctx.amount, currency))}</dd></dl>` +
        (usable.length ? buttons() : `<p>${esc(t.noProvider)}</p>`)));
    }
    const saved = ctx.amount * 12 - ctx.yearAmount;
    const option = (title, amount, per, notes, query) =>
      `<section class="option"><h2>${esc(title)}</h2><p class="price">${esc(formatAmount(amount, currency))} <span>${esc(per)}</span></p>` +
      `${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}${buttons(query)}</section>`;
    return send(res, page(lang, `${head}<dl><dt>${esc(t.plan)}</dt><dd>${esc(plan)}</dd></dl>` +
      option(t.period, ctx.amount, t.perMonth, [], '') +
      option(t.yearly, ctx.yearAmount, t.perYear, [
        ...(saved > 0 ? [t.saving(formatAmount(saved, currency))] : []),
        t.monthlyQuota,
        ...(currency === 'XAF' && ctx.yearAmount > MOMO_HINT_ABOVE_XAF ? [t.bigAmount] : [])
      ], '?period=year')));
  });

  app.post('/pay/:token/:provider', lim, async (req, res) => {
    const { provider } = req.params;
    let ctx;
    try {
      ctx = await load(req.params.token);
    } catch (err) {
      console.error('pay start failed', err.message);
      return send(res, bothPages('unavailable', 503));
    }
    if (!ctx) return send(res, bothPages('expired', 404));
    const lang = ctx.tenant.billing_language === 'en' ? 'en' : 'fr';
    if (!providers.includes(provider) || (provider === 'flutterwave' && !ctx.tenant.billing_email)) {
      return send(res, page(lang, `<p>${esc(T[lang].noProvider)}</p>`, 404));
    }

    const year = req.query.period === 'year';
    if (year && ctx.yearAmount == null) return send(res, bothPages('expired', 404)); // yearly prices were withdrawn meanwhile
    const amount = year ? ctx.yearAmount : ctx.amount;
    const ref = buildPaymentReference(ctx.tenant.tenant_id, { plan: ctx.claim.plan, months: year ? 12 : 1 });
    const description = `${PLAN_NAMES[ctx.claim.plan] ?? ctx.claim.plan} - ${year ? '12 mois / 12 months' : '1 mois / 1 month'} - ${ctx.tenant.business_name}`.slice(0, 255);
    try {
      let url;
      if (provider === 'tranzak') {
        ({ paymentAuthUrl: url } = await billing.clients.tranzak.createPaymentRequest({
          amount, currencyCode: currency, description, mchTransactionRef: ref, returnUrl: `${returnUrl}?lang=${lang}`
        }));
      } else {
        url = await billing.clients.flutterwave.createPayment({
          txRef: ref, amount, currency, redirectUrl: `${returnUrl}?lang=${lang}`,
          email: ctx.tenant.billing_email, phone: ctx.tenant.billing_contact_wa_id, name: ctx.tenant.business_name,
          title: description.slice(0, 100)
        });
      }
      if (!/^https:\/\//i.test(url)) throw new Error('provider returned a non-https checkout URL');
      console.info(JSON.stringify({ audit: 'checkout_started', provider, tenant_id: ctx.tenant.tenant_id, plan: ctx.claim.plan, months: year ? 12 : 1, ref }));
      return res.redirect(303, url);
    } catch (err) {
      console.error('checkout creation failed', { provider, tenantId: ctx.tenant.tenant_id, error: err.message });
      return send(res, page(lang, `<p>${esc(T[lang].unavailable)}</p>`, 502));
    }
  });

  // Admin: get a fresh link to send by hand (e.g. to a new client). Plan defaults to the tenant's current plan.
  if (env.ADMIN_API_TOKEN) {
    app.get('/api/admin/tenants/:id/pay-link', lim, requireBearer(() => env.ADMIN_API_TOKEN), async (req, res) => {
      if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid tenant id' });
      const { rows } = await pool.query('SELECT * FROM get_billing_checkout($1::uuid)', [req.params.id]).catch(() => ({ rows: [] }));
      if (!rows[0]) return res.status(404).json({ error: 'Unknown tenant' });
      const plan = typeof req.query.plan === 'string' ? req.query.plan : rows[0].plan_code;
      if (!Object.hasOwn(prices, plan)) return res.status(400).json({ error: `No ${currency} price for plan ${plan} in BILLING_PLAN_MAP` });
      const link = makeLink(rows[0].tenant_id, plan);
      return res.json({ url: link.url, plan, amount: prices[plan], yearly_amount: yearly[plan] ?? null, currency, expires_in_days: PAY_LINK_TTL_DAYS });
    });
  }

  return { makeLink, prices, currency };
}
