// Orders from a WhatsApp catalogue and the messages about them. Customers write French or English, so both are said.
import { decryptToken } from './wa-tokens.js';
import { createTranzakClient } from '../billing-prepaid.js';
import { findNumber, readNumbers } from './numbers.js';
import { withTenant } from './security.js';

export const SECRET_PURPOSE = 'tenant_tranzak_key';
export const MIN_REQUEST = 100;
export const MAX_REQUEST = 5_000_000;
const MAX_ITEMS = 30;

const clip = (v, max) => String(v ?? '').trim().slice(0, max);
const round = (n) => Math.round(n * 100) / 100;

/** The order in a webhook message, or null when there is nothing usable in it. */
export function parseOrder(order) {
  const items = (Array.isArray(order?.product_items) ? order.product_items : []).slice(0, MAX_ITEMS).map((i) => ({
    sku: clip(i?.product_retailer_id, 100), quantity: Number(i?.quantity), price: Number(i?.item_price), currency: clip(i?.currency, 3).toUpperCase()
  }));
  const good = (i) => i.sku && Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 10_000 && i.price >= 0 && i.price <= 1e9 && /^[A-Z]{3}$/.test(i.currency);
  if (!items.length || !items.every(good) || items.some((i) => i.currency !== items[0].currency)) return null;
  const amount = round(items.reduce((sum, i) => sum + i.quantity * i.price, 0));
  if (amount >= 1e12) return null;
  return {
    catalogId: clip(order.catalog_id, 40), note: clip(order.text, 500) || null, currency: items[0].currency, amount,
    items: items.map(({ sku, quantity, price }) => ({ sku, name: sku, quantity, price }))
  };
}

export const money = (amount, currency) => `${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 }).replaceAll(',', ' ')} ${currency === 'XAF' ? 'FCFA' : currency}`;

const lines = (order) => order.items.map((i) => `${i.quantity} × ${i.name} : ${money(i.quantity * i.price, order.currency)}`);

/** What staff see in the conversation, and the AI reads as the customer's message. */
export const orderText = (order) => ['[order]', ...lines(order), `Total : ${money(order.amount, order.currency)}`, order.note ? `« ${order.note} »` : null].filter(Boolean).join('\n');

/**
 * The answer to an order or a payment request. `url`: a payment link. `instructions`: how the client is paid otherwise.
 * With neither, a colleague follows up.
 */
export function paymentText({ number, amount, currency, items = [], note = null }, { url = null, instructions = null, fromCatalogue = false } = {}) {
  const head = fromCatalogue
    ? `Merci, nous avons reçu votre commande n° ${number}.\nThank you, we have received your order no. ${number}.`
    : `Demande de paiement n° ${number}${note ? ` : ${note}` : ''}\nPayment request no. ${number}`;
  const how = url ? `Payez ici / Pay here:\n${url}`
    : instructions ? `Pour payer / To pay:\n${instructions}`
      : "Un membre de notre équipe vous indiquera comment payer.\nA member of our team will tell you how to pay.";
  return [head, items.length ? lines({ items, currency }).join('\n') : null, `Total : ${money(amount, currency)}`, how].filter(Boolean).join('\n\n').slice(0, 4096);
}

export const paidText = ({ number, amount, currency }) =>
  `Paiement reçu : ${money(amount, currency)} pour la commande n° ${number}. Merci !\nPayment received: ${money(amount, currency)} for order no. ${number}. Thank you!`;

export const catalogueMessage = (text) => ({
  type: 'interactive',
  interactive: { type: 'catalog_message', body: { text: String(text).slice(0, 1024) }, action: { name: 'catalog_message' } }
});
export const CATALOGUE_TEXT = 'Voici notre catalogue.\nHere is our catalogue.';

export const salesSettings = async (client, tenantId) => (await client.query(
  'SELECT catalogue_on, provider, instructions, app_id, key_id, iv, ciphertext, auth_tag FROM wa_sales_settings WHERE tenant_id = $1::uuid', [tenantId]
)).rows[0] ?? { catalogue_on: false, provider: 'none', instructions: null, app_id: null };

const orderRef = (orderId) => `ord-${orderId}`;

/**
 * Payment links on the client's own Tranzak account. keyRing opens the stored secret key; publicBaseUrl is where the
 * payer comes back to. Without both, only the client's written instructions can be used.
 */
