import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { downloadWhatsAppMedia, isAllowedMediaUrl } from '../../ingress/lib/media.js';
import { fakeFetch, json } from './helpers.js';

const AUDIO = Buffer.from('OggS fake opus voice note bytes');
const SHA = crypto.createHash('sha256').update(AUDIO).digest('hex');
const MEDIA_URL = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';

function routes({ meta = {}, file = AUDIO, fileHeaders = { 'content-type': 'audio/ogg' }, fileStatus = 200 } = {}) {
  return fakeFetch([
    ['https://graph.facebook.com/', () => json({ url: MEDIA_URL, mime_type: 'audio/ogg; codecs=opus', sha256: SHA, file_size: AUDIO.length, id: 'm1', ...meta })],
    ['https://lookaside.fbsbx.com/', () => new Response(file, { status: fileStatus, headers: fileHeaders })]
  ]);
}

const opts = (fetchImpl, extra = {}) => ({
  mediaId: 'm1', phoneNumberId: 'pn1', token: 'tok', graphVersion: 'v26.0', maxBytes: 1024, timeoutMs: 5000, fetchImpl, ...extra
});

test('downloads with bearer token and phone_number_id ownership check', async () => {
  const f = routes();
  const { buffer, mimeType } = await downloadWhatsAppMedia(opts(f));
  assert.deepEqual(buffer, AUDIO);
  assert.equal(mimeType, 'audio/ogg');
  assert.match(f.calls[0].url, /\/v26\.0\/m1\?phone_number_id=pn1$/);
  for (const c of f.calls) assert.equal(c.init.headers.Authorization, 'Bearer tok');
});

test('accepts a base64 sha256', async () => {
  const b64 = crypto.createHash('sha256').update(AUDIO).digest('base64');
  await downloadWhatsAppMedia(opts(routes({ meta: { sha256: b64 } })));
});

test('rejects non-audio media types', async () => {
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ meta: { mime_type: 'image/jpeg' } }))), /unsupported media type/);
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ fileHeaders: { 'content-type': 'text/html' } }))), /content-type not allowed/);
});

test('enforces the size cap from metadata, content-length and the stream', async () => {
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ meta: { file_size: 5000 } }))), /too large/);
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ meta: { file_size: undefined } }), { maxBytes: 10 })), /too large/);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(100)); c.close(); } });
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ meta: { file_size: undefined }, file: stream }))), /too large/);
});

test('never sends the token to a host outside the allowlist', async () => {
  const f = routes({ meta: { url: 'https://evil.example.com/a.ogg' } });
  await assert.rejects(downloadWhatsAppMedia(opts(f)), /host is not allowed/);
  assert.equal(f.calls.length, 1);
  assert.equal(isAllowedMediaUrl('http://lookaside.fbsbx.com/x'), false);
  assert.equal(isAllowedMediaUrl('https://fbsbx.com.evil.io/x'), false);
  assert.equal(isAllowedMediaUrl('https://lookaside.fbsbx.com/x'), true);
});

test('rejects a sha256 mismatch and Graph errors', async () => {
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ meta: { sha256: 'ab'.repeat(32) } }))), /sha256 mismatch/);
  await assert.rejects(downloadWhatsAppMedia(opts(routes({ fileStatus: 404 }))), /returned 404/);
});

test('times out a slow download', async () => {
  const slow = fakeFetch([[/./, (_u, init) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))]]);
  const keepAlive = setTimeout(() => {}, 1000); // AbortSignal.timeout timers do not hold the event loop open
  await assert.rejects(downloadWhatsAppMedia(opts(slow, { timeoutMs: 20 })), (err) => err.name === 'TimeoutError');
  clearTimeout(keepAlive);
});
