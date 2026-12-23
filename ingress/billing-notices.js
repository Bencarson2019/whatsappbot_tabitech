// Sends billing notices to client businesses over WhatsApp, from the platform's own number:
//   renewal_reminder  a few days before prepaid time runs out
//   past_due          once the tenant is past_due (once per period, again after the cooldown)
// Both are business-initiated, so they must be pre-approved WhatsApp templates (see docs/billing-notices.md).
// Queueing, leasing, retries and "obsolete after payment" live in SQL (db/08), so several instances are safe.

import { formatAmount } from './billing-checkout.js';

const DEFAULT_TEMPLATES = { renewal_reminder: 'billing_renewal_reminder', past_due: 'billing_paused_notice' };

const fmtDate = (d, lang) =>
  new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Douala' })
    .format(new Date(d));

/**
 * Template parameters (positional, the same order in every language):
 *   renewal_reminder body: {{1}} business name, {{2}} date paid time ends, {{3}} amount
 *   past_due body:         {{1}} business name, {{2}} amount
 *   both: one URL button "https://<PUBLIC_BASE_URL>/pay/{{1}}", whose {{1}} is the pay-link token
 */
export function buildTemplateMessage(notice, { token, amount, currency, templates = DEFAULT_TEMPLATES }) {
  const lang = notice.language_code === 'en' ? 'en' : 'fr';
  const text = (v) => ({ type: 'text', text: String(v).slice(0, 1000) });
  const bodyParams = notice.notice_reason === 'renewal_reminder'
    ? [text(notice.business_name), text(fmtDate(notice.billing_period_end, lang)), text(formatAmount(amount, currency))]
    : [text(notice.business_name), text(formatAmount(amount, currency))];
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: notice.recipient_wa_id,
    type: 'template',
    template: {
      name: templates[notice.notice_reason] ?? notice.template_name,
      language: { code: lang },
      components: [
        { type: 'body', parameters: bodyParams },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] }
      ]
    }
  };
}

/**
 * @param pool      billing pool (wa_billing_webhook member)
 * @param checkout  return value of registerCheckoutRoutes: { makeLink, prices, currency }
 * config: { phoneNumberId, whatsappToken, graphVersion, reminderDays, cooldownHours, intervalMs, templates }
 */
export function createBillingNoticeSender({ pool, checkout, fetchImpl = fetch, config }) {
  const {
    phoneNumberId, whatsappToken, graphVersion = 'v26.0', reminderDays = 3, cooldownHours = 72,
    intervalMs = 15 * 60_000, batchSize = 20, templates = DEFAULT_TEMPLATES, timeoutMs = 20_000
  } = config;
  let running = false;

  async function sendOne(n) {
    const amount = checkout.prices[n.plan_code];
    if (amount == null) {
      await pool.query('SELECT record_billing_notice_result($1, NULL, $2, TRUE)', [n.id, `no ${checkout.currency} price for plan ${n.plan_code}`]);
      return 'failed';
    }
    const { token } = checkout.makeLink(n.tenant_id, n.plan_code);
    const message = buildTemplateMessage(n, { token, amount, currency: checkout.currency, templates });

    let wamid = null;
    let error = null;
    let permanent = false;
    try {
      const res = await fetchImpl(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${whatsappToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(timeoutMs)
      });
      const body = await res.json().catch(() => null);
      if (res.ok) wamid = body?.messages?.[0]?.id ?? null;
      if (!wamid) {
        error = `WhatsApp API ${res.status}: ${body?.error?.message ?? 'no message id'}`;
        // 4xx will not fix themselves (bad number, template not approved, ...), except rate limits and our own token
        // being refused: that would close every notice due today.
        permanent = res.status >= 400 && res.status < 500 && ![401, 403, 429].includes(res.status);
      }
    } catch (err) {
      error = `WhatsApp API unreachable: ${err.message}`;
    }
    await pool.query('SELECT record_billing_notice_result($1, $2, $3, $4)', [n.id, wamid, error, permanent]);
    if (error) console.error('billing notice not sent', { id: n.id, tenantId: n.tenant_id, reason: n.notice_reason, error });
    return wamid ? 'sent' : permanent ? 'failed' : 'retry';
  }

  async function runOnce() {
    if (running) return { skipped: true };
    running = true;
    const stats = { queued: 0, sent: 0, retry: 0, failed: 0 };
    try {
      stats.queued = (await pool.query('SELECT enqueue_billing_notices($1, $2, $3) AS n', [phoneNumberId, reminderDays, cooldownHours])).rows[0]?.n ?? 0;
      for (;;) {
        const { rows } = await pool.query('SELECT * FROM claim_billing_notices($1)', [batchSize]);
        if (!rows.length) break;
        for (const n of rows) stats[await sendOne(n)] += 1;
        if (rows.length < batchSize) break;
      }
      return stats;
    } finally {
      running = false;
    }
  }

  function start() {
    const tick = () => runOnce().then((s) => {
      if (s.sent || s.failed || s.retry) console.info(JSON.stringify({ billing_notices: s }));
    }).catch((err) => console.error('billing notice run failed', err.message));
    const timer = setInterval(tick, intervalMs);
    timer.unref();
    setTimeout(tick, 30_000).unref(); // first run shortly after boot
    return () => clearInterval(timer);
  }

  return { runOnce, start, sendOne };
}
