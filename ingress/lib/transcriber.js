/**
 * Pluggable speech-to-text. A transcriber is { name, transcribe({ audio: Buffer, mimeType }) => { text, language } }
 * and must throw on failure. Audio is sent to the provider and never written to disk or the database.
 *
 * TRANSCRIBER_PROVIDER:
 *   elevenlabs (default when ELEVENLABS_API_KEY is set)  ElevenLabs Scribe, POST /v1/speech-to-text
 *   openai                                               any OpenAI-compatible /audio/transcriptions endpoint
 *   none (default otherwise)                             voice notes get the "please send text" reply
 */

export class TranscriptionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TranscriptionError';
  }
}

const EXTENSIONS = {
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/aac': 'aac', 'audio/amr': 'amr', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a'
};

function audioForm(audio, mimeType) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: mimeType }), `voice-note.${EXTENSIONS[mimeType] ?? 'bin'}`);
  return form;
}

async function readJson(res, provider) {
  if (!res.ok) {
    // The provider's error body can echo request details; keep only the status.
    await res.body?.cancel().catch(() => {});
    throw new TranscriptionError(`${provider} returned ${res.status}`);
  }
  return res.json();
}

export function createElevenLabsTranscriber({ apiKey, model = 'scribe_v2', languageCode, timeoutMs, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY is required for TRANSCRIBER_PROVIDER=elevenlabs');
  return {
    name: `elevenlabs:${model}`,
    async transcribe({ audio, mimeType }) {
      const form = audioForm(audio, mimeType);
      form.append('model_id', model);
      form.append('tag_audio_events', 'false'); // no "(laughter)" markers in what Claude reads
      if (languageCode) form.append('language_code', languageCode); // omitted: provider detects the language
      const res = await fetchImpl('https://api.elevenlabs.io/v1/speech-to-text', {
        method: 'POST',
        headers: { 'xi-api-key': apiKey },
        body: form,
        signal: AbortSignal.timeout(timeoutMs)
      });
      const data = await readJson(res, 'elevenlabs');
      return { text: String(data?.text ?? ''), language: data?.language_code ?? null };
    }
  };
}

export function createOpenAICompatibleTranscriber({
  apiKey, baseUrl = 'https://api.openai.com/v1', model = 'gpt-4o-mini-transcribe', languageCode, timeoutMs, fetchImpl = fetch
}) {
  if (!apiKey) throw new Error('TRANSCRIBER_API_KEY is required for TRANSCRIBER_PROVIDER=openai');
  return {
    name: `openai:${model}`,
    async transcribe({ audio, mimeType }) {
      const form = audioForm(audio, mimeType);
      form.append('model', model);
      form.append('response_format', 'json');
      if (languageCode) form.append('language', languageCode);
      const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs)
      });
      const data = await readJson(res, 'openai');
      return { text: String(data?.text ?? ''), language: data?.language ?? null };
    }
  };
}

/** Builds the configured transcriber from env vars, or null when voice transcription is off. */
export function createTranscriberFromEnv(env = process.env, fetchImpl = fetch) {
  const provider = (env.TRANSCRIBER_PROVIDER || (env.ELEVENLABS_API_KEY ? 'elevenlabs' : 'none')).toLowerCase();
  const timeoutMs = Number(env.TRANSCRIBE_TIMEOUT_MS || 30_000);
  const languageCode = env.TRANSCRIBER_LANGUAGE || undefined;
  switch (provider) {
    case 'none':
      return null;
    case 'elevenlabs':
      return createElevenLabsTranscriber({
        apiKey: env.ELEVENLABS_API_KEY, model: env.TRANSCRIBER_MODEL || undefined, languageCode, timeoutMs, fetchImpl
      });
    case 'openai':
      return createOpenAICompatibleTranscriber({
        apiKey: env.TRANSCRIBER_API_KEY, baseUrl: env.TRANSCRIBER_BASE_URL || undefined,
        model: env.TRANSCRIBER_MODEL || undefined, languageCode, timeoutMs, fetchImpl
      });
    default:
      throw new Error(`Unknown TRANSCRIBER_PROVIDER: ${provider}`);
  }
}
