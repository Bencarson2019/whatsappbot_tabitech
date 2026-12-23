import express from 'express';
import { UUID_RE, createRateLimiter, requireBearer } from './lib/security.js';
import { assertMetaUrl, decryptToken, encryptToken, tokenFingerprint } from './lib/wa-tokens.js';

// Meta access tokens are printable ASCII with no whitespace (system user tokens start with "EAA").
const TOKEN_RE = /^[\x21-\x7e]{20,2048}$/;
const WABA_RE = /^[0-9]{1,32}$/;

const status = (row) => row
  ? { uses: 'tenant_token', key_id: row.key_id, token_fingerprint: row.token_fingerprint, waba_id: row.waba_id,
      last_verified_at: row.last_verified_at, updated_at: row.updated_at }
  : { uses: 'global_token' };

/**
 * Admin API for a tenant's own WhatsApp access token (tenants with their own Meta Business / WABA).
 *   GET    /api/admin/tenants/:tenantId/whatsapp-token   status only (never the token)
 *   PUT    /api/admin/tenants/:tenantId/whatsapp-token   set or rotate: { access_token, waba_id?, skip_verification? }
 *   DELETE /api/admin/tenants/:tenantId/whatsapp-token   remove; the tenant falls back to WHATSAPP_TOKEN
 *   POST   /api/admin/whatsapp-tokens/reencrypt          re-encrypt every row under the active WA_TOKEN_KEYS key
 * Guarded by ADMIN_API_TOKEN, like onboarding. adminPool is the wa_admin role (BYPASSRLS), never the runtime role.
 * The request body is never logged: JSON parse errors are answered here, before Express's default handler.
 */
