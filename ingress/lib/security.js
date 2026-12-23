import crypto from 'node:crypto';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

/** Constant-time string comparison that does not leak length: both sides are hashed first. */
export function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

/**
 * One JSON line per security event, so attacks can be searched in the journal and banned by fail2ban
 * (ops/fail2ban/). Never pass secrets, tokens or message text here.
 */
export function logSecurityEvent(event, req, extra = {}) {
  const path = String(req.originalUrl ?? '').split('?')[0].slice(0, 200);
  console.warn(JSON.stringify({ security_event: event, ip: req.ip ?? null, path, ...extra }));
}

/**
 * Counts wrong credentials per IP and blocks the IP for `lockMs` after `maxFailures` within `windowMs`.
 * In memory: a restart clears it, and fail2ban keeps longer bans.
 */
export function createFailureLock({ maxFailures = 10, windowMs = 15 * 60_000, lockMs = 15 * 60_000, maxEntries = 10_000, now = Date.now } = {}) {
  const entries = new Map();
  const current = (ip) => {
    const entry = entries.get(ip);
    if (entry && entry.expiresAt <= now()) {
      entries.delete(ip);
      return undefined;
    }
    return entry;
  };
  return {
    isLocked: (ip) => Boolean(current(ip)?.locked),
    /** Returns true when this failure is the one that locks the IP. */
    fail(ip) {
      let entry = current(ip);
      if (!entry) {
        // Oldest entry out first, so many different IPs cannot grow the map without bound.
        if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
        entry = { count: 0, expiresAt: now() + windowMs, locked: false };
        entries.set(ip, entry);
      }
      entry.count += 1;
      if (entry.locked || entry.count < maxFailures) return false;
      entry.locked = true;
      entry.expiresAt = now() + lockMs;
      return true;
    },
    clear: (ip) => entries.delete(ip)
  };
}

// Shared by every admin route, so guesses spread over several routes are counted together.
const adminLock = createFailureLock();

/**
 * Express middleware factory: requires `Authorization: Bearer <ADMIN_API_TOKEN>`. Wrong tokens are logged, and an IP
 * that keeps guessing is locked out, even if it then finds the right token.
 */
export function requireBearer(getToken, { lock = adminLock } = {}) {
  return (req, res, next) => {
    const ip = req.ip || 'unknown';
    if (lock.isLocked(ip)) return res.status(429).json({ error: 'Too many failed attempts, try again later' });
    const expected = getToken();
    const given = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1] || '';
    if (!expected || !given || !safeEqual(given, expected)) {
      if (expected && given) {
        logSecurityEvent('admin_auth_failed', req);
        if (lock.fail(ip)) logSecurityEvent('admin_auth_locked', req);
      }
      return res.status(401).json({ error: 'Unauthorized' });
    }
    lock.clear(ip);
    return next();
  };
}

/** Fixed-window, in-memory limiter, per IP unless keyFn(req) says otherwise. Expired buckets are pruned so the map cannot grow without bound. */
export function createRateLimiter({ windowMs, max, name, keyFn = (req) => req.ip }) {
  const buckets = new Map();
  const prune = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key);
  }, Math.max(windowMs, 10_000));
  prune.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${name}:${keyFn(req) || 'unknown'}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    buckets.set(key, entry);
    if (entry.count > max) return res.status(429).json({ error: 'Too many requests' });
    return next();
  };
}

/** Runs fn inside BEGIN / set_config(app.current_tenant_id, local) / COMMIT on one pooled connection. */
export async function withTenant(pool, tenantId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_tenant_id', $1::text, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