export function createPayments({ pool, keyRing = null, publicBaseUrl = null, baseUrl, fetchImpl = fetch }) {
  const clients = new Map(); // tenant -> { key, client }; reuses Tranzak's login token between calls
  const available = Boolean(keyRing && publicBaseUrl);

  function clientFor(tenantId, settings) {
    const appKey = decryptToken(keyRing, tenantId, settings, SECRET_PURPOSE);
    const key = `${settings.app_id}:${appKey}`;
    const hit = clients.get(tenantId);
    if (hit?.key === key) return hit.client;
    const client = createTranzakClient({ appId: settings.app_id, appKey, baseUrl: baseUrl || undefined, fetchImpl });
    clients.set(tenantId, { key, client });
    return client;
  }

  /**
   * The order's payment link, made once: asking again returns the same one, so a customer cannot pay twice by using
   * two links. Null when the client takes no online payment or the currency is not FCFA. Throws when Tranzak refuses.
   */
  async function linkFor(tenantId, orderId) {
    const { order, settings } = await withTenant(pool, tenantId, async (client) => ({
      order: (await client.query('SELECT number, amount, currency, status, payment_url FROM wa_orders WHERE tenant_id = $1::uuid AND id = $2::uuid', [tenantId, orderId])).rows[0],
      settings: await salesSettings(client, tenantId)
    }));
    if (!order || !['new', 'awaiting_payment'].includes(order.status)) return null;
    if (order.payment_url) return order.payment_url;
    if (!available || settings.provider !== 'tranzak' || order.currency !== 'XAF') return null;
    const amount = Number(order.amount);
    if (!Number.isInteger(amount) || amount <= 0) return null;
    const made = await clientFor(tenantId, settings).createPaymentRequest({
      amount, currencyCode: 'XAF', description: `Order ${order.number}`, mchTransactionRef: orderRef(orderId),
      returnUrl: `${publicBaseUrl.replace(/\/+$/, '')}/paid`
    });
    const url = new URL(made.paymentAuthUrl);
    if (url.protocol !== 'https:') throw new Error('payment link is not https');
    const { rows } = await withTenant(pool, tenantId, (client) => client.query(
      `UPDATE wa_orders SET status = 'awaiting_payment', payment_url = $3, provider_request_id = $4, link_created_at = NOW(),
              next_check_at = NOW() + INTERVAL '1 minute', check_count = 0
       WHERE tenant_id = $1::uuid AND id = $2::uuid AND status = 'new' RETURNING payment_url`, [tenantId, orderId, url.href, made.requestId]
    ));
    return rows[0]?.payment_url ?? null;
  }

  /** True when Tranzak says this order's request was paid in full. What the payer's browser says is never trusted. */
  async function isPaid(tenantId, orderId) {
    const { order, settings } = await withTenant(pool, tenantId, async (client) => ({
      order: (await client.query('SELECT amount, currency, provider_request_id FROM wa_orders WHERE tenant_id = $1::uuid AND id = $2::uuid', [tenantId, orderId])).rows[0],
      settings: await salesSettings(client, tenantId)
    }));
    if (!available || !order?.provider_request_id || !settings.ciphertext) return false;
    const found = await clientFor(tenantId, settings).requestDetails(order.provider_request_id);
    return found?.status === 'SUCCESSFUL' && found.requestId === order.provider_request_id && found.mchTransactionRef === orderRef(orderId) &&
      found.currencyCode === order.currency && Number(found.amount) >= Number(order.amount);
  }

  return { available, linkFor, isPaid };
}

/**
 * Marks an order paid and, the first time only, thanks the customer. WhatsApp only takes the message within 24 hours
 * of theirs. Returns false when it was paid already or does not exist.
 */
export async function markPaid({ pool, sendWhatsAppMessage }, tenantId, orderId) {
  const order = await withTenant(pool, tenantId, async (client) => {
    const paid = (await client.query(
      `UPDATE wa_orders o SET status = 'paid', paid_at = NOW(), next_check_at = NULL FROM wa_contacts c
       WHERE o.tenant_id = $1::uuid AND o.id = $2::uuid AND o.status <> 'paid' AND c.id = o.contact_id AND c.tenant_id = o.tenant_id
       RETURNING o.number, o.amount, o.currency, o.contact_id, c.wa_id, c.wa_user_id, c.last_phone_number_id,
                 COALESCE(c.last_user_msg_at > NOW() - INTERVAL '23 hours 55 minutes', FALSE) AS window_open`, [tenantId, orderId]
    )).rows[0];
    // The 24 hours only count on the number the customer wrote to, so no other one can thank them.
    return paid && { ...paid, from: findNumber(await readNumbers(client), paid.last_phone_number_id)?.phone_number_id };
  });
  if (!order) return false;
  if (!order.window_open || !order.from) return true;
  const text = paidText(order);
  try {
    const wamid = await sendWhatsAppMessage(tenantId, order.from, { waId: order.wa_id, userId: order.wa_user_id },
      { type: 'text', text: { preview_url: false, body: text } });
    await withTenant(pool, tenantId, (client) => client.query(
      `INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, sender_type, delivery_status, phone_number_id)
       VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, 'bot', 'sent', $5)`, [tenantId, order.contact_id, wamid, text, order.from]
    ));
  } catch (err) {
    console.error('payment thanks not sent', { tenantId, orderId, error: err.message });
  }
  return true;
}

/** Looks up the payment links that are waiting. The database hands out ids across clients (db/22). */
export function createPaymentRunner({ pool, payments, sendWhatsAppMessage, intervalMs = 30_000 }) {
  let running = null;
  let stopped = false;
  let timer = null;

  async function round() {
    const { rows } = await pool.query('SELECT * FROM claim_payment_checks(20)');
    for (const { id, tenant_id: tenantId } of rows) {
      try {
        if (await payments.isPaid(tenantId, id)) await markPaid({ pool, sendWhatsAppMessage }, tenantId, id);
      } catch (err) {
        console.error('payment check failed', { tenantId, orderId: id, error: err.message });
      }
    }
    return rows.length;
  }
  function runOnce() {
    running ??= round().finally(() => { running = null; });
    return running;
  }
  function start() {
    const tick = async () => {
      try { await runOnce(); } catch (err) { console.error('payment round failed', err.message); }
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };
    timer = setTimeout(tick, intervalMs);
  }
  async function stop() {
    stopped = true;
    clearTimeout(timer);
    await running?.catch(() => {});
  }
  return { runOnce, start, stop };
}