export function registerWhatsAppTokenRoutes(app, adminPool, {
  keyRing,
  tokenResolver = null,
  graphVersion = 'v26.0',
  fetchImpl = fetch,
  timeoutMs = 15_000,
  limiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'wa-token-admin' })
}) {
  const guard = [limiter, requireBearer(() => process.env.ADMIN_API_TOKEN)];
  const path = '/api/admin/tenants/:tenantId/whatsapp-token';

  const tenantParam = (req, res, next) =>
    UUID_RE.test(req.params.tenantId) ? next() : res.status(400).json({ error: 'Invalid tenantId' });

  const audit = (event, req, extra = {}) =>
    console.info(JSON.stringify({ audit: event, tenant_id: req.params.tenantId ?? null, ip: req.ip, ...extra }));

  /** Each active number of the tenant must be readable with the new token, or it could not send for them. */
  async function verifyToken(token, phoneNumberIds) {
    for (const id of phoneNumberIds) {
      const url = assertMetaUrl(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(id)}?fields=id`);
      let res;
      try {
        res = await fetchImpl(url, {
          headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs)
        });
      } catch {
        return { ok: false, phone_number_id: id, reason: 'graph_unreachable' };
      }
      await res.body?.cancel().catch(() => {});
      if (!res.ok) return { ok: false, phone_number_id: id, reason: `graph_status_${res.status}` };
    }
    return { ok: true };
  }

  app.get(path, ...guard, tenantParam, async (req, res) => {
    try {
      const row = (await adminPool.query(
        `SELECT key_id, token_fingerprint, waba_id, last_verified_at, updated_at
         FROM tenant_wa_credentials WHERE tenant_id = $1::uuid`, [req.params.tenantId]
      )).rows[0];
      return res.json(status(row));
    } catch (err) {
      console.error('whatsapp token status failed', err.message);
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  app.put(path, ...guard, tenantParam, express.json({ limit: '8kb' }), async (req, res) => {
    if (!keyRing) return res.status(503).json({ error: 'WA_TOKEN_KEYS is not configured' });
    const body = req.body ?? {};
    const token = typeof body.access_token === 'string' ? body.access_token.trim() : '';
    const wabaId = body.waba_id == null || body.waba_id === '' ? null : String(body.waba_id);
    if (!TOKEN_RE.test(token) || (wabaId !== null && !WABA_RE.test(wabaId)) ||
        (body.skip_verification != null && typeof body.skip_verification !== 'boolean')) {
      return res.status(400).json({ error: 'Invalid input' });
    }
    const tenantId = req.params.tenantId;

    try {
      const tenant = (await adminPool.query('SELECT id FROM tenants WHERE id = $1::uuid', [tenantId])).rows[0];
      if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

      let verifiedAt = null;
      if (!body.skip_verification) {
        const numbers = (await adminPool.query(
          'SELECT phone_number_id FROM wa_phone_numbers WHERE tenant_id = $1::uuid AND is_active = TRUE ORDER BY created_at',
          [tenantId]
        )).rows.map((r) => r.phone_number_id);
        if (numbers.length === 0) {
          return res.status(409).json({ error: 'Tenant has no active phone number to verify the token against' });
        }
        const check = await verifyToken(token, numbers);
        if (!check.ok) {
          audit('wa_token_rejected', req, { phone_number_id: check.phone_number_id, reason: check.reason });
          return res.status(422).json({ error: 'Token cannot access the tenant phone number', ...check });
        }
        verifiedAt = new Date().toISOString();
      }

      const enc = encryptToken(keyRing, tenantId, token);
      const row = (await adminPool.query(
        `INSERT INTO tenant_wa_credentials
           (tenant_id, key_id, iv, ciphertext, auth_tag, token_fingerprint, waba_id, last_verified_at)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::timestamptz)
         ON CONFLICT (tenant_id) DO UPDATE SET
           key_id = EXCLUDED.key_id, iv = EXCLUDED.iv, ciphertext = EXCLUDED.ciphertext, auth_tag = EXCLUDED.auth_tag,
           token_fingerprint = EXCLUDED.token_fingerprint, waba_id = EXCLUDED.waba_id,
           last_verified_at = EXCLUDED.last_verified_at, token_expires_at = NULL, updated_at = NOW()
         RETURNING key_id, token_fingerprint, waba_id, last_verified_at, updated_at, (xmax <> 0) AS rotated`,
        [tenantId, enc.keyId, enc.iv, enc.ciphertext, enc.authTag, tokenFingerprint(token), wabaId, verifiedAt]
      )).rows[0];
      tokenResolver?.invalidate(tenantId);
      audit(row.rotated ? 'wa_token_rotated' : 'wa_token_set', req, {
        key_id: row.key_id, token_fingerprint: row.token_fingerprint, verified: verifiedAt !== null
      });
      return res.json(status(row));
    } catch (err) {
      console.error('whatsapp token update failed', err.message);
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  app.delete(path, ...guard, tenantParam, async (req, res) => {
    try {
      const deleted = (await adminPool.query(
        'DELETE FROM tenant_wa_credentials WHERE tenant_id = $1::uuid RETURNING token_fingerprint', [req.params.tenantId]
      )).rows[0];
      tokenResolver?.invalidate(req.params.tenantId);
      if (deleted) audit('wa_token_removed', req, { token_fingerprint: deleted.token_fingerprint });
      return res.json({ removed: Boolean(deleted), ...status(null) });
    } catch (err) {
      console.error('whatsapp token delete failed', err.message);
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  // Key rotation: put the new key first in WA_TOKEN_KEYS (keep the old one), restart, call this, then drop the old key.
  app.post('/api/admin/whatsapp-tokens/reencrypt', ...guard, async (req, res) => {
    if (!keyRing) return res.status(503).json({ error: 'WA_TOKEN_KEYS is not configured' });
    let client;
    let reencrypted = 0;
    const failed = [];
    try {
      client = await adminPool.connect();
      await client.query('BEGIN');
      const rows = (await client.query(
        `SELECT tenant_id, key_id, iv, ciphertext, auth_tag FROM tenant_wa_credentials
         WHERE key_id <> $1 ORDER BY tenant_id FOR UPDATE`, [keyRing.activeKeyId]
      )).rows;
      for (const row of rows) {
        let token;
        try {
          token = decryptToken(keyRing, row.tenant_id, row);
        } catch {
          failed.push(row.tenant_id);
          continue;
        }
        const enc = encryptToken(keyRing, row.tenant_id, token);
        await client.query(
          `UPDATE tenant_wa_credentials SET key_id = $2, iv = $3, ciphertext = $4, auth_tag = $5, updated_at = NOW()
           WHERE tenant_id = $1::uuid`,
          [row.tenant_id, enc.keyId, enc.iv, enc.ciphertext, enc.authTag]
        );
        reencrypted += 1;
      }
      await client.query('COMMIT');
      tokenResolver?.invalidate();
      audit('wa_tokens_reencrypted', req, { key_id: keyRing.activeKeyId, reencrypted, failed: failed.length });
      return res.json({ active_key_id: keyRing.activeKeyId, reencrypted, failed_tenant_ids: failed });
    } catch (err) {
      await client?.query('ROLLBACK').catch(() => {});
      console.error('whatsapp token re-encryption failed', err.message);
      return res.status(500).json({ error: 'Internal error' });
    } finally {
      client?.release();
    }
  });

  // Body-parser errors on these routes: answer without logging (a SyntaxError message can quote the body).
  app.use(['/api/admin/tenants/:tenantId/whatsapp-token', '/api/admin/whatsapp-tokens'], (err, _req, res, next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Body too large' });
    return next(err);
  });
}
