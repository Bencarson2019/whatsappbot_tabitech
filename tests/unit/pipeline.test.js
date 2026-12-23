import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AUDIO_PLACEHOLDER, DEFAULT_AUDIO_FALLBACK_REPLY, PLATFORM_RULES, createPipeline, parseWebhookPayload, toClaudeMessages
} from '../../ingress/pipeline.js';
import { fakeFetch, fakePool, json } from './helpers.js';

const AUDIO = Buffer.from('OggS fake opus voice note bytes');
const SHA = crypto.createHash('sha256').update(AUDIO).digest('hex');

const audioPayload = (type = 'audio') => ({
  entry: [{ changes: [{ value: {
    metadata: { phone_number_id: 'pn1' },
    contacts: [{ profile: { name: 'Ama' }, wa_id: '237600000000' }],
    messages: [
      { from: '237600000000', id: 'wamid.A1', type, audio: { id: 'media1', mime_type: 'audio/ogg; codecs=opus', sha256: SHA, voice: true } },
      { from: '237600000000', id: 'wamid.T1', type: 'text', text: { body: 'hi' } },
      { from: '237600000000', id: 'wamid.I1', type: 'image', image: { id: 'img' } }
    ]
  } }] }]
});

function setup({ seen = false, paused = false, transcriber = 'ok', mediaStatus = 200, claudeText = '[HANDOFF] Votre commande est notée.' } = {}) {
  const pool = fakePool((sql, params) => {
    if (sql.includes('resolve_wa_tenant')) return [{ tenant_id: 't1', system_prompt: 'Tenant prompt' }];
    if (sql.includes('SELECT EXISTS')) return [{ seen }];
    if (sql.includes('WITH upserted_contact')) return [{ contact_id: 'c1', is_new_message: true, should_pause_bot: paused }];
    if (sql.includes('SELECT role, content, metadata')) {
      const ins = pool.log.findLast((q) => q.sql.includes('WITH upserted_contact'));
      return [{ role: 'user', content: ins.params[4], metadata: JSON.parse(ins.params[5]) }];
    }
    if (sql.includes('consume_tenant_ai_quota')) return [{ allowed: true }];
    return [];
  });
  const fetchImpl = fakeFetch([
    [/graph\.facebook\.com\/v26\.0\/media1/, () =>
      json({ url: 'https://lookaside.fbsbx.com/x?mid=1', mime_type: 'audio/ogg', sha256: SHA, file_size: AUDIO.length })],
    ['https://lookaside.fbsbx.com/', () => new Response(AUDIO, { status: mediaStatus, headers: { 'content-type': 'audio/ogg' } })],
    [/graph\.facebook\.com\/v26\.0\/pn1\/messages/, () => json({ messages: [{ id: 'wamid.OUT' }] })],
    ['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: claudeText }] })]
  ]);
  const calls = [];
  const transcribers = {
    ok: { name: 'mock', transcribe: async (a) => { calls.push(a); return { text: ' Bonjour, je veux commander deux pagnes. ', language: 'fra' }; } },
    fail: { name: 'mock', transcribe: async () => { throw new Error('provider down'); } },
    empty: { name: 'mock', transcribe: async () => ({ text: '   ' }) },
    none: null
  };
  const pipeline = createPipeline({
    runtimePool: pool, transcriber: transcribers[transcriber], fetchImpl,
    config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' }
  });
  const q = (frag) => pool.log.filter((e) => e.sql.includes(frag));
  const audioEvt = parseWebhookPayload(audioPayload()).messages[0];
  return { pool, fetchImpl, calls, pipeline, q, audioEvt };
}

const sent = (f, host) => f.calls.filter((c) => c.url.includes(host));
const deadStages = (q) => q('INSERT INTO wa_dead_letters').map((e) => e.params[3]);

test('parseWebhookPayload extracts audio and text, keeps other types for staff only', () => {
  const { messages } = parseWebhookPayload(audioPayload());
  assert.deepEqual(messages.map((m) => m.kind), ['audio', 'text', 'other']);
  assert.equal(messages[2].textBody, '[photo]');
  assert.deepEqual(messages[0].media, { id: 'media1', mimeType: 'audio/ogg; codecs=opus', voice: true });
  assert.equal(parseWebhookPayload(audioPayload('audio')).messages[0].wamid, 'wamid.A1');
});

test('voice note: transcribed, stored as text with audio metadata, answered through the normal pipeline', async () => {
  const { pipeline, pool, fetchImpl, calls, q, audioEvt } = setup();
  await pipeline.processEvent(audioEvt);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].mimeType, 'audio/ogg');

  const [ins] = q('WITH upserted_contact');
  assert.equal(ins.params[3], 'wamid.A1');
  assert.equal(ins.params[4], 'Bonjour, je veux commander deux pagnes.');
  const meta = JSON.parse(ins.params[5]);
  assert.equal(meta.source, 'audio');
  assert.equal(meta.voice, true);
  assert.equal(meta.transcript_language, 'fra');

  // Every tenant-table write runs after the transaction-local tenant setting.
  const firstSetConfig = pool.log.findIndex((e) => e.sql.includes('set_config'));
  assert.ok(firstSetConfig >= 0 && firstSetConfig < pool.log.indexOf(ins));

  assert.equal(q('consume_tenant_ai_quota').length, 1);
  const [claude] = sent(fetchImpl, 'api.anthropic.com');
  const body = JSON.parse(claude.init.body);
  assert.equal(body.system, `Tenant prompt\n\n${PLATFORM_RULES}`);
  assert.deepEqual(body.messages, [{ role: 'user', content: '[voice note transcript] Bonjour, je veux commander deux pagnes.' }]);

  const [reply] = sent(fetchImpl, '/pn1/messages');
  assert.equal(JSON.parse(reply.init.body).text.body, 'Votre commande est notée.');
  assert.equal(JSON.parse(reply.init.body).type, 'text');
  const [saved] = q('WITH ins AS');
  assert.equal(saved.params[4], true); // handoff flagged

  // The audio bytes are never written to the database.
  for (const e of pool.log) for (const p of e.params) {
    assert.ok(!Buffer.isBuffer(p) && !String(p).includes('OggS'));
  }
  assert.deepEqual(deadStages(q), []);
});

