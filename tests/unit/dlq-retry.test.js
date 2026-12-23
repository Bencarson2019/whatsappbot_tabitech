import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBackoffSeconds, createRetryWorker, planRetry } from '../../ingress/lib/dlq-retry.js';
import { createPipeline } from '../../ingress/pipeline.js';
import { fakeFetch, fakePool, json } from './helpers.js';

const EVT = { phoneNumberId: 'pn1', waId: '237600000000', profileName: 'Ama', wamid: 'wamid.U1', kind: 'text', textBody: 'Prix du pagne ?' };
const row = (over = {}) => ({
  id: 7, tenant_id: 't1', contact_id: 'c1', wa_message_id: EVT.wamid, failed_stage: 'claude_call',
  retry_count: 1, max_retries: 5, payload_snapshot: EVT, created_at: new Date(), ...over
});
const msg = (over = {}) => ({ id: 41, contact_id: 'c1', metadata: {}, paused: false, superseded: false, answered: false, fallback_sent: false, ...over });
const ctx = (over = {}) => ({ tenant: { tenant_id: 't1', system_prompt: 'Boutique' }, message: msg(), replySaved: false, ...over });
const opts = { transcriberEnabled: true };

test('computeBackoffSeconds doubles per attempt, is capped and jittered', () => {
  const mid = () => 0.5;
  assert.equal(computeBackoffSeconds(1, { baseSeconds: 30, maxSeconds: 1800 }, mid), 30);
  assert.equal(computeBackoffSeconds(2, { baseSeconds: 30, maxSeconds: 1800 }, mid), 60);
  assert.equal(computeBackoffSeconds(4, { baseSeconds: 30, maxSeconds: 1800 }, mid), 240);
  assert.equal(computeBackoffSeconds(20, { baseSeconds: 30, maxSeconds: 1800 }, mid), 1800);
  assert.equal(computeBackoffSeconds(1, { baseSeconds: 30 }, () => 0), 24);
  assert.equal(computeBackoffSeconds(1, { baseSeconds: 30 }, () => 1), 36);
});

test('planRetry: guards close the row without doing anything', () => {
  assert.deepEqual(planRetry(row({ payload_snapshot: {} }), ctx(), opts), { close: true, status: 'exhausted', resolution: 'bad_snapshot' });
  assert.equal(planRetry(row(), ctx({ tenant: null }), opts).resolution, 'tenant_missing');
  assert.equal(planRetry(row(), ctx({ message: msg({ superseded: true }) }), opts).resolution, 'superseded');
  assert.equal(planRetry(row(), ctx({ message: msg({ answered: true }) }), opts).resolution, 'already_answered');
  assert.equal(planRetry(row(), ctx({ message: msg({ paused: true }) }), opts).resolution, 'bot_paused');
  assert.equal(planRetry(row({ failed_stage: 'whatsapp_send' }), ctx({ message: null }), opts).resolution, 'message_missing');
  assert.equal(planRetry(row({ failed_stage: 'weird' }), ctx(), opts).resolution, 'unknown_stage');
});

test('planRetry: picks the stage to re-run', () => {
  assert.deepEqual(planRetry(row(), ctx(), opts), { action: 'reply' });
  assert.deepEqual(planRetry(row({ failed_stage: 'whatsapp_send' }), ctx(), opts), { action: 'reply' });
  assert.deepEqual(planRetry(row({ failed_stage: 'db_context' }), ctx({ message: null }), opts), { action: 'replay' });
  // db_context row whose message did get stored later (e.g. by a webhook redelivery): just answer it
  assert.deepEqual(planRetry(row({ failed_stage: 'db_context' }), ctx(), opts), { action: 'reply' });

  const audio = { ...EVT, kind: 'audio', textBody: '', media: { id: 'media1', mimeType: 'audio/ogg', voice: true } };
  const failedAudio = ctx({ message: msg({ metadata: { transcription_failed: true }, fallback_sent: true }) });
  assert.deepEqual(planRetry(row({ failed_stage: 'transcription', payload_snapshot: audio }), failedAudio, opts), { action: 'transcribe' });
  assert.equal(planRetry(row({ failed_stage: 'transcription', payload_snapshot: audio }), failedAudio, { transcriberEnabled: false }).resolution, 'fallback_sent');
  const noFallback = ctx({ message: msg({ metadata: { transcription_failed: true } }) });
  assert.deepEqual(planRetry(row({ failed_stage: 'whatsapp_send', payload_snapshot: { ...audio, audioFailed: true } }), noFallback, { transcriberEnabled: false }), { action: 'fallback' });
});

