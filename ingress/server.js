import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { createRateLimiter, logSecurityEvent, safeEqual } from './lib/security.js';
import { createQueue } from './lib/queue.js';
import { createTranscriberFromEnv } from './lib/transcriber.js';
import { DEFAULT_MEDIA_HOSTS } from './lib/media.js';
import { createPipeline, parseWebhookPayload } from './pipeline.js';
import { registerBillingWebhook } from './billing-webhook.js';
import { registerCheckoutRoutes } from './billing-checkout.js';
import { createBillingNoticeSender } from './billing-notices.js';
import { registerOnboardingRoute } from './onboarding.js';
import { registerInboxRoutes, registerInboxAdminRoutes } from './inbox.js';
import { createMailerFromEnv } from './lib/mailer.js';
import { registerPortalRoutes } from './portal.js';
import { registerWhatsAppTokenRoutes } from './whatsapp-tokens-admin.js';
import { createTokenResolver, parseKeyRing } from './lib/wa-tokens.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  PORT = '3000',
  TRUST_PROXY = '1',
  META_APP_SECRET,
  WHATSAPP_TOKEN,
  WA_TOKEN_KEYS,
  WHATSAPP_VERIFY_TOKEN,
  GRAPH_API_VERSION = 'v26.0',
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL = 'claude-sonnet-5-5',
  DATABASE_URL,
  INGRESS_DATABASE_URL,
  BILLING_DATABASE_URL,
  ADMIN_DATABASE_URL,
  ADMIN_API_TOKEN,
  WORKER_CONCURRENCY = '8',
  MAX_QUEUED_EVENTS = '1000',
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

// runtimePool: wa_bot_runtime (RLS-bound). ingressPool: wa_ingress_router (resolve_wa_tenant / delivery statuses).
const runtimePool = new Pool({ connectionString: DATABASE_URL });
const ingressPool = INGRESS_DATABASE_URL ? new Pool({ connectionString: INGRESS_DATABASE_URL }) : runtimePool;

const app = express();
if (TRUST_PROXY === 'true' || TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const transcriber = createTranscriberFromEnv(process.env);
console.log(`voice-note transcription: ${transcriber ? transcriber.name : 'off (voice notes get a "please send text" reply)'}`);
// Without WA_TOKEN_KEYS no tenant table is read and every tenant uses WHATSAPP_TOKEN, as before.
const tokenResolver = tokenKeyRing
  ? createTokenResolver({ runtimePool, keyRing: tokenKeyRing, fallbackToken: WHATSAPP_TOKEN || null })
  : null;
console.log(`per-tenant WhatsApp tokens: ${tokenKeyRing ? `on (active key ${tokenKeyRing.activeKeyId})` : 'off (WHATSAPP_TOKEN for every tenant)'}`);
const { processEvent, processStatus, sendWhatsAppText, sendWhatsAppFile, fetchWhatsAppFile } = createPipeline({
  runtimePool,
  ingressPool,
  transcriber,
  tokenResolver,
  config: {
    whatsappToken: WHATSAPP_TOKEN,
    graphVersion: GRAPH_API_VERSION,
    anthropicApiKey: ANTHROPIC_API_KEY,
    anthropicModel: ANTHROPIC_MODEL,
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
  res.status(200).send('EVENT_RECEIVED');

  let payload;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch (err) {
    console.error('webhook body is not valid JSON', err.message);
    return;
  }

  const { messages, statuses } = parseWebhookPayload(payload);
  for (const evt of messages) enqueue(() => processEvent(evt), `${evt.kind} message ${evt.wamid}`);
  for (const status of statuses) {
    const label = `status ${status.id}`;
    enqueue(async () => {
      // A status can beat the row it belongs to (the reply is saved just after Meta accepts it): try once more.
      if (!(await processStatus(status))) setTimeout(() => enqueue(() => processStatus(status), label), 3000).unref();
    }, label);
  }
});

if (BILLING_DATABASE_URL) {
  const billingPool = new Pool({ connectionString: BILLING_DATABASE_URL });
  const billing = registerBillingWebhook(app, billingPool);
  const checkout = registerCheckoutRoutes(app, billingPool, billing);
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
registerInboxRoutes(app, runtimePool, {
  sendWhatsAppText, sendWhatsAppFile, fetchWhatsAppFile, mailer, maxStoredBytes: Number(process.env.INBOX_FILES_MAX_MB || 1024) * 1024 * 1024
});
if (ADMIN_API_TOKEN) {
  registerInboxAdminRoutes(app, runtimePool, { limiter: adminLimiter });
  if (ADMIN_DATABASE_URL) {
    const adminPool = new Pool({ connectionString: ADMIN_DATABASE_URL });
    registerOnboardingRoute(app, adminPool, { limiter: adminLimiter });
    registerWhatsAppTokenRoutes(app, adminPool, {
      keyRing: tokenKeyRing, tokenResolver, graphVersion: GRAPH_API_VERSION, limiter: adminLimiter
    });
  }
  registerPortalRoutes(app, runtimePool, { limiter: adminLimiter });
}

app.use(publicLimiter, express.static(path.join(__dirname, '../public'), { extensions: ['html'] }));

app.listen(Number(PORT), () => console.log(`Listening on :${PORT}`));
