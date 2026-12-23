import crypto from 'node:crypto';

/** MIME types WhatsApp accepts for audio (base type, parameters such as `codecs=opus` stripped). */
export const ALLOWED_AUDIO_TYPES = new Set(['audio/ogg', 'audio/opus', 'audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4']);

/** Hosts the Graph API hands out media URLs on. The bearer token is only ever sent to these. */
export const DEFAULT_MEDIA_HOSTS = ['fbsbx.com', 'facebook.com', 'fbcdn.net', 'whatsapp.net'];

export class MediaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MediaError';
  }
}

export const baseMimeType = (value) => String(value ?? '').split(';')[0].trim().toLowerCase();

export function isAllowedMediaUrl(rawUrl, hosts = DEFAULT_MEDIA_HOSTS) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Reads a response body into one Buffer, aborting as soon as it passes maxBytes. */
async function readCapped(res, maxBytes) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new MediaError(`media too large: ${declared} bytes (cap ${maxBytes})`);
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new MediaError(`media too large: over ${maxBytes} bytes (cap ${maxBytes})`);
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, total);
}

/**
 * Downloads an inbound WhatsApp media asset in two steps: GET /<media-id> (with phone_number_id, so Graph refuses
 * media that belongs to another business number) for a short-lived URL, then GET that URL with the bearer token.
 * Enforces a size cap, a content-type allowlist (audio unless allowedTypes says otherwise), a host allowlist for the token, a timeout and the sha256
 * Meta reports. Returns { buffer, mimeType }. Voice notes stay in memory only; the inbox stores files it shows (db/15).
 */
export async function downloadWhatsAppMedia({
  mediaId,
  phoneNumberId,
  token,
  graphVersion,
  maxBytes,
  timeoutMs,
  allowedHosts = DEFAULT_MEDIA_HOSTS,
  allowedTypes = ALLOWED_AUDIO_TYPES,
  fetchImpl = fetch
}) {
  if (!mediaId) throw new MediaError('missing media id');
  const signal = AbortSignal.timeout(timeoutMs);
  const auth = { Authorization: `Bearer ${token}` };

  const metaUrl = new URL(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(mediaId)}`);
  if (phoneNumberId) metaUrl.searchParams.set('phone_number_id', phoneNumberId);
  const metaRes = await fetchImpl(metaUrl, { headers: auth, redirect: 'error', signal });
  if (!metaRes.ok) throw new MediaError(`media lookup returned ${metaRes.status}`);
  const meta = await metaRes.json();

  const declaredType = baseMimeType(meta?.mime_type);
  if (!allowedTypes.has(declaredType)) throw new MediaError(`unsupported media type: ${declaredType || 'none'}`);
  const declaredSize = Number(meta?.file_size);
  if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
    throw new MediaError(`media too large: ${declaredSize} bytes (cap ${maxBytes})`);
  }
  if (!isAllowedMediaUrl(meta?.url, allowedHosts)) throw new MediaError('media URL host is not allowed');

  // Cross-origin redirects drop the Authorization header (fetch spec); the final URL is still checked.
  const fileRes = await fetchImpl(meta.url, { headers: auth, redirect: 'follow', signal });
  if (!fileRes.ok) throw new MediaError(`media download returned ${fileRes.status}`);
  if (fileRes.url && !isAllowedMediaUrl(fileRes.url, allowedHosts)) {
    await fileRes.body?.cancel().catch(() => {});
    throw new MediaError('media download was redirected to a host that is not allowed');
  }
  const servedType = baseMimeType(fileRes.headers.get('content-type'));
  if (servedType && servedType !== 'application/octet-stream' && !allowedTypes.has(servedType)) {
    await fileRes.body?.cancel().catch(() => {});
    throw new MediaError(`download content-type not allowed: ${servedType}`);
  }

  const buffer = await readCapped(fileRes, maxBytes);
  if (buffer.length === 0) throw new MediaError('media download was empty');
  if (meta?.sha256) {
    // Meta has documented this as hex; accept base64 too rather than reject good media on an encoding change.
    const digest = crypto.createHash('sha256').update(buffer).digest();
    const expected = String(meta.sha256).trim();
    if (expected.toLowerCase() !== digest.toString('hex') && expected !== digest.toString('base64')) {
      throw new MediaError('media sha256 mismatch');
    }
  }
  return { buffer, mimeType: declaredType };
}
