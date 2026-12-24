import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { createRateLimiter, logSecurityEvent, safeEqual } from './lib/security.js';
import { createQueue } from './lib/queue.js';
import { createTranscriberFromEnv } from './lib/transcriber.js';
import { createMediaFinder } from './lib/images.js';
import { DEFAULT_MEDIA_HOSTS } from './lib/media.js';
import { createPipeline, parseWebhookPayload } from './pipeline.js';
import { registerBillingWebhook } from './billing-webhook.js';
import { registerManualPaymentRoute } from './billing-manual.js';
import { registerCheckoutRoutes } from './billing-checkout.js';
import { createBillingNoticeSender } from './billing-notices.js';
import { registerOnboardingRoute } from './onboarding.js';
import { createAutomationRunner } from './automation-runner.js';
import { createTemplateWriter } from './lib/template-writer.js';
import { createCampaignSender } from './campaign-sender.js';
import { createPaymentRunner, createPayments } from './lib/orders.js';
import { registerInboxRoutes, registerInboxAdminRoutes } from './inbox.js';
import { createMailerFromEnv } from './lib/mailer.js';
import { registerNumberAdminRoutes } from './numbers-admin.js';
import { registerPortalRoutes } from './portal.js';
import { registerWhatsAppTokenRoutes } from './whatsapp-tokens-admin.js';
import { createTokenResolver, parseKeyRing } from './lib/wa-tokens.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  PORT = '3000',
  TRUST_PROXY = '1',
  META_APP_SECRET,
  META_APP_ID, // with META_SIGNUP_CONFIG_ID: clients connect their own number on /connect
  META_SIGNUP_CONFIG_ID,
  WHATSAPP_TOKEN,
  WA_TOKEN_KEYS,
  WHATSAPP_VERIFY_TOKEN,
  GRAPH_API_VERSION = 'v26.0',
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL = 'claude-sonnet-5-5',
  ANTHROPIC_EFFORT = 'low', // empty = not sent, for older models that reject it
  DATABASE_URL,
  INGRESS_DATABASE_URL,
  BILLING_DATABASE_URL,
  ADMIN_DATABASE_URL,
  ADMIN_API_TOKEN,
  WORKER_CONCURRENCY = '8',
  MAX_QUEUED_EVENTS = '1000',
  SHUTDOWN_TIMEOUT_MS = '60000',
  MAX_AUDIO_BYTES = String(2 * 1024 * 1024),
  MEDIA_TIMEOUT_MS = '15000',
  MEDIA_HOST_ALLOWLIST,
  AUDIO_FALLBACK_REPLY
} = process.env;

// WHATSAPP_TOKEN may be left out only when every tenant has its own token (WA_TOKEN_KEYS set).
const tokenKeyRing = parseKeyRing(WA_TOKEN_KEYS);
if (!META_APP_SECRET || (!WHATSAPP_TOKEN && !tokenKeyRing) || !ANTHROPIC_API_KEY || !DATABASE_URL) {
  throw new Error('Missing required env vars: META_APP_SECRET, WHATSAPP_TOKEN (or WA_TOKEN_KEYS), ANTHROPIC_API_KEY, DATABASE_URL');
}

for (const [name, value] of Object.entries({ META_APP_ID, META_SIGNUP_CONFIG_ID })) {
  if (value && !/^[0-9]{5,32}$/.test(value)) throw new Error(`${name} must be the number Meta shows`);
}
const signup = META_APP_ID && META_SIGNUP_CONFIG_ID && tokenKeyRing
  ? { appId: META_APP_ID, appSecret: META_APP_SECRET, configId: META_SIGNUP_CONFIG_ID } : null;
console.log(`connect WhatsApp in a few clicks: ${signup ? 'on' : 'off (needs META_APP_ID, META_SIGNUP_CONFIG_ID and WA_TOKEN_KEYS)'}`);

// runtimePool: wa_bot_runtime (RLS-bound). ingressPool: wa_ingress_router (resolve_wa_tenant / delivery statuses).
const pools = [];
function createPool(name, connectionString) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
  // Without a listener, a database restart (idle connection dropped) would crash the whole process.
  pool.on('error', (err) => console.error(`idle database connection lost (${name})`, err.message));
  pools.push(pool);
  return pool;
}
const runtimePool = createPool('runtime', DATABASE_URL);
const ingressPool = INGRESS_DATABASE_URL ? createPool('ingress', INGRESS_DATABASE_URL) : runtimePool;

