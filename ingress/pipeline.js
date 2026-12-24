import { withTenant } from './lib/security.js';
import { DEFAULT_MEDIA_HOSTS, downloadWhatsAppMedia } from './lib/media.js';
import { TranscriptionError } from './lib/transcriber.js';
import { assertMetaUrl } from './lib/wa-tokens.js';
import { findKnowledge } from './lib/documents.js';
import { openFormReply, parseFormReply } from './lib/forms.js';
import { createGraph } from './lib/graph.js';
import { orderText, parseOrder, paymentText, salesSettings } from './lib/orders.js';
import { findFlowSteps, stepMessage, stepText } from './lib/flows.js';
import { describeNumbers, readNumbers } from './lib/numbers.js';
import { CONSENT_REPLY, consentIntent, setConsent } from './lib/consent.js';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a concise WhatsApp assistant.';
/** Added to every client's own system prompt, so language and human handoff work whatever the client wrote there. */
export const PLATFORM_RULES = `Rules for every reply:
- Language: reply in the language of the customer's latest message. Customers mostly write in French or English, and may switch at any time: switch with them. If a message is too short to tell, keep the language already used in the conversation; if there is none, answer briefly in both French and English.
- Format: plain text for WhatsApp, usually one to four short sentences. No headings, tables or Markdown links.
- Human handoff: if the customer asks for a person, is upset about a problem you cannot solve, or needs something you cannot do or do not know, start your reply with [HANDOFF], then one short sentence in the customer's language saying that a member of the team will reply here. The marker is removed before sending and stops automatic replies to this customer, so use it only then and never mention it.`;
export const DEFAULT_AUDIO_FALLBACK_REPLY =
  "Sorry, I couldn't listen to your voice note. Could you send your message as text, please?\n\n" +
  "Désolé, je n'ai pas pu écouter votre note vocale. Pourriez-vous envoyer votre message par écrit, s'il vous plaît ?";
export const AUDIO_PLACEHOLDER = '[voice note: could not be transcribed]';
const HANDOFF_RE = /\[HANDOFF\]/gi;
const HANDOFF_FALLBACK_REPLY =
  'Un membre de notre équipe va vous répondre ici.\n\nA member of our team will reply to you here.';
const MAX_WHATSAPP_TEXT = 4096;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Short, log-safe description of a failed API response: status plus the provider's own code and message. */
async function describeFailure(label, res) {
  const err = (await res.json().catch(() => null))?.error;
  const code = err?.code ?? err?.type;
  const detail = err?.error_data?.details ?? err?.message;
  const text = `${label} returned ${res.status}${code != null ? ` (${code})` : ''}${detail ? `: ${String(detail).slice(0, 300)}` : ''}`;
  return Object.assign(new Error(text), { status: res.status, code: Number.isInteger(err?.code) ? err.code : null });
}

/**
 * Turns a verified, parsed WhatsApp webhook payload into message events and delivery statuses.
 * Text (typed, or a tapped button) and audio reach the bot. Photos, documents and the like become kind 'other': stored
 * with a short label so staff see them in the inbox, but the bot does not answer them. Reactions are ignored.
 */
const clip = (v, max = 4000) => String(v ?? '').trim().slice(0, max);

/** The ad a customer tapped to start writing, when Meta says so. */
function adOf(referral) {
  const id = clip(referral?.source_id, 100);
  if (!id || referral.source_type !== 'ad') return null;
  const url = clip(referral.source_url, 600);
  return { id, headline: clip(referral.headline, 200) || null, url: url.startsWith('https://') && url.length <= 500 ? url : null };
}

/** Label stored for a message the bot cannot read, e.g. "[photo] here is my receipt". */
function describeOther(msg) {
  const labels = {
    image: 'photo', video: 'video', document: 'document', sticker: 'sticker', location: 'location', contacts: 'contact card', order: 'order'
  };
  const label = Object.hasOwn(labels, msg.type) ? labels[msg.type] : 'unsupported message';
  const part = msg[msg.type] ?? {};
  const details = [];
  if (msg.type === 'document') details.push(clip(part.filename, 200));
  if (msg.type === 'location') {
    details.push(clip(part.name, 200), clip(part.address, 300));
    if (Number.isFinite(part.latitude) && Number.isFinite(part.longitude)) details.push(`${part.latitude}, ${part.longitude}`);
  }
  if (msg.type === 'contacts' && Array.isArray(part)) {
    details.push(part.slice(0, 5).map((c) => clip([c?.name?.formatted_name, c?.phones?.[0]?.phone].filter(Boolean).join(' '), 120)).join(', '));
  }
  details.push(clip(part.caption, 3000));
  return [`[${label}]`, ...details.filter(Boolean)].join(' ');
}