test('planRetry: save_reply never re-sends', () => {
  assert.equal(planRetry(row({ failed_stage: 'save_reply' }), ctx(), opts).resolution, 'reply_not_recoverable');
  const withReply = { ...EVT, reply: { wamid: 'wamid.OUT', text: 'Hello', handoff: false } };
  assert.deepEqual(planRetry(row({ failed_stage: 'save_reply', payload_snapshot: withReply }), ctx(), opts), { action: 'save_reply' });
  assert.equal(planRetry(row({ failed_stage: 'save_reply', payload_snapshot: withReply }), ctx({ replySaved: true }), opts).resolution, 'already_saved');
  // even if the customer has written since or the bot is paused, the already-delivered reply is still saved
  assert.deepEqual(planRetry(row({ failed_stage: 'save_reply', payload_snapshot: withReply }), ctx({ message: msg({ superseded: true, paused: true }) }), opts), { action: 'save_reply' });
});

/** Worker wired to the real pipeline over a fake DB and fake HTTP. */
function setup({ claim = [row()], message = msg(), claudeStatus = 200, quota = true, replySaved = false, transcriber = null, tokenResolver = null } = {}) {
  const pool = fakePool((sql) => {
    if (sql.includes('claim_wa_dead_letters')) return claim;
    if (sql.includes('FROM tenants WHERE id')) return [{ tenant_id: 't1', system_prompt: 'Boutique' }];
    if (sql.includes('AS superseded')) return message ? [message] : [];
    if (sql.includes('AS saved')) return [{ saved: replySaved }];
    if (sql.includes('SELECT role, content, metadata')) return [{ role: 'user', content: EVT.textBody, metadata: {} }];
    if (sql.includes('consume_tenant_ai_quota')) return [{ allowed: quota }];
    if (sql.includes('WITH upserted_contact')) return [{ contact_id: 'c1', is_new_message: true, should_pause_bot: false }];
    if (sql.includes('UPDATE wa_dead_letters')) {
      if (sql.includes('CASE WHEN retry_count')) return [{ status: 'pending' }];
      return [{ status: pool.log.at(-1).params[2] }];
    }
    return [];
  });
  const fetchImpl = fakeFetch([
    ['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: 'Le pagne coûte 5000 FCFA.' }] }, claudeStatus)],
    [/graph\.facebook\.com\/v26\.0\/pn1\/messages/, () => json({ messages: [{ id: 'wamid.OUT' }] })]
  ]);
  const pipeline = createPipeline({ runtimePool: pool, transcriber, fetchImpl, tokenResolver, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const logs = [];
  const log = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const worker = createRetryWorker({ pool, pipeline, transcriberEnabled: Boolean(transcriber), workerId: 'w1', random: () => 0.5, log });
  const q = (frag) => pool.log.filter((e) => e.sql.includes(frag));
  return { pool, fetchImpl, worker, q, logs };
}

const finishUpdate = (q) => q('UPDATE wa_dead_letters').at(-1);

test('worker: claude_call row is answered, quota consumed, row resolved, every DB write in tenant context', async () => {
  const { worker, fetchImpl, q, pool } = setup();
  assert.equal(await worker.runOnce(), 1);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('anthropic')).length, 1);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('/messages') && c.url.includes('graph')).length, 1);
  assert.equal(q('consume_tenant_ai_quota').length, 1);
  assert.equal(q('refund_tenant_ai_quota').length, 0);
  assert.equal(q("VALUES ($1::uuid, $2::uuid, $3, 'assistant'").length, 1);
  const done = finishUpdate(q);
  assert.deepEqual(done.params.slice(0, 5), [7, 't1', 'resolved', 'replied', 'w1']);
  // claim params: worker id, batch, lease, max age
  assert.deepEqual(q('claim_wa_dead_letters')[0].params, ['w1', 10, 300, 43200]);
  // each tenant-scoped statement is preceded by set_config(app.current_tenant_id, 't1', true)
  const sets = pool.log.filter((e) => e.sql.includes('set_config')).map((e) => e.params[0]);
  assert.ok(sets.length >= 3 && sets.every((t) => t === 't1'));
});

test('worker: Claude failure refunds quota and reschedules with backoff at the same stage', async () => {
  const { worker, q } = setup({ claudeStatus: 529 });
  await worker.runOnce();
  assert.equal(q('refund_tenant_ai_quota').length, 1);
  assert.equal(q('INSERT INTO wa_dead_letters').length, 0, 'no new dead-letter row per attempt');
  const done = finishUpdate(q);
  assert.equal(done.params[2], 'claude_call');
  assert.match(done.params[3], /529/);
  assert.equal(done.params[6], 30);       // attempt 1 -> 30s
  assert.equal(done.params[7], 'w1');
  assert.match(done.sql, /CASE WHEN retry_count >= max_retries THEN 'exhausted'/);
});