let stopping = false;
const app = express();
if (TRUST_PROXY === 'true' || TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// /connect is the only page that runs a script from elsewhere: Meta's own, which opens the WhatsApp signup window.
const CONNECT_CSP = CSP
  .replace("script-src 'self'", "script-src 'self' https://connect.facebook.net")
  .replace("connect-src 'self'", "connect-src 'self' https://graph.facebook.com https://www.facebook.com")
  .replace("img-src 'self' data:", "img-src 'self' data: https://www.facebook.com") +
  '; frame-src https://www.facebook.com https://web.facebook.com';

const transcriber = createTranscriberFromEnv(process.env);
console.log(`voice-note transcription: ${transcriber ? transcriber.name : 'off (voice notes get a "please send text" reply)'}`);
// Without WA_TOKEN_KEYS no tenant table is read and every tenant uses WHATSAPP_TOKEN, as before.
const tokenResolver = tokenKeyRing
  ? createTokenResolver({ runtimePool, keyRing: tokenKeyRing, fallbackToken: WHATSAPP_TOKEN || null })
  : null;
console.log(`per-tenant WhatsApp tokens: ${tokenKeyRing ? `on (active key ${tokenKeyRing.activeKeyId})` : 'off (WHATSAPP_TOKEN for every tenant)'}`);
// Payment links on each client's own Tranzak account. Their secret keys are stored with WA_TOKEN_KEYS.
const payments = createPayments({
  pool: runtimePool, keyRing: tokenKeyRing, publicBaseUrl: process.env.PUBLIC_BASE_URL || null, baseUrl: process.env.TRANZAK_API_BASE
});
console.log(`payment links for clients' customers: ${payments.available ? 'on' : 'off (needs WA_TOKEN_KEYS and PUBLIC_BASE_URL)'}`);
const { processEvent, processStatus, processPreference, getToken, sendWhatsAppMessage, sendWhatsAppText, sendWhatsAppFile, uploadWhatsAppFile, fetchWhatsAppFile } = createPipeline({
  runtimePool,
  ingressPool,
  transcriber,
  tokenResolver,
  payments,
  config: {
    whatsappToken: WHATSAPP_TOKEN,
    graphVersion: GRAPH_API_VERSION,
    anthropicApiKey: ANTHROPIC_API_KEY,
    anthropicModel: ANTHROPIC_MODEL,
    anthropicEffort: ANTHROPIC_EFFORT,
    fetchTimeoutMs: 20_000,
    mediaTimeoutMs: Number(MEDIA_TIMEOUT_MS),
    maxAudioBytes: Number(MAX_AUDIO_BYTES),
    mediaHosts: MEDIA_HOST_ALLOWLIST ? MEDIA_HOST_ALLOWLIST.split(',').map((h) => h.trim()).filter(Boolean) : DEFAULT_MEDIA_HOSTS,
    ...(AUDIO_FALLBACK_REPLY ? { audioFallbackReply: AUDIO_FALLBACK_REPLY } : {})
  }
});

app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

const publicLimiter = createRateLimiter({ windowMs: 60_000, max: 120, name: 'public' });
const webhookLimiter = createRateLimiter({ windowMs: 60_000, max: 600, name: 'webhook' });
const adminLimiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'admin' });

const queue = createQueue({
  concurrency: Number(WORKER_CONCURRENCY),
  maxQueued: Number(MAX_QUEUED_EVENTS),
  onError: (err) => console.error('event processing failed', err)
});

