import { withTenant } from './security.js';

/**
 * Dead-letter retry worker. Claims due wa_dead_letters rows across tenants (claim_wa_dead_letters, SECURITY DEFINER,
 * FOR UPDATE SKIP LOCKED), then handles each row under that row's tenant context, re-running only the stage that
 * failed with the pipeline's own building blocks, so quota, refund, handoff and dedupe rules stay in one place.
 *
 * Never-loop-forever rules: retry_count is spent at claim time; a failed retry is rescheduled with exponential
 * backoff or marked exhausted once retry_count reaches max_retries; rows older than the max age are closed by the
 * claim; a save_reply retry never sends anything; a message is not answered if the customer has written since,
 * if it already has a reply, or if the bot is paused for the contact.
 */

const RETRYABLE_STAGES = new Set(['db_context', 'media_download', 'transcription', 'claude_call', 'whatsapp_send', 'save_reply']);

/** Seconds until the next attempt: base * 2^(attempt-1), capped, with +/-20% jitter so retries do not bunch up. */
export function computeBackoffSeconds(attempt, { baseSeconds = 30, maxSeconds = 1800 } = {}, random = Math.random) {
  const exp = Math.min(maxSeconds, baseSeconds * 2 ** Math.max(0, attempt - 1));
  return Math.max(1, Math.round(exp * (0.8 + 0.4 * random())));
}

const close = (status, resolution) => ({ close: true, status, resolution });

/**
 * Decides what to do with a claimed row given what is in the database now. Pure, so it is unit-tested directly.
 * Returns { action } to re-run a stage, or { close, status, resolution } to finish the row without doing anything.
 */
export function planRetry(row, ctx, { transcriberEnabled }) {
  const evt = row.payload_snapshot ?? {};
  if (!evt.phoneNumberId || !(evt.waId || evt.userId) || !evt.wamid) return close('exhausted', 'bad_snapshot');
  if (!RETRYABLE_STAGES.has(row.failed_stage)) return close('exhausted', 'unknown_stage');
  if (!ctx.tenant) return close('exhausted', 'tenant_missing');
  const msg = ctx.message;

  // The reply was delivered; only the transcript row is missing. Save it, never send again.
  if (row.failed_stage === 'save_reply') {
    if (!evt.reply?.wamid || typeof evt.reply.text !== 'string') return close('exhausted', 'reply_not_recoverable');
    if (ctx.replySaved) return close('resolved', 'already_saved');
    if (!msg) return close('exhausted', 'message_missing');
    return { action: 'save_reply' };
  }

  if (!msg) return row.failed_stage === 'db_context' ? { action: 'replay' } : close('exhausted', 'message_missing');
  if (msg.superseded) return close('resolved', 'superseded');
  if (msg.answered) return close('resolved', 'already_answered');
  if (msg.paused) return close('resolved', 'bot_paused');

  if (msg.metadata?.transcription_failed === true) {
    if (transcriberEnabled && evt.media?.id) return { action: 'transcribe' };
    return msg.fallback_sent ? close('resolved', 'fallback_sent') : { action: 'fallback' };
  }
  return { action: 'reply' };
}

/** Everything planRetry needs, read in one tenant-scoped transaction. */
async function loadContext(client, row) {
  const evt = row.payload_snapshot ?? {};
  const tenant = (await client.query(
    'SELECT id AS tenant_id, system_prompt, subscription_status FROM tenants WHERE id = $1::uuid', [row.tenant_id]
  )).rows[0] ?? null;

  const message = evt.wamid ? (await client.query(
    `SELECT m.id, m.contact_id, m.metadata,
            (c.bot_paused AND (c.paused_until IS NULL OR c.paused_until > NOW())) AS paused,
            EXISTS (SELECT 1 FROM wa_messages n
                    WHERE n.tenant_id = m.tenant_id AND n.contact_id = m.contact_id AND n.role = 'user'
                      AND (n.created_at, n.id) > (m.created_at, m.id)) AS superseded,
            EXISTS (SELECT 1 FROM wa_messages a
                    WHERE a.tenant_id = m.tenant_id AND a.contact_id = m.contact_id AND a.role = 'assistant'
                      AND (a.created_at, a.id) > (m.created_at, m.id)
                      AND COALESCE((a.metadata->>'audio_fallback')::boolean, FALSE) = FALSE) AS answered,
            EXISTS (SELECT 1 FROM wa_messages a
                    WHERE a.tenant_id = m.tenant_id AND a.contact_id = m.contact_id AND a.role = 'assistant'
                      AND (a.created_at, a.id) > (m.created_at, m.id)
                      AND COALESCE((a.metadata->>'audio_fallback')::boolean, FALSE)) AS fallback_sent
     FROM wa_messages m
     JOIN wa_contacts c ON c.id = m.contact_id AND c.tenant_id = m.tenant_id
     WHERE m.tenant_id = $1::uuid AND m.wa_message_id = $2 AND m.role = 'user'
     LIMIT 1`,
    [row.tenant_id, evt.wamid]
  )).rows[0] ?? null : null;

  let replySaved = false;
  if (evt.reply?.wamid) {
    replySaved = (await client.query(
      'SELECT EXISTS (SELECT 1 FROM wa_messages WHERE tenant_id = $1::uuid AND wa_message_id = $2) AS saved',
      [row.tenant_id, evt.reply.wamid]
    )).rows[0]?.saved === true;
  }
  return { tenant, message, replySaved };
}

