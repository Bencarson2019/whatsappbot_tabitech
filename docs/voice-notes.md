# Voice notes (WhatsApp `audio` messages)

## Flow
1. The webhook route is unchanged: raw body, `X-Hub-Signature-256` HMAC check, 200 ACK, then queueing.
   `parseWebhookPayload` now also queues `type: "audio"` messages (voice notes and forwarded audio files).
2. Tenant is resolved with `resolve_wa_tenant(phone_number_id)`.
3. Cheap dedupe pre-check in tenant context: if `(tenant_id, wa_message_id)` already exists, stop before any
   download, so a redelivered webhook is not billed twice. The `INSERT ... ON CONFLICT DO NOTHING` stays the real dedupe.
4. Download (`ingress/lib/media.js`): `GET /<media-id>?phone_number_id=...` with the bearer token (Graph refuses media
   that belongs to another business number), then `GET` the short-lived URL. Guards: audio MIME allowlist
   (`audio/ogg|opus|aac|amr|mpeg|mp4`) on both the metadata and the served `content-type`, size cap
   (`MAX_AUDIO_BYTES`, default 2 MB, roughly 10+ minutes of Opus voice) checked against `file_size`,
   `content-length` and the stream, `MEDIA_TIMEOUT_MS` (15 s), sha256 check, and a host allowlist
   (`MEDIA_HOST_ALLOWLIST`, default `fbsbx.com,facebook.com,fbcdn.net,whatsapp.net`) so the token never goes elsewhere.
5. Transcription (`ingress/lib/transcriber.js`), in memory only. The audio is never written to disk or the database.
6. The transcript goes through the same pipeline as text: stored as the user message `content` with
   `metadata = {"source":"audio","voice":true,"media_id":...,"mime_type":...,"transcriber":...,"transcript_language":...}`,
   `bot_paused` respected, `consume_tenant_ai_quota()` before Claude, per-tenant `system_prompt`, `[HANDOFF]` stripped.
   Claude sees it prefixed `[voice note transcript]` so it knows the text may contain recognition errors.
7. When the bot is paused, the voice note is still transcribed and stored so the human agent can read it.

### Failures
- Download failure: dead letter `failed_stage = 'media_download'`. Transcription failure or empty transcript:
  `'transcription'`. Both need `db/06_audio_transcription.sql`.
- A placeholder user row (`[voice note: could not be transcribed]`, `metadata.transcription_failed = true`) is stored
  for dedupe and for the agent's view, and the customer gets a polite bilingual text asking them to type the message
  (`AUDIO_FALLBACK_REPLY` overrides it). No Claude call, no quota. Both rows are left out of Claude's history.
- With transcription off (`TRANSCRIBER_PROVIDER=none`, the default without a key) voice notes get the same reply,
  without a dead letter.

## Provider choice: ElevenLabs Scribe (default)
Set `ELEVENLABS_API_KEY`. Model `scribe_v2` by default (`TRANSCRIBER_MODEL=scribe_v3` once tested). No language is
sent, so the provider detects French or English per note; set `TRANSCRIBER_LANGUAGE` (e.g. `fr`) to force one.

Why:
- French and English are both in ElevenLabs' best accuracy tier (5% WER or better), 90+ languages, automatic
  language detection, accepts WhatsApp's `audio/ogg` Opus directly (no transcoding).
- Among the cheapest high-accuracy batch APIs: list price $0.20 per audio hour (December 2026), about $0.0033 per
  minute. A 30-second voice note costs about $0.0017, so 10,000 voice notes a month is about $17, on top of the normal
  Claude cost of the reply.

Caveats and alternatives:
- No public benchmark breaks down French or African-accented English for ElevenLabs. Independent work
  (AfriSpeech-MultiBench, 2025) shows general-purpose models' error rates on African-accented English are 2 to 5 times
  their leaderboard numbers, with Nigerian, Ghanaian and South African accents hardest, and recommends testing on your
  own audio. Before launch, run 30 to 50 real customer voice notes (French, English, mixed) through the shortlisted
  providers and compare.
- `TRANSCRIBER_PROVIDER=openai` works with any OpenAI-compatible `/audio/transcriptions` endpoint
  (`TRANSCRIBER_API_KEY`, `TRANSCRIBER_BASE_URL`, `TRANSCRIBER_MODEL`): OpenAI (`gpt-4o-mini-transcribe` default,
  `gpt-4o-transcribe`), or Groq (`https://api.groq.com/openai/v1`, `whisper-large-v3-turbo`, much cheaper, lower accuracy).
- Intron Sahara (Intron Health) leads AfriSpeech benchmarks for African-accented English (the benchmark is the
  vendor's own). Worth evaluating if most customers speak English; it would need its own small adapter.
- Prices change; check the provider's pricing page before committing.

## Later options
- Voice replies (text-to-speech, sent as an `audio` message) are not implemented: replies stay text-only.
- Per-tenant transcription switch or a monthly audio-minutes quota, if voice notes become a meaningful cost.