function verifyMetaSignature(rawBody, headerValue) {
  if (!headerValue?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', META_APP_SECRET).update(rawBody).digest('hex');
  const a = Buffer.from(headerValue.slice(7), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function enqueue(job, label) {
  if (!queue.push(job)) console.error(`queue full, dropped ${label}`);
}

app.get('/health', publicLimiter, (_req, res) => res.json({ ok: true }));

// Meta webhook verification handshake.
app.get('/webhooks/whatsapp', webhookLimiter, (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (WHATSAPP_VERIFY_TOKEN && mode === 'subscribe' && typeof token === 'string' && safeEqual(token, WHATSAPP_VERIFY_TOKEN)) {
    return res.status(200).type('text/plain').send(String(challenge ?? ''));
  }
  return res.sendStatus(403);
});

// Raw-body routes are registered before anything that parses JSON and carry their own parsers.
app.post('/webhooks/whatsapp', webhookLimiter, express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !verifyMetaSignature(req.body, req.get('x-hub-signature-256'))) {
    logSecurityEvent('webhook_signature_invalid', req);
    return res.status(401).send('Invalid signature');
  }

  let payload;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch (err) {
    console.error('webhook body is not valid JSON', err.message);
    return res.status(200).send('EVENT_RECEIVED'); // delivering it again would not help
  }

  // No database work before the ACK. When the queue is full or the app is stopping, refuse instead: Meta delivers a
  // refused webhook again later, and never one that got a 200.
  const { messages, statuses, preferences } = parseWebhookPayload(payload);
  if (stopping || !queue.hasRoom(messages.length + statuses.length + preferences.length)) {
    console.error(stopping ? 'stopping: webhook refused, Meta will deliver it again' : 'queue full: webhook refused, Meta will deliver it again');
    return res.status(503).send('Busy');
  }
  res.status(200).send('EVENT_RECEIVED');

  for (const evt of messages) enqueue(() => processEvent(evt), `${evt.kind} message ${evt.wamid}`);
  for (const p of preferences) enqueue(() => processPreference(p), 'marketing preference');
  for (const status of statuses) {
    const label = `status ${status.id}`;
    enqueue(async () => {
      // A status can beat the row it belongs to (the reply is saved just after Meta accepts it): try once more.
      if (!(await processStatus(status))) setTimeout(() => enqueue(() => processStatus(status), label), 3000).unref();
    }, label);
  }
});

if (BILLING_DATABASE_URL) {
  const billingPool = createPool('billing', BILLING_DATABASE_URL);
  const billing = registerBillingWebhook(app, billingPool);
  const checkout = registerCheckoutRoutes(app, billingPool, billing);
  if (ADMIN_API_TOKEN) registerManualPaymentRoute(app, billingPool, { limiter: adminLimiter, monthPrices: billing.monthPrices });
  const { BILLING_NOTICE_PHONE_NUMBER_ID, BILLING_REMINDER_DAYS = '3', BILLING_PAST_DUE_COOLDOWN_HOURS = '72' } = process.env;
  // Notices go from our own number, so they always use the shared WHATSAPP_TOKEN, never a tenant's token.
  if (checkout && BILLING_NOTICE_PHONE_NUMBER_ID && WHATSAPP_TOKEN) {
    createBillingNoticeSender({
      pool: billingPool,
      checkout,
      config: {
        phoneNumberId: BILLING_NOTICE_PHONE_NUMBER_ID,
        whatsappToken: WHATSAPP_TOKEN,
        graphVersion: GRAPH_API_VERSION,
        reminderDays: Number(BILLING_REMINDER_DAYS),
        cooldownHours: Number(BILLING_PAST_DUE_COOLDOWN_HOURS),
        templates: {
          renewal_reminder: process.env.BILLING_TEMPLATE_RENEWAL || 'billing_renewal_reminder',
          past_due: process.env.BILLING_TEMPLATE_PAST_DUE || 'billing_paused_notice'
        }
      }
    }).start();
    console.log('billing notices: on');
  } else {
    console.log('billing notices: off (needs PAY_LINK_SECRET, PUBLIC_BASE_URL, BILLING_NOTICE_PHONE_NUMBER_ID and WHATSAPP_TOKEN)');
  }
}
const mailer = createMailerFromEnv(process.env);
console.log(`password reset emails: ${mailer ? 'on' : 'off (needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD and MAIL_FROM)'}`);
// Campaigns go out between these hours, Cameroon time, for clients on these plans.
const campaignPlans = (process.env.CAMPAIGN_PLANS || 'growth,pro,custom').split(',').map((p) => p.trim()).filter(Boolean);
const [fromHour, toHour] = (process.env.CAMPAIGN_HOURS || '8-20').split('-').map(Number);
if (!(Number.isInteger(fromHour) && Number.isInteger(toHour) && fromHour >= 0 && fromHour < toHour && toHour <= 24)) throw new Error('CAMPAIGN_HOURS must look like 8-20');
const mediaFor = createMediaFinder({ pool: runtimePool, uploadWhatsAppFile });
const campaignSender = createCampaignSender({ pool: runtimePool, sendWhatsAppMessage, mediaFor, plans: campaignPlans, fromHour, toHour });
campaignSender.start();
// Clients may send events only to these hosts and their subdomains.
const eventHosts = (process.env.EVENT_HOSTS || 'pabbly.com').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const automationRunner = createAutomationRunner({ pool: runtimePool, sendWhatsAppMessage, mediaFor, plans: campaignPlans, fromHour, toHour, eventHosts });
automationRunner.start();
const paymentRunner = createPaymentRunner({ pool: runtimePool, payments, sendWhatsAppMessage });
paymentRunner.start();
registerInboxRoutes(app, runtimePool, {
  campaigns: {
    writeTemplate: createTemplateWriter({ apiKey: ANTHROPIC_API_KEY, model: ANTHROPIC_MODEL, effort: ANTHROPIC_EFFORT }),
    getToken, sendWhatsAppMessage, mediaFor, appId: META_APP_ID || null, graphVersion: GRAPH_API_VERSION, plans: campaignPlans, hours: [fromHour, toHour],
    priceXaf: Number(process.env.CAMPAIGN_PRICE_XAF) || null
  },
  automation: { plans: campaignPlans, hours: [fromHour, toHour], eventHosts },
  forms: { getToken, sendWhatsAppMessage, graphVersion: GRAPH_API_VERSION },
  sales: { pool: runtimePool, payments, keyRing: tokenKeyRing, sendWhatsAppMessage },
  connect: { signup, keyRing: tokenKeyRing, tokenResolver, getToken, graphVersion: GRAPH_API_VERSION },
  sendWhatsAppText, sendWhatsAppFile, fetchWhatsAppFile, mailer, maxStoredBytes: Number(process.env.INBOX_FILES_MAX_MB || 1024) * 1024 * 1024
});
if (ADMIN_API_TOKEN) {
  registerInboxAdminRoutes(app, runtimePool, { limiter: adminLimiter });
  if (ADMIN_DATABASE_URL) {
    const adminPool = createPool('admin', ADMIN_DATABASE_URL);
    registerOnboardingRoute(app, adminPool, { limiter: adminLimiter });
    registerNumberAdminRoutes(app, adminPool, { getToken, graphVersion: GRAPH_API_VERSION, limiter: adminLimiter });
    registerWhatsAppTokenRoutes(app, adminPool, {
      keyRing: tokenKeyRing, tokenResolver, graphVersion: GRAPH_API_VERSION, limiter: adminLimiter
    });
  }
  registerPortalRoutes(app, runtimePool, { limiter: adminLimiter });
}

if (signup) {
  app.get(['/connect', '/connect.html'], publicLimiter, (_req, res, next) => {
    res.setHeader('Content-Security-Policy', CONNECT_CSP);
    res.setHeader('Referrer-Policy', 'strict-origin'); // Meta checks which domain opens the window; never the full address
    next();
  });
}
// Loaded by every visitor of our clients' websites, many behind one mobile network address: its own, higher limit.
const chatButtonLimiter = createRateLimiter({ windowMs: 60_000, max: 1200, name: 'chat-button' });
app.get('/chat-button.js', chatButtonLimiter, (_req, res) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(path.join(__dirname, '../public/chat-button.js'), { maxAge: '1d' });
});
app.use(publicLimiter, express.static(path.join(__dirname, '../public'), { extensions: ['html'] }));

// Malformed requests (bad JSON, bad URL encoding, body too large) end here: a short JSON answer, no stack trace.
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error('unhandled request error', err);
  return res.status(status).json({ error: status === 500 ? 'Internal error' : 'Bad request' });
});

const server = app.listen(Number(PORT), () => console.log(`Listening on :${PORT}`));

// Messages are already ACKed when they are queued, so finish them before exiting (systemd sends SIGTERM on restart).
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, finishing ${queue.size()} queued event(s)`);
  server.close();
  server.closeIdleConnections();
  await Promise.all([campaignSender.stop(), automationRunner.stop(), paymentRunner.stop()]);
  const drained = await queue.drain(Number(SHUTDOWN_TIMEOUT_MS));
  if (!drained) console.error(`stopped with ${queue.size()} event(s) unfinished`);
  await Promise.allSettled(pools.map((pool) => pool.end()));
  process.exit(drained ? 0 : 1);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