export function parseWebhookPayload(payload) {
  const messages = [];
  const statuses = [];
  const preferences = []; // "stop / resume offers" chosen inside WhatsApp
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      for (const msg of value?.messages ?? []) {
        // Meta leaves out `from` for some customers with a WhatsApp username; from_user_id (their id for this
        // business) is then the only way to know who wrote and to answer.
        const base = {
          phoneNumberId: value?.metadata?.phone_number_id,
          waId: msg?.from || null,
          userId: msg?.from_user_id || null,
          profileName: value?.contacts?.[0]?.profile?.name ?? null,
          wamid: msg?.id,
          ...(adOf(msg?.referral) ? { ad: adOf(msg.referral) } : {})
        };
        if (!base.phoneNumberId || !(base.waId || base.userId) || !base.wamid) continue;
        if (msg.type === 'reaction' || msg.type === 'system') continue;
        const tapped = msg.button?.text ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title;
        if (msg.type === 'text') {
          messages.push({ ...base, kind: 'text', textBody: msg.text?.body ?? '' });
        } else if ((msg.type === 'button' || msg.type === 'interactive') && tapped) {
          messages.push({ ...base, kind: 'text', messageType: 'button', textBody: clip(tapped), replyId: clip(msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id, 256) });
        } else if (msg.interactive?.type === 'nfm_reply' && parseFormReply(msg.interactive.nfm_reply)) {
          messages.push({ ...base, kind: 'form', messageType: 'form', textBody: '[form]', formReply: parseFormReply(msg.interactive.nfm_reply) });
        } else if (msg.type === 'order' && parseOrder(msg.order)) {
          const order = parseOrder(msg.order);
          messages.push({ ...base, kind: 'order', messageType: 'order', textBody: orderText(order), order });
        } else if (msg.type === 'audio' && msg.audio?.id) {
          messages.push({
            ...base,
            kind: 'audio',
            textBody: '',
            media: { id: String(msg.audio.id), mimeType: msg.audio.mime_type ?? null, voice: msg.audio.voice === true }
          });
        } else {
          const media = msg[msg.type];
          messages.push({
            ...base,
            kind: 'other',
            messageType: clip(msg.type, 32) || 'unsupported',
            textBody: describeOther(msg),
            metadata: media?.id
              ? { media_id: String(media.id), mime_type: media.mime_type ?? null, ...(media.filename ? { file_name: clip(media.filename, 200) } : {}) }
              : {}
          });
        }
      }
      for (const p of value?.user_preferences ?? []) {
        const phoneNumberId = value?.metadata?.phone_number_id;
        if (p?.category !== 'marketing_messages' || !['stop', 'resume'].includes(p.value) || !phoneNumberId || !(p.wa_id || p.user_id)) continue;
        preferences.push({ phoneNumberId, waId: p.wa_id ?? null, userId: p.user_id ?? null, status: p.value === 'stop' ? 'opted_out' : 'opted_in' });
      }
      for (const status of value?.statuses ?? []) {
        if (status?.id && status?.status) statuses.push({ ...status, phoneNumberId: value?.metadata?.phone_number_id ?? null });
      }
    }
  }
  return { messages, statuses, preferences };
}

/**
 * Claude requires alternating roles starting with "user". Rows can break that (paused bot, failed replies), so
 * consecutive same-role rows are merged, leading assistant rows dropped, and empty content skipped. Failed voice
 * notes and the "please send text" replies to them are left out; transcripts are labelled as voice notes.
 * A campaign the customer is answering is kept as context in front of their message, so "yes" makes sense.
 */
