import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranscriberFromEnv } from '../../ingress/lib/transcriber.js';
import { fakeFetch, json } from './helpers.js';

test('defaults: off without a key, ElevenLabs Scribe with ELEVENLABS_API_KEY', () => {
  assert.equal(createTranscriberFromEnv({}), null);
  assert.equal(createTranscriberFromEnv({ ELEVENLABS_API_KEY: 'k' }).name, 'elevenlabs:scribe_v2');
  assert.throws(() => createTranscriberFromEnv({ TRANSCRIBER_PROVIDER: 'openai' }), /TRANSCRIBER_API_KEY/);
  assert.throws(() => createTranscriberFromEnv({ TRANSCRIBER_PROVIDER: 'nope' }), /Unknown/);
});

test('ElevenLabs request: multipart file, model, no audio-event tags, auto language', async () => {
  const f = fakeFetch([['https://api.elevenlabs.io/v1/speech-to-text', () => json({ text: ' Bonjour, je veux commander ', language_code: 'fra' })]]);
  const t = createTranscriberFromEnv({ ELEVENLABS_API_KEY: 'k' }, f);
  const out = await t.transcribe({ audio: Buffer.from('x'), mimeType: 'audio/ogg' });
  assert.equal(out.language, 'fra');
  assert.equal(out.text.trim(), 'Bonjour, je veux commander');
  const { init } = f.calls[0];
  assert.equal(init.headers['xi-api-key'], 'k');
  assert.equal(init.body.get('model_id'), 'scribe_v2');
  assert.equal(init.body.get('tag_audio_events'), 'false');
  assert.equal(init.body.get('language_code'), null);
  assert.equal(init.body.get('file').name, 'voice-note.ogg');
});

test('OpenAI-compatible request and provider errors', async () => {
  const f = fakeFetch([
    ['https://api.groq.com/openai/v1/audio/transcriptions', () => json({ text: 'hello' })],
    ['https://api.openai.com/', () => json({ error: { message: 'secret detail' } }, 500)]
  ]);
  const groq = createTranscriberFromEnv({
    TRANSCRIBER_PROVIDER: 'openai', TRANSCRIBER_API_KEY: 'g', TRANSCRIBER_BASE_URL: 'https://api.groq.com/openai/v1/', TRANSCRIBER_MODEL: 'whisper-large-v3-turbo'
  }, f);
  assert.equal((await groq.transcribe({ audio: Buffer.from('x'), mimeType: 'audio/mpeg' })).text, 'hello');
  assert.equal(f.calls[0].init.body.get('model'), 'whisper-large-v3-turbo');
  const openai = createTranscriberFromEnv({ TRANSCRIBER_PROVIDER: 'openai', TRANSCRIBER_API_KEY: 'o' }, f);
  await assert.rejects(openai.transcribe({ audio: Buffer.from('x'), mimeType: 'audio/ogg' }), (err) => err.message === 'openai returned 500');
});