test('redelivered voice note is not downloaded or transcribed again', async () => {
  const { pipeline, fetchImpl, calls, q, audioEvt } = setup({ seen: true });
  await pipeline.processEvent(audioEvt);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(q('WITH upserted_contact').length, 0);
});

for (const [name, opts, stage] of [
  ['transcriber error', { transcriber: 'fail' }, 'transcription'],
  ['empty transcript', { transcriber: 'empty' }, 'transcription'],
  ['media download error', { mediaStatus: 404 }, 'media_download']
]) {
  test(`${name}: dead letter '${stage}', placeholder stored, polite text reply, no Claude call or quota`, async () => {
    const { pipeline, fetchImpl, q, audioEvt } = setup(opts);
    await pipeline.processEvent(audioEvt);
    assert.deepEqual(deadStages(q), [stage]);
    const [ins] = q('WITH upserted_contact');
    assert.equal(ins.params[4], AUDIO_PLACEHOLDER);
    assert.equal(JSON.parse(ins.params[5]).transcription_failed, true);
    assert.equal(sent(fetchImpl, 'api.anthropic.com').length, 0);
    assert.equal(q('consume_tenant_ai_quota').length, 0);
    const [reply] = sent(fetchImpl, '/pn1/messages');
    assert.equal(JSON.parse(reply.init.body).text.body, DEFAULT_AUDIO_FALLBACK_REPLY);
    assert.equal(JSON.parse(q('WITH ins AS')[0].params[5]).audio_fallback, true);
  });
}

test('transcription turned off: polite reply without a dead letter', async () => {
  const { pipeline, fetchImpl, q, audioEvt } = setup({ transcriber: 'none' });
  await pipeline.processEvent(audioEvt);
  assert.deepEqual(deadStages(q), []);
  assert.equal(sent(fetchImpl, 'lookaside').length, 0);
  assert.equal(sent(fetchImpl, '/pn1/messages').length, 1);
});

test('bot paused: transcript is kept for the human agent, no Claude call and no reply', async () => {
  const { pipeline, fetchImpl, q, audioEvt } = setup({ paused: true });
  await pipeline.processEvent(audioEvt);
  assert.equal(q('WITH upserted_contact')[0].params[4], 'Bonjour, je veux commander deux pagnes.');
  assert.equal(sent(fetchImpl, 'api.anthropic.com').length, 0);
  assert.equal(sent(fetchImpl, '/pn1/messages').length, 0);
  assert.equal(q('consume_tenant_ai_quota').length, 0);
});