test('worker: guard hits send nothing and close the row', async () => {
  for (const [message, resolution] of [[msg({ superseded: true }), 'superseded'], [msg({ answered: true }), 'already_answered'], [msg({ paused: true }), 'bot_paused']]) {
    const { worker, fetchImpl, q } = setup({ message });
    await worker.runOnce();
    assert.equal(fetchImpl.calls.length, 0, resolution);
    assert.equal(q('consume_tenant_ai_quota').length, 0);
    assert.equal(finishUpdate(q).params[3], resolution);
  }
});

test('worker: no quota closes the row as no_quota without calling Claude', async () => {
  const { worker, fetchImpl, q } = setup({ quota: false });
  await worker.runOnce();
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(finishUpdate(q).params[3], 'no_quota');
});

test('worker: save_reply saves the delivered reply without sending again', async () => {
  const snap = { ...EVT, reply: { wamid: 'wamid.OUT', text: 'Le pagne coûte 5000 FCFA.', handoff: true, metadata: {} } };
  const { worker, fetchImpl, q } = setup({ claim: [row({ failed_stage: 'save_reply', payload_snapshot: snap })] });
  await worker.runOnce();
  assert.equal(fetchImpl.calls.length, 0);
  const ins = q("VALUES ($1::uuid, $2::uuid, $3, 'assistant'")[0];
  assert.deepEqual(ins.params.slice(1, 5), ['c1', 'wamid.OUT', 'Le pagne coûte 5000 FCFA.', true]);
  assert.equal(finishUpdate(q).params[3], 'reply_saved');
});

test('worker: db_context row is replayed through the pipeline without writing new dead letters', async () => {
  const { worker, fetchImpl, q } = setup({ claim: [row({ failed_stage: 'db_context', contact_id: null })], message: null });
  await worker.runOnce();
  assert.equal(q('resolve_wa_tenant').length, 0, 'tenant comes from the row, not a phone lookup');
  assert.equal(q('WITH upserted_contact').length, 1);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('anthropic')).length, 1);
  assert.equal(q('INSERT INTO wa_dead_letters').length, 0);
  assert.equal(finishUpdate(q).params[3], 'replayed');
});

test('worker: failed transcription retry keeps the row failing at that stage, without using quota', async () => {
  const audio = { ...EVT, kind: 'audio', textBody: '', media: { id: 'media1', mimeType: 'audio/ogg', voice: true } };
  const failedMsg = msg({ metadata: { transcription_failed: true }, fallback_sent: true });
  const claim = [row({ failed_stage: 'transcription', payload_snapshot: audio })];

  // media download fails (no route for the media URL -> fetch throws)
  let s = setup({ claim, message: failedMsg, transcriber: { name: 'mock', transcribe: async () => ({ text: 'x' }) } });
  await s.worker.runOnce();
  assert.equal(finishUpdate(s.q).params[2], 'media_download');
  assert.equal(s.q('consume_tenant_ai_quota').length, 0);
});

test('worker: rows for the same message are processed one after another, never in parallel', async () => {
  const order = [];
  const { worker, pool } = setup({ claim: [row({ id: 1 }), row({ id: 2 }), row({ id: 3, wa_message_id: 'other', payload_snapshot: { ...EVT, wamid: 'other' } })] });
  const orig = pool.connect;
  pool.connect = async () => { const c = await orig(); return c; };
  await worker.runOnce();
  for (const e of pool.log) if (e.sql.includes('UPDATE wa_dead_letters')) order.push(e.params[0]);
  assert.deepEqual(order.filter((id) => id !== 3), [1, 2]);
});

test('worker: a lost lease is reported, not overwritten', async () => {
  const { worker, logs, pool } = setup();
  const handler = pool.query;
  pool.query = async (sql, params) => (sql.includes('UPDATE wa_dead_letters') ? { rows: [] } : handler(sql, params));
  pool.connect = async () => ({ query: pool.query, release() {} });
  await worker.runOnce();
  assert.ok(logs.some((l) => String(l[0]).includes('lease lost')));
});

test('worker: retried sends use the tenant\'s own WhatsApp token when per-tenant tokens are on', async () => {
  const asked = [];
  const tokenResolver = { getToken: async (tenantId) => { asked.push(tenantId); return 'tenant-t1-token'; } };
  const { worker, fetchImpl } = setup({ tokenResolver });
  await worker.runOnce();
  const send = fetchImpl.calls.find((c) => c.url.includes('graph.facebook.com'));
  assert.equal(send.init.headers.Authorization, 'Bearer tenant-t1-token');
  assert.deepEqual(asked, ['t1']);
});
