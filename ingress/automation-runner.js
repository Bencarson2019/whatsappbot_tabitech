import crypto from 'node:crypto';
import { withTenant } from './lib/security.js';
import { allowedEventUrl } from './automation.js';
import { findNumber, readNumbers } from './lib/numbers.js';
import { describeTemplate, renderTemplate, templateMessage, valuesFor } from './lib/templates.js';

const MAX_ATTEMPTS = 5;
const TRY_LATER = new Set([2, 4, 80007, 130429, 131016, 131056, 131057]);

/**
 * Runs in the app process: sends due follow-ups, gives unread shared chats back to everyone, and delivers events to
 * clients' own workflows. The database hands out ids across clients (db/18); everything else happens under one
 * client's tenant context. A follow-up whose result is unclear is never sent again.
 */
export function createAutomationRunner({
  pool, sendWhatsAppMessage, mediaFor, plans, fromHour = 8, toHour = 20, eventHosts, releaseMinutes = 10, fetchImpl = fetch, intervalMs = 10_000
}) {
  let running = null;
  let stopped = false;
  let timer = null;

  async function sendFollowup({ id, tenant_id: tenantId }) {
    const finish = (client, set, params = []) => client.query(
      `UPDATE wa_followup_runs SET locked_until = NULL, ${set} WHERE tenant_id = $1::uuid AND id = $2 AND status = 'sending'`, [tenantId, id, ...params]
    );
    /** Moves on to the next message, or ends. */
    const advance = (client, run, sent) => {
      const next = run.steps[run.step + 1];
      return next
        ? finish(client, "status = 'waiting', attempts = 0, step = step + 1, sent = sent + $3, next_at = NOW() + make_interval(mins => $4)", [sent, next.after_minutes])
        : finish(client, "status = 'done', sent = sent + $3", [sent]);
    };

    const job = await withTenant(pool, tenantId, async (client) => {
      const run = (await client.query(
        `SELECT r.step, r.attempts, r.followup_id, r.contact_id, f.steps, c.wa_id, c.wa_user_id, c.profile_name, c.custom_fields, c.marketing_status,
                c.last_phone_number_id,
                (c.bot_paused AND (c.paused_until IS NULL OR c.paused_until > NOW())) AS paused,
                COALESCE(c.last_user_msg_at > NOW() - INTERVAL '23 hours 55 minutes', FALSE) AS window_open,
                (SELECT t.image_id FROM wa_templates t WHERE t.tenant_id = r.tenant_id AND t.name = f.steps->r.step->'template'->>'name'
                   AND t.language = f.steps->r.step->'template'->>'language') AS image_id,
                EXISTS (SELECT 1 FROM tenant_wa_credentials w WHERE w.tenant_id = r.tenant_id AND w.waba_id IS NOT NULL) AS own_account
         FROM wa_followup_runs r JOIN wa_followups f ON f.id = r.followup_id AND f.tenant_id = r.tenant_id
         JOIN wa_contacts c ON c.id = r.contact_id AND c.tenant_id = r.tenant_id
         WHERE r.tenant_id = $1::uuid AND r.id = $2 AND r.status = 'sending'`, [tenantId, id]
      )).rows[0];
      if (!run) return null;
      const step = run.steps[run.step];
      // The number the customer last wrote to. If it was switched off, a template can still go from the main one; text
      // cannot, because WhatsApp's 24 hours only count on the number the customer wrote to.
      const numbers = await readNumbers(client);
      const from = (findNumber(numbers, run.last_phone_number_id) ?? (step?.template ? numbers[0] : null))?.phone_number_id;
      if (run.marketing_status === 'opted_out') await finish(client, "status = 'stopped', stop_reason = 'opted_out'");
      // A colleague has the chat: an automatic message would interrupt them.
      else if (run.paused) await finish(client, "status = 'waiting', attempts = 0, next_at = NOW() + INTERVAL '1 hour'");
      // Text after 24 hours, or an offer to someone who never agreed: WhatsApp's rules say no, so this message is left out.
      else if (!step || !from || (step.template ? run.marketing_status !== 'opted_in' || !run.own_account : !run.window_open)) await advance(client, run, 0);
      else return { ...run, message: step, from };
      return null;
    });
    if (!job) return;

    const { template, text } = job.message;
    const values = template ? valuesFor(template.variables, job) : null;
    const image = template ? describeTemplate(template.components).image : false;
    const { from } = job;
    let wamid = null;
    let error = null;
    try {
      const mediaId = image ? await mediaFor(tenantId, job.image_id, from) : null;
      wamid = await sendWhatsAppMessage(tenantId, from, { waId: job.wa_id, userId: job.wa_user_id },
        template ? templateMessage({ ...template, values, mediaId }) : { type: 'text', text: { preview_url: false, body: text } });
    } catch (err) {
      error = err;
    }
    await withTenant(pool, tenantId, async (client) => {
      if (error && (TRY_LATER.has(error.code) || error.status === 429 || error.notSent) && job.attempts < MAX_ATTEMPTS) {
        await finish(client, "status = 'waiting', next_at = NOW() + make_interval(mins => $3)", [5 * job.attempts]);
        return;
      }
      if (error && (error.notSent || error.name === 'TokenError' || (error.status >= 400 && error.status < 500))) {
        console.error('follow-up refused', { tenantId, runId: id, error: error.message });
        await finish(client, "status = 'stopped', stop_reason = 'failed'");
        return;
      }
      await client.query(
        `INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata, sender_type, message_type, delivery_status, delivery_error, phone_number_id)
         VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, jsonb_build_object('followup_id', $5::text), 'bot', $6, $7, $8, $9)`,
        [tenantId, job.contact_id, wamid, template ? (image ? '[photo] ' : '') + renderTemplate(template.components, values) : text, job.followup_id,
          template ? 'template' : 'text', error ? 'unknown' : 'sent', error ? String(error.message).slice(0, 300) : null, from]
      );
      if (error) await finish(client, "status = 'stopped', stop_reason = 'unknown'");
      else await advance(client, job, 1);
    });
  }

  async function deliverEvent({ id, tenant_id: tenantId }) {
    const row = await withTenant(pool, tenantId, async (client) => (await client.query(
      `SELECT o.event, o.payload, o.attempts, o.created_at, s.events_url, s.events_secret FROM wa_event_outbox o
       LEFT JOIN wa_automation_settings s ON s.tenant_id = o.tenant_id WHERE o.tenant_id = $1::uuid AND o.id = $2::uuid`, [tenantId, id]
    )).rows[0]);
    if (!row) return;
    const url = allowedEventUrl(row.events_url, eventHosts);
    let problem = null;
    if (url) {
      const body = JSON.stringify({ id, event: row.event, at: row.created_at, ...row.payload });
      try {
        const res = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body,
          headers: { 'Content-Type': 'application/json', 'X-WA-Desk-Signature': `sha256=${crypto.createHmac('sha256', row.events_secret).update(body).digest('hex')}` }
        });
        await res.body?.cancel();
        if (!res.ok) problem = `HTTP ${res.status}`;
      } catch (err) {
        problem = err.name === 'TimeoutError' ? 'timeout' : 'no connection';
      }
    }
    await withTenant(pool, tenantId, async (client) => {
      await client.query('UPDATE wa_automation_settings SET events_error = $2 WHERE tenant_id = $1::uuid AND events_error IS DISTINCT FROM $2', [tenantId, problem]);
      if (!problem || row.attempts >= 6) await client.query('DELETE FROM wa_event_outbox WHERE tenant_id = $1::uuid AND id = $2::uuid', [tenantId, id]);
    });
  }

  async function each(rows, limit, fn, label) {
    const queue = [...rows];
    await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) await fn(r).catch((err) => console.error(`${label} failed`, { id: r.id, error: err.message }));
    }));
    return rows.length;
  }

  async function round() {
    const due = (await pool.query('SELECT * FROM claim_followup_runs(40, $1::text[], $2, $3)', [plans, fromHour, toHour])).rows;
    const events = (await pool.query('SELECT * FROM claim_outbox_events(40)')).rows;
    await pool.query('SELECT release_unread_chats($1)', [releaseMinutes]);
    const [a, b] = await Promise.all([each(due, 5, sendFollowup, 'follow-up'), each(events, 5, deliverEvent, 'event')]);
    return a + b;
  }

  /** One round, or the one already running. Returns how much was handled. */
  function runOnce() {
    running ??= round().finally(() => { running = null; });
    return running;
  }

  function start() {
    const tick = async () => {
      let handled = 0;
      try { handled = await runOnce(); } catch (err) { console.error('automation round failed', err.message); }
      if (!stopped) timer = setTimeout(tick, handled ? 500 : intervalMs);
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
