import { withTenant } from './lib/security.js';
import { findNumber, readNumbers } from './lib/numbers.js';
import { describeTemplate, renderTemplate, templateMessage, valuesFor } from './lib/templates.js';

// Refusals that go away by themselves. Meta did not send the message, so it can be tried again.
const TRY_LATER = new Set([2, 4, 80007, 130429, 131016, 131056, 131057]);
const SLOW_DOWN = new Set([4, 80007, 130429, 131057]);
const MAX_ATTEMPTS = 5;

/**
 * Sends running campaigns. claim_campaign_recipients() (db/16) picks who is next within the daily limit and the hours;
 * this checks consent once more, sends the template and records the result under the client's tenant context.
 * A send whose result is unclear is marked 'unknown' and never repeated.
 */
export function createCampaignSender({
  pool, sendWhatsAppMessage, mediaFor, plans, fromHour = 8, toHour = 20, batchSize = 40, concurrency = 8, intervalMs = 5000
}) {
  let running = null;
  let stopped = false;
  let timer = null;

  const setRecipient = (client, r, set, params = []) => client.query(
    `UPDATE wa_campaign_recipients SET locked_until = NULL, ${set}
     WHERE tenant_id = $1::uuid AND campaign_id = $2::uuid AND contact_id = $3::uuid AND status = 'sending'`,
    [r.tenant_id, r.campaign_id, r.contact_id, ...params]
  );
  const pause = (client, r, reason) => client.query(
    "UPDATE wa_campaigns SET status = 'paused', pause_reason = $3 WHERE tenant_id = $1::uuid AND id = $2::uuid AND status = 'running'",
    [r.tenant_id, r.campaign_id, reason]
  );
  const BACK = "status = 'pending', sent_at = NULL";

  async function sendOne(r) {
    const job = await withTenant(pool, r.tenant_id, async (client) => {
      const row = (await client.query(
        `SELECT k.status, k.phone_number_id, k.template_name, k.template_language, k.components, k.variables, k.image_id,
                c.wa_id, c.wa_user_id, c.profile_name, c.custom_fields, c.marketing_status, x.attempts
         FROM wa_campaign_recipients x
         JOIN wa_campaigns k ON k.id = x.campaign_id AND k.tenant_id = x.tenant_id
         JOIN wa_contacts c ON c.id = x.contact_id AND c.tenant_id = x.tenant_id
         WHERE x.tenant_id = $1::uuid AND x.campaign_id = $2::uuid AND x.contact_id = $3::uuid AND x.status = 'sending'`,
        [r.tenant_id, r.campaign_id, r.contact_id]
      )).rows[0];
      if (!row) return null;
      if (row.status !== 'running') { // paused or stopped since the claim
        await setRecipient(client, r, row.status === 'canceled' ? "status = 'skipped', sent_at = NULL" : `${BACK}, attempts = attempts - 1`);
        return null;
      }
      if (row.marketing_status !== 'opted_in') {
        await setRecipient(client, r, "status = 'skipped', sent_at = NULL");
        return null;
      }
      if (!findNumber(await readNumbers(client), row.phone_number_id)) { // switched off since the campaign was made
        await pause(client, r, 'number');
        await setRecipient(client, r, `${BACK}, attempts = attempts - 1`);
        return null;
      }
      return row;
    });
    if (!job) return 'skipped';

    const values = valuesFor(job.variables, job);
    const { image } = describeTemplate(job.components);
    let wamid = null;
    let error = null;
    try {
      const mediaId = image ? await mediaFor(r.tenant_id, job.image_id, job.phone_number_id) : null;
      wamid = await sendWhatsAppMessage(r.tenant_id, job.phone_number_id, { waId: job.wa_id, userId: job.wa_user_id },
        templateMessage({ name: job.template_name, language: job.template_language, components: job.components, values, mediaId }));
    } catch (err) {
      error = err;
    }

    const code = error?.name === 'TokenError' ? 190 : error?.code ?? null;
    const text = error ? String(error.message).slice(0, 300) : null;
    return withTenant(pool, r.tenant_id, async (client) => {
      if (error) {
        const reason = Number.isInteger(code) ? (await client.query('SELECT wa_campaign_pause_reason($1) AS reason', [code])).rows[0]?.reason : null;
        if (reason) {
          // Everyone after this one would fail the same way: stop, and keep this person for when it is fixed.
          await pause(client, r, reason);
          await setRecipient(client, r, `${BACK}, attempts = attempts - 1, error_code = $4, error = $5`, [code, text]);
          return 'paused';
        }
        const refused = error.notSent || (error.status >= 400 && error.status < 500);
        if ((TRY_LATER.has(code) || error.status === 429 || error.notSent) && job.attempts < MAX_ATTEMPTS) {
          if (SLOW_DOWN.has(code) || error.status === 429) {
            await client.query("UPDATE wa_campaigns SET throttled_until = NOW() + INTERVAL '1 minute' WHERE tenant_id = $1::uuid AND id = $2::uuid", [r.tenant_id, r.campaign_id]);
          }
          await setRecipient(client, r, `${BACK}, next_attempt_at = NOW() + make_interval(secs => 60 * power(2, attempts)), error_code = $4, error = $5`, [code, text]);
          return 'later';
        }
        if (refused) {
          await setRecipient(client, r, "status = 'failed', error_code = $4, error = $5", [code, text]);
          return 'failed';
        }
      }
      // Sent, or not certain: staff see it in the conversation, and the bot knows what the customer is answering.
      const status = error ? 'unknown' : 'sent';
      const message = (await client.query(
        `INSERT INTO wa_messages (tenant_id, contact_id, wa_message_id, role, content, metadata, sender_type, message_type, delivery_status, delivery_error, phone_number_id)
         VALUES ($1::uuid, $2::uuid, $3, 'assistant', $4, jsonb_build_object('campaign_id', $5::text), 'campaign', 'template', $6, $7, $8) RETURNING id`,
        [r.tenant_id, r.contact_id, wamid, (image ? '[photo] ' : '') + renderTemplate(job.components, values), r.campaign_id, status, text, job.phone_number_id]
      )).rows[0];
      await setRecipient(client, r, 'status = $4, message_id = $5, error_code = NULL, error = $6', [status, message.id, text]);
      return status;
    });
  }

  async function round() {
    const { rows } = await pool.query('SELECT * FROM claim_campaign_recipients($1, $2::text[], $3, $4)', [batchSize, plans, fromHour, toHour]);
    const queue = [...rows];
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        // A database error here leaves the row 'sending'; the claim turns it into 'unknown' after its lease.
        await sendOne(r).catch((err) => console.error('campaign message not recorded', { campaignId: r.campaign_id, error: err.message }));
      }
    }));
    return rows.length;
  }

  /** One round, or the one already running. Returns how many people were handled. */
  function runOnce() {
    running ??= round().finally(() => { running = null; });
    return running;
  }

  function start() {
    const tick = async () => {
      let handled = 0;
      try { handled = await runOnce(); } catch (err) { console.error('campaign round failed', err.message); }
      if (!stopped) timer = setTimeout(tick, handled ? 200 : intervalMs);
    };
    timer = setTimeout(tick, intervalMs);
  }

  /** Stops claiming and waits for the messages being sent. */
  async function stop() {
    stopped = true;
    clearTimeout(timer);
    await running?.catch(() => {});
  }

  return { runOnce, start, stop };
}
