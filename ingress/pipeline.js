import { withTenant } from './lib/security.js';
import { DEFAULT_MEDIA_HOSTS, downloadWhatsAppMedia } from './lib/media.js';
import { TranscriptionError } from './lib/transcriber.js';
import { assertMetaUrl } from './lib/wa-tokens.js';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a concise WhatsApp assistant. Reply in plain text. Start with [HANDOFF] if human escalation is needed.';
export const DEFAULT_AUDIO_FALLBACK_REPLY =
  "Sorry, I couldn't listen to your voice note. Could you send your message as text, please?\n\n" +
  "Désolé, je n'ai pas pu écouter votre note vocale. Pourriez-vous envoyer votre message par écrit, s'il vous plaît ?";
export const AUDIO_PLACEHOLDER = '[voice note: could not be transcribed]';
const HANDOFF_RE = /\[HANDOFF\]/gi;
const FALLBACK_REPLY = 'Let me connect you with a specialist.';

/**
 * Turns a verified, parsed WhatsApp webhook payload into message events and delivery statuses.
 * Text and audio (voice notes and audio files) are handled; other message types are ignored.
 */
export function parseWebhookPayload(payload) {
  const messages = [];
  const statuses = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      for (const msg of value?.messages ?? []) {
        const base = {
          phoneNumberId: value?.metadata?.phone_number_id,
          waId: msg?.from,
          profileName: value?.contacts?.[0]?.profile?.name ?? null,
          wamid: msg?.id
        };
        if (!base.phoneNumberId || !base.waId || !base.wamid) continue;
        if (msg.type === 'text') {
          messages.push({ ...base, kind: 'text', textBody: msg.text?.body ?? '' });
        } else if (msg.type === 'audio' && msg.audio?.id) {
          messages.push({
            ...base,
            kind: 'audio',
            textBody: '',
            media: { id: String(msg.audio.id), mimeType: msg.audio.mime_type ?? null, voice: msg.audio.voice === true }
          });
        }
      }
      for (const status of value?.statuses ?? []) {
        if (status?.id && status?.status) statuses.push(status);
      }
    }
  }
  return { messages, statuses };
}

/**
 * Claude requires alternating roles starting with "user". Rows can break that (paused bot, failed replies), so
 * consecutive same-role rows are merged, leading assistant rows dropped, and empty content skipped. Failed voice
 * notes and the "please send text" replies to them are left out; transcripts are labelled as voice notes.
 */
