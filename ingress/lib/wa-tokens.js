import crypto from 'node:crypto';
import { withTenant } from './security.js';

/**
 * Per-tenant WhatsApp access tokens.
 *
 * Tokens are encrypted with AES-256-GCM before they reach Postgres. Keys come from WA_TOKEN_KEYS:
 *   WA_TOKEN_KEYS="k2:<base64 32 bytes>,k1:<base64 32 bytes>"
 * The first key encrypts; every listed key can decrypt (keep the old one listed until rows are re-encrypted).
 * The ciphertext is bound to its tenant through the GCM additional data. Plaintext tokens are never logged, never
 * returned by any API, and only ever attached to requests for Meta's hosts (assertMetaUrl).
 */

export class TokenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TokenError';
  }
}

const KEY_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
// `purpose` keeps one kind of secret from being passed off as another.
const aad = (tenantId, purpose = 'tenant_wa_token') => Buffer.from(`${purpose}:v1:${String(tenantId).toLowerCase()}`, 'utf8');

/** Parses WA_TOKEN_KEYS. Returns null when unset; throws on anything malformed so a bad deploy fails at boot. */
export function parseKeyRing(value) {
  if (value == null || String(value).trim() === '') return null;
  const keys = new Map();
  let activeKeyId = null;
  for (const part of String(value).split(',').map((p) => p.trim()).filter(Boolean)) {
    const idx = part.indexOf(':');
    const keyId = idx > 0 ? part.slice(0, idx) : '';
    if (!KEY_ID_RE.test(keyId)) throw new Error('WA_TOKEN_KEYS: each entry must be <key_id>:<base64 key>, key_id [A-Za-z0-9_-]{1,32}');
    const key = Buffer.from(part.slice(idx + 1), 'base64');
    if (key.length !== 32) throw new Error(`WA_TOKEN_KEYS: key "${keyId}" must decode to exactly 32 bytes`);
    if (keys.has(keyId)) throw new Error(`WA_TOKEN_KEYS: duplicate key id "${keyId}"`);
    keys.set(keyId, key);
    activeKeyId ??= keyId;
  }
  if (!activeKeyId) throw new Error('WA_TOKEN_KEYS is set but holds no keys');
  return { activeKeyId, keys };
}

export const tokenFingerprint = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex').slice(0, 12);

export function encryptToken(keyRing, tenantId, token, purpose) {
  if (!keyRing) throw new TokenError('WA_TOKEN_KEYS is not configured');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyRing.keys.get(keyRing.activeKeyId), iv);
  cipher.setAAD(aad(tenantId, purpose));
  const ciphertext = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return { keyId: keyRing.activeKeyId, iv, ciphertext, authTag: cipher.getAuthTag() };
}

export function decryptToken(keyRing, tenantId, { key_id: keyId, iv, ciphertext, auth_tag: authTag }, purpose) {
  if (!keyRing) throw new TokenError('tenant has a stored WhatsApp token but WA_TOKEN_KEYS is not configured');
  const key = keyRing.keys.get(keyId);
  if (!key) throw new TokenError(`tenant WhatsApp token is encrypted with unknown key id "${keyId}"`);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad(tenantId, purpose));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new TokenError('tenant WhatsApp token failed to decrypt');
  }
}

/** Hosts a WhatsApp bearer token may be sent to: the Graph API itself. Media downloads have their own allowlist. */
export const META_API_HOSTS = ['graph.facebook.com'];

/** Throws unless url is https on an allowed Meta host, with no credentials or custom port. Returns the URL. */
export function assertMetaUrl(rawUrl, hosts = META_API_HOSTS) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new TokenError('refusing to send WhatsApp token: invalid URL');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(host)) {
    throw new TokenError('refusing to send WhatsApp token to a non-Meta host');
  }
  return url;
}

/**
 * Resolves the token to use for a tenant: its own (decrypted) token when one is stored, otherwise the global
 * fallback. A stored token that cannot be decrypted is an error, never a silent fallback, because the global
 * token cannot send for a number in someone else's WABA and would only mask the problem.
 * Results (including "no tenant token") are cached in memory for ttlMs; invalidate() after an admin change.
 */
export function createTokenResolver({ runtimePool, keyRing = null, fallbackToken = null, ttlMs = 5 * 60_000, now = Date.now }) {
  const cache = new Map();

  async function load(tenantId) {
    const row = await withTenant(runtimePool, tenantId, async (client) => (await client.query(
      'SELECT key_id, iv, ciphertext, auth_tag FROM tenant_wa_credentials WHERE tenant_id = $1::uuid',
      [tenantId]
    )).rows[0]);
    return row ? { token: decryptToken(keyRing, tenantId, row), source: 'tenant' } : null;
  }

  async function resolve(tenantId) {
    const hit = cache.get(tenantId);
    let entry;
    if (hit && hit.expiresAt > now()) {
      entry = hit.entry;
    } else {
      entry = await load(tenantId);
      cache.set(tenantId, { entry, expiresAt: now() + ttlMs });
    }
    if (entry) return entry;
    if (!fallbackToken) throw new TokenError('tenant has no WhatsApp token and WHATSAPP_TOKEN is not set');
    return { token: fallbackToken, source: 'global' };
  }

  return {
    /** Returns { token, source: 'tenant' | 'global' }. */
    resolve,
    getToken: async (tenantId) => (await resolve(tenantId)).token,
    invalidate: (tenantId) => (tenantId ? cache.delete(tenantId) : cache.clear())
  };
}