export function toClaudeMessages(rows) {
  const out = [];
  let campaign = null;
  for (const { role, content, metadata } of rows) {
    if (role !== 'user' && role !== 'assistant') continue;
    if (metadata?.transcription_failed || metadata?.audio_fallback) continue;
    let text = String(content ?? '').trim();
    if (!text) continue;
    if (role === 'user' && metadata?.source === 'audio') text = `[voice note transcript] ${text}`;
    if (!out.length && role === 'assistant') { // Claude's history must start with the customer
      if (metadata?.campaign_id) campaign = text;
      continue;
    }
    if (!out.length && campaign) text = `[Offer we sent this customer earlier: ${campaign}]\n\n${text}`;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${text}`;
    else out.push({ role, content: text });
  }
  return out;
}

export function createPipeline({
  runtimePool, ingressPool = runtimePool, transcriber = null, fetchImpl = fetch, tokenResolver = null, payments = null, config
}) {
  const {
    whatsappToken,
    graphVersion = 'v26.0',
    anthropicApiKey,
    anthropicModel,
    anthropicEffort = 'low',
    fetchTimeoutMs = 20_000,
    claudeTimeoutMs = 45_000,
    lookupRetryMs = 500,
    mediaTimeoutMs = 15_000,
    uploadTimeoutMs = 60_000,
    maxAudioBytes = 2 * 1024 * 1024,
    maxTranscriptChars = 4000,
    mediaHosts = DEFAULT_MEDIA_HOSTS,
    audioFallbackReply = DEFAULT_AUDIO_FALLBACK_REPLY
  } = config;
  // Per-tenant token (ingress/lib/wa-tokens.js) with the global token as fallback; global-only when not configured.
  const getToken = tokenResolver ? (tenantId) => tokenResolver.getToken(tenantId) : async () => whatsappToken;

  const graph = createGraph({ getToken, graphVersion, fetchImpl, timeoutMs: 5000 });

  /** The webhook only carries product codes: their names are asked of Meta, and the codes are shown if it will not say. */
  async function nameItems(tenantId, order) {
    if (!/^\d{5,30}$/.test(order.catalogId)) return order;
    try {
      const query = new URLSearchParams({ fields: 'retailer_id,name', filter: JSON.stringify({ retailer_id: { is_any: order.items.map((i) => i.sku) } }), limit: '50' });
      const found = await graph(tenantId, `${order.catalogId}/products?${query}`);
      const names = new Map((found?.data ?? []).map((p) => [String(p.retailer_id), clip(p.name, 100)]));
      return { ...order, items: order.items.map((i) => ({ ...i, name: names.get(i.sku) || i.sku })) };
    } catch (err) {
      console.error('product names not read', { tenantId, error: err.message });
      return order;
    }
  }

  /**
   * Answers an order from the catalogue: the total, and how to pay. A failure here is only logged, because a retry
   * would let the AI answer in its place: the order is in the Sales tab, where a colleague can send the answer again.
   */
  async function deliverOrder(tenantId, evt, contactId, order) {
    let url = null;
    try {
      url = payments ? await payments.linkFor(tenantId, order.id) : null;
    } catch (err) {
      console.error('payment link not made', { tenantId, orderId: order.id, error: err.message });
    }
    try {
      const settings = await withTenant(runtimePool, tenantId, (client) => salesSettings(client, tenantId));
      const text = paymentText(order, { url, instructions: settings.provider === 'manual' ? settings.instructions : null, fromCatalogue: true });
      const wamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt, text);
      await saveAssistantReply(tenantId, contactId, wamid, text, false, { order_id: order.id }, evt.phoneNumberId);
    } catch (err) {
      console.error('order not answered', { tenantId, orderId: order.id, error: err.message });
    }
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

  /** `to` is a phone number, or { waId, userId }: Meta's user id is used only when there is no phone number. */
  async function sendWhatsAppMessage(tenantId, phoneNumberId, to, message) {
    const { waId, userId } = typeof to === 'object' ? to : { waId: to };
    const url = assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`);
    const token = await getToken(tenantId);
    const waRes = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', ...(waId ? { to: waId } : { recipient: userId }),
        ...message
      }),
      signal: AbortSignal.timeout(fetchTimeoutMs)
    });
    // Meta's code matters: 131042, for example, means the client's own Meta account has a payment problem.
    if (!waRes.ok) throw await describeFailure('WhatsApp API', waRes);
    return (await waRes.json())?.messages?.[0]?.id ?? null;
  }

  const sendWhatsAppText = (tenantId, phoneNumberId, to, body) =>
    sendWhatsAppMessage(tenantId, phoneNumberId, to, { type: 'text', text: { preview_url: false, body } });

  /** Uploads a file to Meta and returns its id. Errors carry `notSent: true`: no customer can have received anything. */
  async function uploadWhatsAppFile(tenantId, phoneNumberId, { buffer, mimeType, fileName }) {
    try {
      const url = assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/media`);
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', mimeType);
      form.set('file', new Blob([buffer], { type: mimeType }), fileName);
      const res = await fetchImpl(url, {
        method: 'POST', headers: { Authorization: `Bearer ${await getToken(tenantId)}` }, redirect: 'error', body: form,
        signal: AbortSignal.timeout(uploadTimeoutMs)
      });
      if (!res.ok) throw await describeFailure('WhatsApp media upload', res);
      const id = (await res.json())?.id;
      if (!id) throw new Error('WhatsApp media upload returned no id');
      return id;
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { notSent: true });
    }
  }

  /** Uploads a file, then sends it. kind: 'image' | 'video' | 'document'. */
  async function sendWhatsAppFile(tenantId, phoneNumberId, to, { kind, buffer, mimeType, fileName, caption }) {
    const id = await uploadWhatsAppFile(tenantId, phoneNumberId, { buffer, mimeType, fileName });
    return sendWhatsAppMessage(tenantId, phoneNumberId, to, {
      type: kind, [kind]: { id, ...(caption ? { caption } : {}), ...(kind === 'document' ? { filename: fileName } : {}) }
    });
  }

  /** Downloads a file a customer sent. The media id comes from a stored message, so it belongs to this tenant. */
  async function fetchWhatsAppFile(tenantId, mediaId, { maxBytes, allowedTypes }) {
    return downloadWhatsAppMedia({
      mediaId, token: await getToken(tenantId), graphVersion, maxBytes, timeoutMs: uploadTimeoutMs, allowedHosts: mediaHosts, allowedTypes, fetchImpl
    });
  }

  /** phoneNumberId: the client's number it was sent from. */
  async function saveAssistantReply(tenantId, contactId, wamid, text, handoff, extraMetadata = {}, phoneNumberId = null) {
    await withTenant(runtimePool, tenantId, (client) =>
      client.query(
        `WITH ins AS (
           INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata, sender_type, delivery_status, phone_number_id)
           VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, $6::jsonb || jsonb_build_object('handoff_flagged', $5::boolean), 'bot', 'sent', $7)
           RETURNING contact_id, tenant_id
         )
         UPDATE wa_contacts c SET bot_paused = CASE WHEN $5::boolean THEN TRUE ELSE c.bot_paused END,
             paused_until = CASE WHEN $5::boolean THEN NULL ELSE c.paused_until END,
             paused_reason = CASE WHEN $5::boolean AND NOT (c.bot_paused AND c.paused_reason = 'staff_takeover')
                                  THEN 'claude_handoff' ELSE c.paused_reason END, updated_at = NOW()
         FROM ins WHERE c.id = ins.contact_id AND c.tenant_id = ins.tenant_id`,
        [tenantId, contactId, wamid, text, handoff, JSON.stringify(extraMetadata), phoneNumberId]
      )
    );
  }

  /**
   * Voice note -> text. A cheap dedupe check runs first so a redelivered webhook is not downloaded or billed twice
   * (the INSERT ... ON CONFLICT later stays the real dedupe). Returns the transcribed event, or null to stop.
   */
  async function transcribeAudioEvent(tenant, evt, fail) {
    const tenantId = tenant.tenant_id;
    try {
      const seen = await withTenant(runtimePool, tenantId, async (client) => (await client.query(
        `SELECT EXISTS (SELECT 1 FROM wa_messages WHERE tenant_id = $1::uuid AND wa_message_id = $2) AS seen`,
        [tenantId, evt.wamid]
      )).rows[0]?.seen);
      if (seen) return null;
    } catch (err) {
      await fail(tenantId, evt, 'db_context', err);
      return null;
    }
    // Trial over, unpaid or quota used up: nothing will be answered, so do not pay for a transcription either.
    if (tenant.has_quota === false) {
      const metadata = { source: 'audio', voice: evt.media.voice === true, media_id: evt.media.id, mime_type: evt.media.mimeType };
      return { ...evt, textBody: AUDIO_PLACEHOLDER, noReply: true, metadata: { ...metadata, transcription_failed: true, reason: 'no_quota' } };
    }
    return transcribeEvent(tenantId, evt, fail);
  }

  /**
   * Downloads and transcribes a voice note (held in memory only). Returns the event with textBody/metadata filled
   * in, or with `audioFailed: true` after reporting the failed stage to `fail`. Also used by the retry worker.
   */
  async function transcribeEvent(tenantId, evt, fail = recordDeadLetter) {
    const metadata = { source: 'audio', voice: evt.media.voice === true, media_id: evt.media.id, mime_type: evt.media.mimeType };
    if (!transcriber) {
      return { ...evt, textBody: AUDIO_PLACEHOLDER, audioFailed: true, metadata: { ...metadata, transcription_failed: true, reason: 'transcriber_disabled' } };
    }

    let stage = 'media_download';
    try {
      const { buffer, mimeType } = await downloadWhatsAppMedia({
        mediaId: evt.media.id, phoneNumberId: evt.phoneNumberId, token: await getToken(tenantId), graphVersion,
        maxBytes: maxAudioBytes, timeoutMs: mediaTimeoutMs, allowedHosts: mediaHosts, fetchImpl
      });
      stage = 'transcription';
      const result = await transcriber.transcribe({ audio: buffer, mimeType });
      const text = String(result?.text ?? '').trim().slice(0, maxTranscriptChars);
      if (!text) throw new TranscriptionError('empty transcript');
      return {
        ...evt,
        textBody: text,
        metadata: { ...metadata, transcriber: transcriber.name, transcript_language: result.language ?? null }
      };
    } catch (err) {
      await fail(tenantId, evt, stage, err);
      return { ...evt, textBody: AUDIO_PLACEHOLDER, audioFailed: true, metadata: { ...metadata, transcription_failed: true, failed_stage: stage } };
    }
  }

  /** The message is already ACKed and has no tenant to file a dead letter under, so ride out a short database outage. */
  async function resolveTenant(phoneNumberId) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await ingressPool.query(
          'SELECT tenant_id, system_prompt, has_quota, subscription_status FROM resolve_wa_tenant($1) LIMIT 1', [phoneNumberId]
        )).rows[0];
      } catch (err) {
        if (attempt >= 5) throw err;
        await sleep(lookupRetryMs * 2 ** (attempt - 1));
      }
    }
  }

  /**
   * Keeps one contact per person when Meta sends both the phone number and the user id.
   * before: a contact known only by user id gets its phone number, so the upsert finds it.
   * after:  the user id is stored on the contact, so a later message without the number still finds it.
   */
  async function linkUserId(client, tenantId, evt, when) {
    await client.query(
      when === 'before'
        ? `UPDATE wa_contacts c SET wa_id = $2 WHERE c.tenant_id = $1::uuid AND c.wa_user_id = $3 AND c.wa_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM wa_contacts o WHERE o.tenant_id = $1::uuid AND o.wa_id = $2)`
        : `UPDATE wa_contacts c SET wa_user_id = $3 WHERE c.tenant_id = $1::uuid AND c.wa_id = $2 AND c.wa_user_id IS DISTINCT FROM $3
             AND NOT EXISTS (SELECT 1 FROM wa_contacts o WHERE o.tenant_id = $1::uuid AND o.wa_user_id = $3)`,
      [tenantId, evt.waId, evt.userId]
    );
  }

  /** True when a person has the conversation right now. */
  async function isPaused(tenantId, contactId) {
    return withTenant(runtimePool, tenantId, async (client) => (await client.query(
      `SELECT (bot_paused AND (paused_until IS NULL OR paused_until > NOW())) AS paused
       FROM wa_contacts WHERE tenant_id = $1::uuid AND id = $2::uuid`, [tenantId, contactId]
    )).rows[0]?.paused === true);
  }

  /**
   * Handles one inbound message end to end. Options (used by the retry worker): `tenant` skips the phone-number
   * lookup, and `onDeadLetter(tenantId, evt, stage, err, contactId)` replaces the dead-letter insert.
   */
  async function processEvent(inbound, { tenant: knownTenant = null, onDeadLetter = recordDeadLetter } = {}) {
    const tenant = knownTenant ?? await resolveTenant(inbound.phoneNumberId);
    if (!tenant?.tenant_id) return;
    const tenantId = tenant.tenant_id;
    const fail = onDeadLetter;

    let evt = inbound.kind === 'audio' ? await transcribeAudioEvent(tenant, inbound, fail) : inbound;
    if (!evt) return;
    if (evt.kind === 'order') {
      const order = await nameItems(tenantId, evt.order);
      evt = { ...evt, order, textBody: orderText(order) };
    }

    let state;
    try {
      state = await withTenant(runtimePool, tenantId, async (client) => {
        if (evt.waId && evt.userId) await linkUserId(client, tenantId, evt, 'before');
        const filled = evt.kind === 'form' ? await openFormReply(client, tenantId, evt.formReply) : null;
        // Data-modifying CTEs are invisible to the rest of their own statement, so the history is a second query.
        const r = await client.query(
          `WITH upserted_contact AS (
             INSERT INTO wa_contacts (tenant_id, wa_id, wa_user_id, profile_name, last_user_msg_at, last_phone_number_id)
             VALUES ($1::uuid, $2, CASE WHEN $2::text IS NULL THEN $8::text END, $3, NOW(), $9)
             ON CONFLICT ${evt.waId ? '(tenant_id, wa_id)' : '(tenant_id, wa_user_id) WHERE wa_user_id IS NOT NULL'} DO UPDATE
             SET last_phone_number_id = EXCLUDED.last_phone_number_id, profile_name = COALESCE(EXCLUDED.profile_name, wa_contacts.profile_name), last_user_msg_at = NOW(), updated_at = NOW()
             RETURNING id, tenant_id, bot_paused, paused_until
           ),
           inserted_msg AS (
             INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata, sender_type, message_type, phone_number_id)
             SELECT uc.tenant_id, uc.id, $4, 'user', $5, $6::jsonb, 'customer', $7, $9 FROM upserted_contact uc
             ON CONFLICT (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING id
           )
           SELECT uc.id AS contact_id, (SELECT id FROM inserted_msg) IS NOT NULL AS is_new_message, (SELECT id FROM inserted_msg) AS message_id,
                  (uc.bot_paused AND (uc.paused_until IS NULL OR uc.paused_until > NOW())) AS should_pause_bot
           FROM upserted_contact uc`,
          [tenantId, evt.waId ?? null, evt.profileName, evt.wamid, filled?.text ?? evt.textBody, JSON.stringify(filled ? { form_id: filled.form.id } : evt.metadata ?? {}),
            evt.messageType ?? (evt.kind === 'audio' ? 'audio' : 'text'), evt.userId ?? null, evt.phoneNumberId]
        );
        const row = r.rows[0];
        if (row && evt.waId && evt.userId) await linkUserId(client, tenantId, evt, 'after');
        if (filled && row?.is_new_message) {
          await client.query('INSERT INTO wa_form_answers (tenant_id, form_id, contact_id, answers) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::jsonb)',
            [tenantId, filled.form.id, row.contact_id, JSON.stringify(filled.answers)]);
        }
        if (evt.ad && row?.is_new_message) {
          await client.query('INSERT INTO wa_ad_referrals (tenant_id, contact_id, ad_id, headline, ad_url) VALUES ($1::uuid, $2::uuid, $3, $4, $5) ON CONFLICT DO NOTHING',
            [tenantId, row.contact_id, evt.ad.id, evt.ad.headline, evt.ad.url]);
        }
        let order = null;
        if (evt.kind === 'order' && row?.is_new_message) {
          order = (await client.query(
            `INSERT INTO wa_orders (tenant_id, contact_id, source, items, note, amount, currency) VALUES ($1::uuid, $2::uuid, 'catalogue', $3::jsonb, $4, $5, $6)
             RETURNING id, number, items, note, amount::float, currency`,
            [tenantId, row.contact_id, JSON.stringify(evt.order.items), evt.order.note, evt.order.amount, evt.order.currency]
          )).rows[0];
        }
        // STOP and START words are answered here, without the AI. START only undoes a STOP; otherwise it is a normal message.
        const intent = row?.is_new_message && evt.kind === 'text' ? consentIntent(evt.textBody) : null;
        if (row?.is_new_message) {
          // Counts for the last campaign this person got, once.
          await client.query(
            `UPDATE wa_campaign_recipients r SET ${intent === 'opted_out' ? 'refused_at' : 'replied_at'} = NOW()
             WHERE r.tenant_id = $1::uuid AND r.contact_id = $2::uuid AND r.${intent === 'opted_out' ? 'refused_at' : 'replied_at'} IS NULL
               AND r.campaign_id = (SELECT x.campaign_id FROM wa_campaign_recipients x WHERE x.tenant_id = $1::uuid AND x.contact_id = $2::uuid
                 AND x.status IN ('sent', 'delivered', 'read', 'unknown') AND x.sent_at > NOW() - INTERVAL '7 days' ORDER BY x.sent_at DESC LIMIT 1)`,
            [tenantId, row.contact_id]
          );
        }
        if (intent) {
          const changed = await setConsent(client, tenantId, row.contact_id, intent,
            { source: 'customer', detail: clip(evt.textBody, 50), onlyFrom: intent === 'opted_in' ? 'opted_out' : null });
          if (changed || intent === 'opted_out') return { ...row, consent: intent, claude_messages: [] };
        }
        if (!row || !row.is_new_message || row.should_pause_bot || evt.audioFailed || evt.noReply || evt.kind === 'other') return { ...row, claude_messages: [] };

        if (evt.kind === 'order') {
          return { ...row, order: ['trialing', 'active'].includes(tenant.subscription_status) ? order : null, claude_messages: [] };
        }
        if (evt.kind === 'form') {
          // Thanks from the form itself, then the rest of the chatbot that sent it. The AI has nothing to answer.
          if (!filled || !['trialing', 'active'].includes(tenant.subscription_status)) return { ...row, claude_messages: [] };
          const next = filled.after ? await findFlowSteps(client, tenantId, row.contact_id, row.message_id, { after: filled.after, phoneNumberId: evt.phoneNumberId }) : null;
          return { ...row, flow: { flowId: null, staff: false, ...next, steps: [{ id: 'thanks', text: filled.form.thanks }, ...(next?.steps ?? [])] }, claude_messages: [] };
        }
        // The client's own menus and fixed answers come before the AI and do not use its quota.
        if (evt.kind === 'text' && ['trialing', 'active'].includes(tenant.subscription_status)) {
          const flow = await findFlowSteps(client, tenantId, row.contact_id, row.message_id, evt);
          if (flow) return { ...row, flow, claude_messages: [] };
        }
        return { ...row, claude_messages: await loadClaudeHistory(client, tenantId, row.contact_id) };
      });
    } catch (err) {
      await fail(tenantId, evt, 'db_context', err);
      return;
    }

    if (!state?.is_new_message || state.should_pause_bot || evt.noReply || evt.kind === 'other') return;
    if (state.consent) {
      // The choice is already stored. If this confirmation cannot be sent, the AI must not answer in its place.
      try {
        const wamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt, CONSENT_REPLY[state.consent]);
        await saveAssistantReply(tenantId, state.contact_id, wamid, CONSENT_REPLY[state.consent], false, { consent: state.consent }, evt.phoneNumberId);
      } catch (err) {
        console.error('consent confirmation not sent', { tenantId, error: err.message });
      }
      return;
    }
    if (evt.kind === 'order') {
      if (state.order) await deliverOrder(tenantId, evt, state.contact_id, state.order);
      return;
    }
    if (state.flow) {
      await deliverFlow(tenantId, evt, state.contact_id, state.flow, fail);
      return;
    }
    await deliverReply(tenant, evt, state.contact_id, state.claude_messages, fail);
  }

  /** Sends the messages of a chat flow, in order. If one cannot be sent, the retry worker lets the AI answer instead. */
  async function deliverFlow(tenantId, evt, contactId, { flowId, steps, staff }, fail) {
    const messages = steps.map((s) => ({ text: stepText(s), payload: stepMessage(flowId, s), metadata: { flow_id: flowId, flow_step: s.id } }));
    if (staff) messages.push({ text: HANDOFF_FALLBACK_REPLY, handoff: true, metadata: { flow_id: flowId } });
    for (const { text, payload, handoff = false, metadata } of messages) {
      let wamid;
      try {
        wamid = payload ? await sendWhatsAppMessage(tenantId, evt.phoneNumberId, evt, payload) : await sendWhatsAppText(tenantId, evt.phoneNumberId, evt, text);
      } catch (err) {
        await fail(tenantId, evt, 'whatsapp_send', err, contactId);
        return;
      }
      try {
        await saveAssistantReply(tenantId, contactId, wamid, text, handoff, metadata, evt.phoneNumberId);
      } catch (err) {
        await fail(tenantId, { ...evt, reply: { wamid, text, handoff, metadata } }, 'save_reply', err, contactId);
        return;
      }
    }
  }

  /** Last 12 messages of a contact, oldest first, shaped for Claude. Runs on a client already in tenant context. */
  async function loadClaudeHistory(client, tenantId, contactId) {
    const hist = await client.query(
      `SELECT role, content, metadata FROM (
         SELECT m.id, m.role, m.content, m.metadata, m.created_at FROM wa_messages m
         WHERE m.tenant_id = $1::uuid AND m.contact_id = $2::uuid AND m.delivery_status IS DISTINCT FROM 'failed'
         ORDER BY m.created_at DESC, m.id DESC LIMIT 12
       ) sub ORDER BY created_at ASC, id ASC`,
      [tenantId, contactId]
    );
    return toClaudeMessages(hist.rows);
  }

  /**
   * Claude call. Returns the reply with [HANDOFF] stripped and whether a human handoff was requested.
   * Current Claude models think before answering and that counts towards max_tokens, so the cap leaves room for it and
   * effort is kept low; reply length is set by PLATFORM_RULES. An answer with no text is an error (it is retried).
   */
  async function generateReply(systemPrompt, messages, knowledge = '') {
    const claudeRes = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': anthropicApiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: anthropicModel,
        max_tokens: 4096,
        ...(anthropicEffort ? { output_config: { effort: anthropicEffort } } : {}),
        system: [systemPrompt || DEFAULT_SYSTEM_PROMPT, knowledge, PLATFORM_RULES].filter(Boolean).join('\n\n'),
        messages
      }),
      signal: AbortSignal.timeout(claudeTimeoutMs)
    });
    if (!claudeRes.ok) throw await describeFailure('Claude API', claudeRes);
    const data = await claudeRes.json();
    const raw = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (data.stop_reason === 'refusal') return { needsHandoff: true, cleanText: HANDOFF_FALLBACK_REPLY };
    const needsHandoff = /\[HANDOFF\]/i.test(raw);
    const text = raw.replace(HANDOFF_RE, '').replace(/\s{3,}/g, '\n\n').trim();
    if (!text && !needsHandoff) throw new Error(`Claude returned no text (stop_reason ${data.stop_reason ?? 'unknown'})`);
    return { needsHandoff, cleanText: (text || HANDOFF_FALLBACK_REPLY).slice(0, MAX_WHATSAPP_TEXT) };
  }

  /**
   * Answers a stored user message: the "please send text" fallback for an untranscribable voice note, otherwise
   * quota -> Claude -> WhatsApp -> save. Failures go to `fail`; a save_reply failure carries the delivered reply in
   * the event (`evt.reply`) so it can be saved later without sending again. Returns 'replied', 'fallback_sent',
   * 'no_history', 'no_quota', 'bot_paused' or 'failed'. Also used by the retry worker.
   */
  async function deliverReply(tenant, evt, contactId, claudeMessages, fail = recordDeadLetter) {
    const tenantId = tenant.tenant_id;

    // Untranscribable voice note: ask for text. No Claude call, so no quota is consumed.
    if (evt.audioFailed) {
      let wamid;
      try {
        wamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt, audioFallbackReply);
      } catch (err) {
        await fail(tenantId, evt, 'whatsapp_send', err, contactId);
        return 'failed';
      }
      try {
        await saveAssistantReply(tenantId, contactId, wamid, audioFallbackReply, false, { audio_fallback: true }, evt.phoneNumberId);
      } catch (err) {
        const reply = { wamid, text: audioFallbackReply, handoff: false, metadata: { audio_fallback: true } };
        await fail(tenantId, { ...evt, reply }, 'save_reply', err, contactId);
        return 'failed';
      }
      return 'fallback_sent';
    }

    // Claude rejects a conversation that ends with an assistant turn (two messages answered at the same moment).
    const messages = [...(claudeMessages ?? [])];
    while (messages.length && messages.at(-1).role !== 'user') messages.pop();
    if (!messages.length) return 'no_history';

    let quota;
    try {
      quota = (await runtimePool.query('SELECT allowed FROM consume_tenant_ai_quota($1::uuid, 1)', [tenantId])).rows[0];
    } catch (err) {
      await fail(tenantId, evt, 'db_context', err, contactId);
      return 'failed';
    }
    if (!quota?.allowed) return 'no_quota';

    // From here on a failure means the customer got no reply: refund the quota and record a dead letter.
    let cleanText;
    let needsHandoff;
    try {
      const question = messages.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join('\n');
      const knowledge = await withTenant(runtimePool, tenantId, async (client) => [
        describeNumbers(await readNumbers(client), evt.phoneNumberId), await findKnowledge(client, tenantId, question)
      ].filter(Boolean).join('\n\n'));
      ({ cleanText, needsHandoff } = await generateReply(tenant.system_prompt, messages, knowledge));
    } catch (err) {
      await refundQuota(tenantId);
      await fail(tenantId, evt, 'claude_call', err, contactId);
      return 'failed';
    }

    // Claude takes seconds; a staff member may have taken over meanwhile. Their word wins and the reply is dropped.
    let outboundWamid;
    try {
      if (await isPaused(tenantId, contactId)) {
        await refundQuota(tenantId);
        return 'bot_paused';
      }
      outboundWamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt, cleanText);
    } catch (err) {
      await refundQuota(tenantId);
      await fail(tenantId, evt, 'whatsapp_send', err, contactId);
      return 'failed';
    }

    try {
      await saveAssistantReply(tenantId, contactId, outboundWamid, cleanText, needsHandoff, {}, evt.phoneNumberId);
    } catch (err) {
      // The reply was delivered, so the quota stays consumed; only the transcript/handoff write is lost. The reply
      // goes into the dead letter so the retry worker can save it without sending it again.
      const reply = { wamid: outboundWamid, text: cleanText, handoff: needsHandoff, metadata: {} };
      await fail(tenantId, { ...evt, reply }, 'save_reply', err, contactId);
      return 'failed';
    }
    return 'replied';
  }

  /** A customer stopped or resumed offers in WhatsApp itself. "Resume" only undoes a stop: it is not a first opt-in. */
  async function processPreference({ phoneNumberId, waId, userId, status }) {
    const tenant = await resolveTenant(phoneNumberId);
    if (!tenant?.tenant_id) return;
    await withTenant(runtimePool, tenant.tenant_id, async (client) => {
      const contact = (await client.query(
        'SELECT id FROM wa_contacts WHERE tenant_id = $1::uuid AND (wa_id = $2 OR wa_user_id = $3) LIMIT 1', [tenant.tenant_id, waId, userId]
      )).rows[0];
      if (contact) await setConsent(client, tenant.tenant_id, contact.id, status, { source: 'whatsapp', onlyFrom: status === 'opted_in' ? 'opted_out' : null });
    });
  }

  /** Stores a delivery status. Returns false when no message or billing notice with that id exists (yet). */
  async function processStatus({ phoneNumberId = null, ...status }) {
    const err = status.errors?.[0];
    const { rows: [msg] } = await ingressPool.query(
      'SELECT apply_wa_message_status($1, $2, $3, $4) AS found',
      [phoneNumberId, status.id, status.status, err ? [err.code, err.title ?? err.message].filter(Boolean).join(' ') : null]
    );
    if (msg?.found) return true;
    const ts = Number(status.timestamp);
    const { rows: [notice] } = await ingressPool.query(
      'SELECT * FROM apply_billing_notification_status($1, $2, $3::timestamptz, $4, $5, $6, $7::jsonb)',
      [
        status.id, status.status,
        Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : new Date().toISOString(),
        err?.code != null ? String(err.code) : null, err?.title ?? null,
        (err?.message ?? err?.error_data?.details ?? null)?.toString().slice(0, 1000) ?? null,
        JSON.stringify(status)
      ]
    );
    return notice?.matched === true;
  }

  return {
    processEvent,
    processStatus,
    // Building blocks reused by the dead-letter retry worker (ingress/lib/dlq-retry.js).
    transcribeEvent,
    deliverReply,
    loadClaudeHistory,
    saveAssistantReply,
    recordDeadLetter,
    processPreference,
    // Used by the staff inbox (ingress/inbox.js) and campaigns.
    getToken,
    sendWhatsAppMessage,
    sendWhatsAppText,
    sendWhatsAppFile,
    uploadWhatsAppFile,
    fetchWhatsAppFile
  };
}