export function createRetryWorker({
  pool,
  pipeline,
  transcriberEnabled = false,
  workerId,
  config = {},
  random = Math.random,
  log = console
}) {
  const {
    batchSize = 10,
    concurrency = 4,
    leaseSeconds = 300,
    maxAgeSeconds = 12 * 3600,
    backoffBaseSeconds = 30,
    backoffMaxSeconds = 1800,
    pollIntervalMs = 15_000
  } = config;
  if (!workerId) throw new Error('workerId is required');

  const retry = (stage, err, evt, contactId = null) => ({ retry: true, stage, err, evt, contactId });
  const resolved = (resolution) => ({ close: true, status: 'resolved', resolution });

  /** Turns the failures the pipeline reported during one attempt into the row's outcome. */
  async function outcome(row, failures, okResolution) {
    if (!failures.length) return resolved(okResolution);
    const [first, ...rest] = failures;
    // A replay can fail at two stages (e.g. transcription, then the fallback send). The first one stays on this row;
    // the others get rows of their own. Those are never db_context rows, so they cannot replay and spawn more.
    for (const f of rest) await pipeline.recordDeadLetter(row.tenant_id, f.evt, f.stage, f.err, f.contactId);
    return retry(first.stage, first.err, first.evt, first.contactId);
  }

  async function answer(row, tenant, evt, contactId, failures, capture) {
    const history = await withTenant(pool, row.tenant_id, (client) => pipeline.loadClaudeHistory(client, row.tenant_id, contactId));
    const result = await pipeline.deliverReply(tenant, { ...evt, audioFailed: false }, contactId, history, capture);
    if (result === 'no_quota') return resolved('no_quota');
    if (result === 'bot_paused') return resolved('bot_paused');
    if (result === 'no_history') return resolved('nothing_to_answer');
    return outcome(row, failures, 'replied');
  }

  async function execute(row, plan, ctx) {
    const evt = row.payload_snapshot;
    const { tenant, message } = ctx;
    const failures = [];
    const capture = async (_tenantId, failedEvt, stage, err, contactId = null) => {
      failures.push({ evt: failedEvt, stage, err, contactId });
    };

    switch (plan.action) {
      case 'replay':
        await pipeline.processEvent(evt, { tenant, onDeadLetter: capture });
        return outcome(row, failures, 'replayed');

      case 'save_reply': {
        const r = evt.reply;
        try {
          await pipeline.saveAssistantReply(row.tenant_id, message.contact_id, r.wamid, r.text, r.handoff === true, r.metadata ?? {}, evt.phoneNumberId);
          return resolved('reply_saved');
        } catch (err) {
          return retry('save_reply', err, evt, message.contact_id);
        }
      }

      case 'fallback':
        await pipeline.deliverReply(tenant, { ...evt, audioFailed: true }, message.contact_id, [], capture);
        return outcome(row, failures, 'fallback_sent');

      case 'transcribe': {
        const t = await pipeline.transcribeEvent(row.tenant_id, evt, capture);
        if (t.audioFailed) {
          // Still no transcript. Make sure the customer at least got the "please send text" reply.
          if (!message.fallback_sent) {
            await pipeline.deliverReply(tenant, t, message.contact_id, [], async (_t, _e, stage, err) =>
              log.warn?.('dlq: fallback reply failed', { id: row.id, stage, error: err?.message }));
          }
          return outcome(row, failures, 'transcribed');
        }
        await withTenant(pool, row.tenant_id, (client) => client.query(
          `UPDATE wa_messages
           SET content = $3, metadata = (metadata - 'transcription_failed' - 'failed_stage' - 'reason') || $4::jsonb
           WHERE tenant_id = $1::uuid AND id = $2 AND role = 'user'
             AND COALESCE((metadata->>'transcription_failed')::boolean, FALSE)`,
          [row.tenant_id, message.id, t.textBody, JSON.stringify({ ...(t.metadata ?? {}), retried_transcription: true })]
        ));
        return answer(row, tenant, t, message.contact_id, failures, capture);
      }

      case 'reply':
        return answer(row, tenant, evt, message.contact_id, failures, capture);

      default:
        return { close: true, status: 'exhausted', resolution: 'unknown_action' };
    }
  }

  /** Writes the result. Guarded by locked_by, so a worker whose lease expired cannot overwrite a newer attempt. */
  async function finish(row, result) {
    if (result.close) {
      const r = await withTenant(pool, row.tenant_id, (client) => client.query(
        `UPDATE wa_dead_letters
         SET status = $3, resolution = $4, resolved_at = NOW(), locked_by = NULL, locked_until = NULL
         WHERE id = $1 AND tenant_id = $2::uuid AND status = 'retrying' AND locked_by = $5
         RETURNING status`,
        [row.id, row.tenant_id, result.status, result.resolution, workerId]
      ));
      return { status: r.rows[0]?.status ?? 'lease_lost', resolution: result.resolution };
    }

    const delay = computeBackoffSeconds(row.retry_count, { baseSeconds: backoffBaseSeconds, maxSeconds: backoffMaxSeconds }, random);
    const r = await withTenant(pool, row.tenant_id, (client) => client.query(
      `UPDATE wa_dead_letters
       SET status          = CASE WHEN retry_count >= max_retries THEN 'exhausted' ELSE 'pending' END,
           resolution      = CASE WHEN retry_count >= max_retries THEN 'max_retries' END,
           resolved_at     = CASE WHEN retry_count >= max_retries THEN NOW() END,
           failed_stage    = $3,
           error_message   = $4,
           payload_snapshot = $5::jsonb,
           contact_id      = COALESCE(contact_id, $6::uuid),
           last_error_at   = NOW(),
           next_attempt_at = NOW() + make_interval(secs => $7),
           locked_by       = NULL,
           locked_until    = NULL
       WHERE id = $1 AND tenant_id = $2::uuid AND status = 'retrying' AND locked_by = $8
       RETURNING status`,
      [row.id, row.tenant_id, result.stage, String(result.err?.message ?? result.err).slice(0, 1000),
        JSON.stringify(result.evt ?? row.payload_snapshot), result.contactId, delay, workerId]
    ));
    return { status: r.rows[0]?.status ?? 'lease_lost', stage: result.stage, delay };
  }

  async function processRow(row) {
    let result;
    try {
      const ctx = await withTenant(pool, row.tenant_id, (client) => loadContext(client, row));
      const plan = planRetry(row, ctx, { transcriberEnabled });
      result = plan.close ? plan : await execute(row, plan, ctx);
    } catch (err) {
      // Unexpected error (DB down, bug): count it as a failed attempt at the same stage.
      result = retry(row.failed_stage, err, row.payload_snapshot);
    }
    try {
      const done = await finish(row, result);
      if (done.status === 'lease_lost') log.warn?.('dlq: lease lost, result not written', { id: row.id });
      else log.info?.('dlq: attempt finished', { id: row.id, attempt: row.retry_count, ...done });
      return done;
    } catch (err) {
      // The row stays 'retrying' until its lease expires, then it is claimed again (the attempt is already counted).
      log.error?.('dlq: could not record result', { id: row.id, error: err.message });
      return { status: 'unrecorded' };
    }
  }

  /** Claims one batch and processes it. Rows for the same message run one after another. Returns rows claimed. */
  async function runOnce() {
    const { rows } = await pool.query(
      'SELECT * FROM claim_wa_dead_letters($1, $2, $3, $4)',
      [workerId, batchSize, leaseSeconds, maxAgeSeconds]
    );
    const groups = new Map();
    for (const row of rows) {
      const key = `${row.tenant_id}|${row.wa_message_id ?? row.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const queue = [...groups.values()];
    const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let group = queue.shift(); group; group = queue.shift()) {
        for (const row of group) await processRow(row);
      }
    });
    await Promise.all(runners);
    return rows.length;
  }

  let stopping = false;
  let wake = null;
  let loop = null;

  /** Long-running loop: drains due rows, then sleeps pollIntervalMs. Resolves after stop(). */
  function start() {
    loop ??= (async () => {
      while (!stopping) {
        let claimed = 0;
        try {
          claimed = await runOnce();
        } catch (err) {
          log.error?.('dlq: claim failed', { error: err.message });
        }
        if (stopping) break;
        if (claimed < batchSize) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, pollIntervalMs);
            wake = () => { clearTimeout(timer); resolve(); };
          });
          wake = null;
        }
      }
    })();
    return loop;
  }

  /** Stops claiming; in-flight rows finish first. */
  async function stop() {
    stopping = true;
    wake?.();
    await loop;
  }

  return { runOnce, processRow, start, stop };
}
