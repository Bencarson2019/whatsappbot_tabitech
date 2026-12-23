// Dead-letter retry worker: a separate process from the webhook server. Run it under systemd as a long-running
// service (default) or from a timer with --once (drain what is due, then exit). See docs/retry-worker.md.
import os from 'node:os';
import pg from 'pg';
import { createTranscriberFromEnv } from './lib/transcriber.js';
import { DEFAULT_MEDIA_HOSTS } from './lib/media.js';
import { createPipeline } from './pipeline.js';
import { createRetryWorker } from './lib/dlq-retry.js';
import { createTokenResolver, parseKeyRing } from './lib/wa-tokens.js';

const env = process.env;
const {
  DLQ_DATABASE_URL,
  WHATSAPP_TOKEN,
  WA_TOKEN_KEYS,
  GRAPH_API_VERSION = 'v26.0',
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL = 'claude-sonnet-5-5',
  ANTHROPIC_EFFORT = 'low', // empty = not sent, for older models that reject it
  MAX_AUDIO_BYTES = String(2 * 1024 * 1024),
  MEDIA_TIMEOUT_MS = '15000',
  MEDIA_HOST_ALLOWLIST,
  AUDIO_FALLBACK_REPLY,
  DLQ_WORKER_ID = `${os.hostname()}:${process.pid}`,
  DLQ_BATCH_SIZE = '10',
  DLQ_CONCURRENCY = '4',
  DLQ_LEASE_SECONDS = '300',
  DLQ_MAX_AGE_HOURS = '12',
  DLQ_BACKOFF_BASE_SECONDS = '30',
  DLQ_BACKOFF_MAX_SECONDS = '1800',
  DLQ_POLL_INTERVAL_MS = '15000'
} = env;

// Same token rules as the app: WHATSAPP_TOKEN may be left out only when every tenant has its own (WA_TOKEN_KEYS).
const tokenKeyRing = parseKeyRing(WA_TOKEN_KEYS);
if (!DLQ_DATABASE_URL || (!WHATSAPP_TOKEN && !tokenKeyRing) || !ANTHROPIC_API_KEY) {
  throw new Error('Missing required env vars: DLQ_DATABASE_URL, WHATSAPP_TOKEN (or WA_TOKEN_KEYS), ANTHROPIC_API_KEY');
}

const int = (name, value, min, max) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return n;
};

const config = {
  batchSize: int('DLQ_BATCH_SIZE', DLQ_BATCH_SIZE, 1, 100),
  concurrency: int('DLQ_CONCURRENCY', DLQ_CONCURRENCY, 1, 32),
  leaseSeconds: int('DLQ_LEASE_SECONDS', DLQ_LEASE_SECONDS, 30, 3600),
  maxAgeSeconds: int('DLQ_MAX_AGE_HOURS', DLQ_MAX_AGE_HOURS, 1, 23) * 3600,
  backoffBaseSeconds: int('DLQ_BACKOFF_BASE_SECONDS', DLQ_BACKOFF_BASE_SECONDS, 1, 3600),
  backoffMaxSeconds: int('DLQ_BACKOFF_MAX_SECONDS', DLQ_BACKOFF_MAX_SECONDS, 1, 86_400),
  pollIntervalMs: int('DLQ_POLL_INTERVAL_MS', DLQ_POLL_INTERVAL_MS, 1000, 3_600_000)
};

// One login (wa_dlq_worker). It claims rows through claim_wa_dead_letters() and does everything else under the
// row's tenant RLS context, through PgBouncer in transaction mode like the app.
const pool = new pg.Pool({ connectionString: DLQ_DATABASE_URL, max: config.concurrency + 2, connectionTimeoutMillis: 10_000 });
pool.on('error', (err) => console.error('dlq: idle pg client error', err.message));

const transcriber = createTranscriberFromEnv(env);
// Sends and media downloads go through the pipeline, which uses the tenant's own token (and assertMetaUrl) when
// per-tenant tokens are on. The worker role inherits wa_bot_runtime's read access to tenant_wa_credentials.
const tokenResolver = tokenKeyRing
  ? createTokenResolver({ runtimePool: pool, keyRing: tokenKeyRing, fallbackToken: WHATSAPP_TOKEN || null })
  : null;
const pipeline = createPipeline({
  runtimePool: pool,
  transcriber,
  tokenResolver,
  config: {
    whatsappToken: WHATSAPP_TOKEN,
    graphVersion: GRAPH_API_VERSION,
    anthropicApiKey: ANTHROPIC_API_KEY,
    anthropicModel: ANTHROPIC_MODEL,
    anthropicEffort: ANTHROPIC_EFFORT,
    fetchTimeoutMs: 20_000,
    mediaTimeoutMs: Number(MEDIA_TIMEOUT_MS),
    maxAudioBytes: Number(MAX_AUDIO_BYTES),
    mediaHosts: MEDIA_HOST_ALLOWLIST ? MEDIA_HOST_ALLOWLIST.split(',').map((h) => h.trim()).filter(Boolean) : DEFAULT_MEDIA_HOSTS,
    ...(AUDIO_FALLBACK_REPLY ? { audioFallbackReply: AUDIO_FALLBACK_REPLY } : {})
  }
});

const worker = createRetryWorker({
  pool,
  pipeline,
  transcriberEnabled: Boolean(transcriber),
  workerId: DLQ_WORKER_ID,
  config
});

const once = process.argv.includes('--once');
console.log(`dlq retry worker ${DLQ_WORKER_ID} starting (${once ? 'drain once' : 'continuous'}), ` +
  `transcription ${transcriber ? transcriber.name : 'off'}, per-tenant tokens ${tokenKeyRing ? 'on' : 'off'}`);

async function shutdown(code) {
  await pool.end().catch(() => {});
  process.exit(code);
}

if (once) {
  // Drain what is due now, bounded so a timer run always ends.
  let total = 0;
  try {
    for (let i = 0; i < 100; i += 1) {
      const claimed = await worker.runOnce();
      total += claimed;
      if (claimed < config.batchSize) break;
    }
    console.log(`dlq: processed ${total} row(s)`);
    await shutdown(0);
  } catch (err) {
    console.error('dlq: run failed', err.message);
    await shutdown(1);
  }
} else {
  let stopping = false;
  const onSignal = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`dlq: ${signal} received, finishing in-flight rows`);
    worker.stop().then(() => shutdown(0), () => shutdown(1));
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
  worker.start();
}