test('toClaudeMessages drops failed voice notes and their fallback replies', () => {
  const out = toClaudeMessages([
    { role: 'user', content: 'hello', metadata: {} },
    { role: 'assistant', content: 'hi!', metadata: {} },
    { role: 'user', content: AUDIO_PLACEHOLDER, metadata: { source: 'audio', transcription_failed: true } },
    { role: 'assistant', content: DEFAULT_AUDIO_FALLBACK_REPLY, metadata: { audio_fallback: true } },
    { role: 'user', content: 'price?', metadata: {} }
  ]);
  assert.deepEqual(out, [
    { role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi!' }, { role: 'user', content: 'price?' }
  ]);
});

const inbound = (msg, contact = {}) => parseWebhookPayload({ entry: [{ changes: [{ value: {
  metadata: { phone_number_id: 'pn1' }, contacts: [{ profile: { name: 'Ama' }, ...contact }], messages: [{ id: 'wamid.X', from: '237600000000', ...msg }]
} }] }] }).messages;

test('parseWebhookPayload: labels for media, tapped buttons as text, reactions ignored', () => {
  assert.equal(inbound({ type: 'image', image: { id: 'i', caption: 'mon reçu' } })[0].textBody, '[photo] mon reçu');
  assert.equal(inbound({ type: 'document', document: { id: 'd', filename: 'facture.pdf' } })[0].textBody, '[document] facture.pdf');
  assert.equal(inbound({ type: 'location', location: { latitude: 4.05, longitude: 9.7, name: 'Akwa' } })[0].textBody, '[location] Akwa 4.05, 9.7');
  assert.equal(inbound({ type: 'something_new' })[0].textBody, '[unsupported message]');
  assert.equal(inbound({ type: 'constructor' })[0].textBody, '[unsupported message]');
  const [tap] = inbound({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: '1', title: 'Oui' } } });
  assert.deepEqual([tap.kind, tap.messageType, tap.textBody], ['text', 'button', 'Oui']);
  assert.deepEqual(inbound({ type: 'reaction', reaction: { emoji: '👍' } }), []);
});

test('photo: stored for staff, bot stays silent', async () => {
  const { pipeline, fetchImpl, q } = setup();
  await pipeline.processEvent(inbound({ type: 'image', image: { id: 'i' } })[0]);
  assert.equal(q('WITH upserted_contact')[0].params[6], 'image');
  assert.equal(fetchImpl.calls.length, 0);
});

test('customer without a phone number: answered through the Meta user id', async () => {
  const { pipeline, fetchImpl, q } = setup();
  const [evt] = inbound({ from: undefined, from_user_id: 'CM.123abc', type: 'text', text: { body: 'hi' } });
  await pipeline.processEvent(evt);
  assert.match(q('WITH upserted_contact')[0].sql, /ON CONFLICT \(tenant_id, wa_user_id\)/);
  const body = JSON.parse(sent(fetchImpl, '/pn1/messages')[0].init.body);
  assert.equal(body.recipient, 'CM.123abc');
  assert.equal('to' in body, false);
});

test('staff take over while Claude is writing: the bot reply is dropped and the quota refunded', async () => {
  const pool = fakePool((sql) => {
    if (sql.includes('consume_tenant_ai_quota')) return [{ allowed: true }];
    if (sql.includes('AS paused')) return [{ paused: true }];
    return [];
  });
  const fetchImpl = fakeFetch([['https://api.anthropic.com/', () => json({ content: [{ type: 'text', text: 'Bonjour' }] })]]);
  const pipeline = createPipeline({ runtimePool: pool, fetchImpl, config: { whatsappToken: 'tok', anthropicApiKey: 'ak', anthropicModel: 'm' } });
  const result = await pipeline.deliverReply({ tenant_id: 't1' }, { phoneNumberId: 'pn1', waId: '2376', wamid: 'w' }, 'c1', [{ role: 'user', content: 'hi' }]);
  assert.equal(result, 'bot_paused');
  assert.ok(pool.log.some((e) => e.sql.includes('refund_tenant_ai_quota')));
});
