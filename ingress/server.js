import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { createRateLimiter, safeEqual, withTenant } from './lib/security.js';
import { createQueue } from './lib/queue.js';
import { registerBillingWebhook } from './billing-webhook.js';
import { registerOnboardingRoute } from './onboarding.js';
import { registerPortalRoutes } from './portal.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  PORT = '3000',
  TRUST_PROXY = '1',
  META_APP_SECRET,
  WHATSAPP_TOKEN,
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
  MAX_QUEUED_EVENTS = '1000'
} = process.env;

if (!META_APP_SECRET || !WHATSAPP_TOKEN || !ANTHROPIC_API_KEY || !DATABASE_URL) {
  throw new Error('Missing required env vars: META_APP_SECRET, WHATSAPP_TOKEN, ANTHROPIC_API_KEY, DATABASE_URL');
}

// runtimePool: wa_bot_runtime (RLS-bound). ingressPool: wa_ingress_router (resolve_wa_tenant / delivery statuses).
const runtimePool = new Pool({ connectionString: DATABASE_URL });
const ingressPool = INGRESS_DATABASE_URL ? new Pool({ connectionString: INGRESS_DATABASE_URL }) : runtimePool;

const app = express();
if (TRUST_PROXY === 'true' || TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

const DEFAULT_SYSTEM_PROMPT =
  'You are a concise WhatsApp assistant. Reply in plain text. Start with [HANDOFF] if human escalation is needed.';
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const FETCH_TIMEOUT_MS = 20_000;
const HANDOFF_RE = /\[HANDOFF\]/gi;
const FALLBACK_REPLY = 'Let me connect you with a specialist.';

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

/**
 * Claude requires alternating roles starting with "user". Rows can break that (paused bot, failed replies), so
 * consecutive same-role rows are merged, leading assistant rows dropped, and empty content skipped.
 */
export function toClaudeMessages(rows) {
  const out = [];
  for (const { role, content } of rows) {
    if (role !== 'user' && role !== 'assistant') continue;
    const text = String(content ?? '').trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/** Best-effort dead letter. Runs in tenant context (FORCE RLS) and never throws. */
async function recordDeadLetter(tenantId, evt, stage, err, contactId = null) {
  try {
    await withTenant(runtimePool, tenantId, (client) =>
      client.query(
        `INSERT INTO wa_dead_letters (tenant_id, contact_id, wa_message_id, failed_stage, error_message, payload_snapshot)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::jsonb)`,
        [tenantId, contactId, evt.wamid, stage, String(err?.message ?? err).slice(0, 1000), JSON.stringify(evt)]
      )
    );
  } catch (dlqErr) {
    console.error('dead letter write failed', { stage, tenantId, error: dlqErr.message });
  }
}

async function refundQuota(tenantId) {
  try {
    await runtimePool.query('SELECT refund_tenant_ai_quota($1::uuid, 1)', [tenantId]);
  } catch (err) {
    console.error('quota refund failed', { tenantId, error: err.message });
  }
}

async function processEvent(evt) {
  const { rows } = await ingressPool.query(
    'SELECT tenant_id, system_prompt FROM resolve_wa_tenant($1) LIMIT 1',
    [evt.phoneNumberId]
  );
  const tenant = rows[0];
  if (!tenant?.tenant_id) return;
  const tenantId = tenant.tenant_id;

  let state;
  try {
    state = await withTenant(runtimePool, tenantId, async (client) => {
      // Data-modifying CTEs are invisible to the rest of their own statement, so the history is a second query.
      const r = await client.query(
        `WITH upserted_contact AS (
           INSERT INTO wa_contacts (tenant_id, wa_id, profile_name, last_user_msg_at)
           VALUES ($1::uuid, $2, $3, NOW())
           ON CONFLICT (tenant_id, wa_id) DO UPDATE
           SET profile_name = COALESCE(EXCLUDED.profile_name, wa_contacts.profile_name), last_user_msg_at = NOW(), updated_at = NOW()
           RETURNING id, tenant_id, bot_paused, paused_until
         ),
         inserted_msg AS (
           INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content)
           SELECT uc.tenant_id, uc.id, $4, 'user', $5 FROM upserted_contact uc
           ON CONFLICT (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING id
         )
         SELECT uc.id AS contact_id, (SELECT id FROM inserted_msg) IS NOT NULL AS is_new_message,
                (uc.bot_paused AND (uc.paused_until IS NULL OR uc.paused_until > NOW())) AS should_pause_bot
         FROM upserted_contact uc`,
        [tenantId, evt.waId, evt.profileName, evt.wamid, evt.textBody]
      );
      const row = r.rows[0];
      if (!row || !row.is_new_message || row.should_pause_bot) return { ...row, claude_messages: [] };

      const hist = await client.query(
        `SELECT role, content FROM (
           SELECT m.id, m.role, m.content, m.created_at FROM wa_messages m
           WHERE m.tenant_id = $1::uuid AND m.contact_id = $2::uuid
           ORDER BY m.created_at DESC, m.id DESC LIMIT 12
         ) sub ORDER BY created_at ASC, id ASC`,
        [tenantId, row.contact_id]
      );
      return { ...row, claude_messages: toClaudeMessages(hist.rows) };
    });
  } catch (err) {
    await recordDeadLetter(tenantId, evt, 'db_context', err);
    return;
  }

  if (!state?.is_new_message || state.should_pause_bot || !state.claude_messages?.length) return;

  const quota = (await runtimePool.query('SELECT allowed FROM consume_tenant_ai_quota($1::uuid, 1)', [tenantId])).rows[0];
  if (!quota?.allowed) return;

  // From here on a failure means the customer got no reply: refund the quota and record a dead letter.
  let cleanText;
  let needsHandoff;
  try {
    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 600,
        system: tenant.system_prompt || DEFAULT_SYSTEM_PROMPT,
        messages: state.claude_messages
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!claudeRes.ok) throw new Error(`Claude API returned ${claudeRes.status}`);
    const data = await claudeRes.json();
    const raw = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    needsHandoff = /\[HANDOFF\]/i.test(raw);
    cleanText = raw.replace(HANDOFF_RE, '').replace(/\s{3,}/g, '\n\n').trim() || FALLBACK_REPLY;
  } catch (err) {
    await refundQuota(tenantId);
    await recordDeadLetter(tenantId, evt, 'claude_call', err, state.contact_id);
    return;
  }

  let outboundWamid;
  try {
    const waRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(evt.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to: evt.waId,
        type: 'text', text: { preview_url: false, body: cleanText }
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!waRes.ok) throw new Error(`WhatsApp API returned ${waRes.status}`);
    outboundWamid = (await waRes.json())?.messages?.[0]?.id ?? null;
  } catch (err) {
    await refundQuota(tenantId);
    await recordDeadLetter(tenantId, evt, 'whatsapp_send', err, state.contact_id);
    return;
  }

  try {
    await withTenant(runtimePool, tenantId, (client) =>
      client.query(
        `WITH ins AS (
           INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata)
           VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, jsonb_build_object('handoff_flagged', $5::boolean))
           RETURNING contact_id, tenant_id
         )
         UPDATE wa_contacts c SET bot_paused = CASE WHEN $5::boolean THEN TRUE ELSE c.bot_paused END,
             paused_reason = CASE WHEN $5::boolean THEN 'claude_handoff' ELSE c.paused_reason END, updated_at = NOW()
         FROM ins WHERE c.id = ins.contact_id AND c.tenant_id = ins.tenant_id`,
        [tenantId, state.contact_id, outboundWamid, cleanText, needsHandoff]
      )
    );
  } catch (err) {
    // The reply was delivered, so the quota stays consumed; only the transcript/handoff write is lost.
    await recordDeadLetter(tenantId, evt, 'save_reply', err, state.contact_id);
  }
}

async function processStatus(status) {
  const err = status.errors?.[0];
  const ts = Number(status.timestamp);
  await ingressPool.query(
    'SELECT * FROM apply_billing_notification_status($1, $2, $3::timestamptz, $4, $5, $6, $7::jsonb)',
    [
      status.id, status.status,
      Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : new Date().toISOString(),
      err?.code != null ? String(err.code) : null, err?.title ?? null,
      (err?.message ?? err?.error_data?.details ?? null)?.toString().slice(0, 1000) ?? null,
      JSON.stringify(status)
    ]
  );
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

  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      for (const msg of value?.messages ?? []) {
        if (msg?.type !== 'text') continue;
        const evt = {
          phoneNumberId: value?.metadata?.phone_number_id,
          waId: msg.from,
          profileName: value?.contacts?.[0]?.profile?.name ?? null,
          wamid: msg.id,
          textBody: msg.text?.body ?? ''
        };
        if (!evt.phoneNumberId || !evt.waId || !evt.wamid) continue;
        enqueue(() => processEvent(evt), `message ${evt.wamid}`);
      }
      for (const status of value?.statuses ?? []) {
        if (!status?.id || !status?.status) continue;
        enqueue(() => processStatus(status), `status ${status.id}`);
      }
    }
  }
});

if (BILLING_DATABASE_URL) {
  registerBillingWebhook(app, new Pool({ connectionString: BILLING_DATABASE_URL }));
}
if (ADMIN_API_TOKEN) {
  if (ADMIN_DATABASE_URL) {
    registerOnboardingRoute(app, new Pool({ connectionString: ADMIN_DATABASE_URL }), { limiter: adminLimiter });
  }
  registerPortalRoutes(app, runtimePool, { limiter: adminLimiter });
}

app.use(publicLimiter, express.static(path.join(__dirname, '../public'), { extensions: ['html'] }));

app.listen(Number(PORT), () => console.log(`Listening on :${PORT}`));