export function toClaudeMessages(rows) {
  const out = [];
  for (const { role, content, metadata } of rows) {
    if (role !== 'user' && role !== 'assistant') continue;
    if (metadata?.transcription_failed || metadata?.audio_fallback) continue;
    let text = String(content ?? '').trim();
    if (!text) continue;
    if (role === 'user' && metadata?.source === 'audio') text = `[voice note transcript] ${text}`;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

export function createPipeline({
  runtimePool, ingressPool = runtimePool, transcriber = null, fetchImpl = fetch, tokenResolver = null, config
}) {
  const {
    whatsappToken,
    graphVersion = 'v26.0',
    anthropicApiKey,
    anthropicModel,
    fetchTimeoutMs = 20_000,
    mediaTimeoutMs = 15_000,
    maxAudioBytes = 2 * 1024 * 1024,
    maxTranscriptChars = 4000,
    mediaHosts = DEFAULT_MEDIA_HOSTS,
    audioFallbackReply = DEFAULT_AUDIO_FALLBACK_REPLY
  } = config;
  // Per-tenant token (ingress/lib/wa-tokens.js) with the global token as fallback; global-only when not configured.
  const getToken = tokenResolver ? (tenantId) => tokenResolver.getToken(tenantId) : async () => whatsappToken;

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

  async function sendWhatsAppText(tenantId, phoneNumberId, to, body) {
    const url = assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`);
    const token = await getToken(tenantId);
    const waRes = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to,
        type: 'text', text: { preview_url: false, body }
      }),
      signal: AbortSignal.timeout(fetchTimeoutMs)
    });
    if (!waRes.ok) throw new Error(`WhatsApp API returned ${waRes.status}`);
    return (await waRes.json())?.messages?.[0]?.id ?? null;
  }

  async function saveAssistantReply(tenantId, contactId, wamid, text, handoff, extraMetadata = {}) {
    await withTenant(runtimePool, tenantId, (client) =>
      client.query(
        `WITH ins AS (
           INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata)
           VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, $6::jsonb || jsonb_build_object('handoff_flagged', $5::boolean))
           RETURNING contact_id, tenant_id
         )
         UPDATE wa_contacts c SET bot_paused = CASE WHEN $5::boolean THEN TRUE ELSE c.bot_paused END,
             paused_reason = CASE WHEN $5::boolean THEN 'claude_handoff' ELSE c.paused_reason END, updated_at = NOW()
         FROM ins WHERE c.id = ins.contact_id AND c.tenant_id = ins.tenant_id`,
        [tenantId, contactId, wamid, text, handoff, JSON.stringify(extraMetadata)]
      )
    );
  }

  /**
   * Voice note -> text. A cheap dedupe check runs first so a redelivered webhook is not downloaded or billed twice
   * (the INSERT ... ON CONFLICT later stays the real dedupe). Returns the transcribed event, or null to stop.
   */
  async function transcribeAudioEvent(tenantId, evt, fail) {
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

  /**
   * Handles one inbound message end to end. Options (used by the retry worker): `tenant` skips the phone-number
   * lookup, and `onDeadLetter(tenantId, evt, stage, err, contactId)` replaces the dead-letter insert.
   */
  async function processEvent(inbound, { tenant: knownTenant = null, onDeadLetter = recordDeadLetter } = {}) {
    let tenant = knownTenant;
    if (!tenant) {
      const { rows } = await ingressPool.query(
        'SELECT tenant_id, system_prompt FROM resolve_wa_tenant($1) LIMIT 1',
        [inbound.phoneNumberId]
      );
      tenant = rows[0];
    }
    if (!tenant?.tenant_id) return;
    const tenantId = tenant.tenant_id;
    const fail = onDeadLetter;

    const evt = inbound.kind === 'audio' ? await transcribeAudioEvent(tenantId, inbound, fail) : inbound;
    if (!evt) return;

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
             INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata)
             SELECT uc.tenant_id, uc.id, $4, 'user', $5, $6::jsonb FROM upserted_contact uc
             ON CONFLICT (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING id
           )
           SELECT uc.id AS contact_id, (SELECT id FROM inserted_msg) IS NOT NULL AS is_new_message,
                  (uc.bot_paused AND (uc.paused_until IS NULL OR uc.paused_until > NOW())) AS should_pause_bot
           FROM upserted_contact uc`,
          [tenantId, evt.waId, evt.profileName, evt.wamid, evt.textBody, JSON.stringify(evt.metadata ?? {})]
        );
        const row = r.rows[0];
        if (!row || !row.is_new_message || row.should_pause_bot || evt.audioFailed) return { ...row, claude_messages: [] };

        return { ...row, claude_messages: await loadClaudeHistory(client, tenantId, row.contact_id) };
      });
    } catch (err) {
      await fail(tenantId, evt, 'db_context', err);
      return;
    }

    if (!state?.is_new_message || state.should_pause_bot) return;
    await deliverReply(tenant, evt, state.contact_id, state.claude_messages, fail);
  }

  /** Last 12 messages of a contact, oldest first, shaped for Claude. Runs on a client already in tenant context. */
  async function loadClaudeHistory(client, tenantId, contactId) {
    const hist = await client.query(
      `SELECT role, content, metadata FROM (
         SELECT m.id, m.role, m.content, m.metadata, m.created_at FROM wa_messages m
         WHERE m.tenant_id = $1::uuid AND m.contact_id = $2::uuid
         ORDER BY m.created_at DESC, m.id DESC LIMIT 12
       ) sub ORDER BY created_at ASC, id ASC`,
      [tenantId, contactId]
    );
    return toClaudeMessages(hist.rows);
  }

  /** Claude call. Returns the reply with [HANDOFF] stripped and whether a human handoff was requested. */
  async function generateReply(systemPrompt, messages) {
    const claudeRes = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': anthropicApiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: anthropicModel,
        max_tokens: 600,
        system: systemPrompt || DEFAULT_SYSTEM_PROMPT,
        messages
      }),
      signal: AbortSignal.timeout(fetchTimeoutMs)
    });
    if (!claudeRes.ok) throw new Error(`Claude API returned ${claudeRes.status}`);
    const data = await claudeRes.json();
    const raw = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return {
      needsHandoff: /\[HANDOFF\]/i.test(raw),
      cleanText: raw.replace(HANDOFF_RE, '').replace(/\s{3,}/g, '\n\n').trim() || FALLBACK_REPLY
    };
  }

  /**
   * Answers a stored user message: the "please send text" fallback for an untranscribable voice note, otherwise
   * quota -> Claude -> WhatsApp -> save. Failures go to `fail`; a save_reply failure carries the delivered reply in
   * the event (`evt.reply`) so it can be saved later without sending again. Returns 'replied', 'fallback_sent',
   * 'no_history', 'no_quota' or 'failed'. Also used by the retry worker.
   */
  async function deliverReply(tenant, evt, contactId, claudeMessages, fail = recordDeadLetter) {
    const tenantId = tenant.tenant_id;

    // Untranscribable voice note: ask for text. No Claude call, so no quota is consumed.
    if (evt.audioFailed) {
      let wamid;
      try {
        wamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt.waId, audioFallbackReply);
      } catch (err) {
        await fail(tenantId, evt, 'whatsapp_send', err, contactId);
        return 'failed';
      }
      try {
        await saveAssistantReply(tenantId, contactId, wamid, audioFallbackReply, false, { audio_fallback: true });
      } catch (err) {
        const reply = { wamid, text: audioFallbackReply, handoff: false, metadata: { audio_fallback: true } };
        await fail(tenantId, { ...evt, reply }, 'save_reply', err, contactId);
        return 'failed';
      }
      return 'fallback_sent';
    }

    if (!claudeMessages?.length) return 'no_history';

    const quota = (await runtimePool.query('SELECT allowed FROM consume_tenant_ai_quota($1::uuid, 1)', [tenantId])).rows[0];
    if (!quota?.allowed) return 'no_quota';

    // From here on a failure means the customer got no reply: refund the quota and record a dead letter.
    let cleanText;
    let needsHandoff;
    try {
      ({ cleanText, needsHandoff } = await generateReply(tenant.system_prompt, claudeMessages));
    } catch (err) {
      await refundQuota(tenantId);
      await fail(tenantId, evt, 'claude_call', err, contactId);
      return 'failed';
    }

    let outboundWamid;
    try {
      outboundWamid = await sendWhatsAppText(tenantId, evt.phoneNumberId, evt.waId, cleanText);
    } catch (err) {
      await refundQuota(tenantId);
      await fail(tenantId, evt, 'whatsapp_send', err, contactId);
      return 'failed';
    }

    try {
      await saveAssistantReply(tenantId, contactId, outboundWamid, cleanText, needsHandoff);
    } catch (err) {
      // The reply was delivered, so the quota stays consumed; only the transcript/handoff write is lost. The reply
      // goes into the dead letter so the retry worker can save it without sending it again.
      const reply = { wamid: outboundWamid, text: cleanText, handoff: needsHandoff, metadata: {} };
      await fail(tenantId, { ...evt, reply }, 'save_reply', err, contactId);
      return 'failed';
    }
    return 'replied';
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

  return {
    processEvent,
    processStatus,
    // Building blocks reused by the dead-letter retry worker (ingress/lib/dlq-retry.js).
    transcribeEvent,
    deliverReply,
    loadClaudeHistory,
    saveAssistantReply,
    recordDeadLetter
  };
}
