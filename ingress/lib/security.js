import crypto from 'node:crypto';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

/** Constant-time string comparison that does not leak length: both sides are hashed first. */
export function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

/** Express middleware factory: requires `Authorization: Bearer <ADMIN_API_TOKEN>`. */
export function requireBearer(getToken) {
  return (req, res, next) => {
    const expected = getToken();
    const given = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1] || '';
    if (!expected || !given || !safeEqual(given, expected)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    return next();
  };
}

/** Fixed-window, per-IP, in-memory limiter. Expired buckets are pruned so the map cannot grow without bound. */
export function createRateLimiter({ windowMs, max, name }) {
  const buckets = new Map();
  const prune = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key);
  }, Math.max(windowMs, 10_000));
  prune.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${name}:${req.ip || 'unknown'}`;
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
  let broken = null;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_tenant_id', $1::text, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    // A connection that cannot roll back may still be inside this tenant's transaction: destroy it, never reuse it.
    await client.query('ROLLBACK').catch((rollbackErr) => { broken = rollbackErr; });
    throw err;
  } finally {
    client.release(broken ?? undefined);
  }
}
