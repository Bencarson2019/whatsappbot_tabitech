import crypto from 'node:crypto';
import { withTenant } from './security.js';

const MAX_IMAGES = 200;

/** Stores a picture once per client. Returns its id, or null when the client has too many. Runs in tenant context. */
export async function saveImage(client, tenantId, { data, mimeType }) {
  // Pictures nobody uses any more: never sent, or only in campaigns that ended long ago.
  await client.query(
    `DELETE FROM wa_images i WHERE i.tenant_id = $1::uuid AND i.used_at < NOW() - INTERVAL '1 day'
       AND NOT EXISTS (SELECT 1 FROM wa_templates t WHERE t.image_id = i.id AND t.tenant_id = i.tenant_id)
       AND NOT EXISTS (SELECT 1 FROM wa_campaigns k WHERE k.image_id = i.id AND k.tenant_id = i.tenant_id
                         AND (k.finished_at IS NULL OR k.finished_at > NOW() - INTERVAL '90 days'))`, [tenantId]
  );
  const { n } = (await client.query('SELECT count(*)::int AS n FROM wa_images WHERE tenant_id = $1::uuid', [tenantId])).rows[0];
  if (n >= MAX_IMAGES) return null;
  return (await client.query(
    `INSERT INTO wa_images (tenant_id, sha256, mime_type, data) VALUES ($1::uuid, $2, $3, $4)
     ON CONFLICT (tenant_id, sha256) DO UPDATE SET used_at = NOW() RETURNING id`,
    [tenantId, crypto.createHash('sha256').update(data).digest(), mimeType, data]
  )).rows[0].id;
}

/**
 * Meta's id for a stored picture, uploading it when Meta has no copy for this number or will soon delete it.
 * Several messages asking at once share one upload. Errors carry `notSent: true`: no message went out.
 */
export function createMediaFinder({ pool, uploadWhatsAppFile }) {
  const uploads = new Map();

  async function find(tenantId, imageId, phoneNumberId) {
    const image = await withTenant(pool, tenantId, async (client) => (await client.query(
      `SELECT mime_type, data, CASE WHEN media_number = $3 AND media_at > NOW() - INTERVAL '25 days' THEN media_id END AS media_id
       FROM wa_images WHERE tenant_id = $1::uuid AND id = $2::uuid`, [tenantId, imageId, phoneNumberId]
    )).rows[0]);
    if (!image) throw Object.assign(new Error('the picture was deleted'), { notSent: true });
    if (image.media_id) return image.media_id;
    const mediaId = await uploadWhatsAppFile(tenantId, phoneNumberId, {
      buffer: image.data, mimeType: image.mime_type, fileName: image.mime_type === 'image/png' ? 'photo.png' : 'photo.jpg'
    });
    await withTenant(pool, tenantId, (client) => client.query(
      'UPDATE wa_images SET media_id = $3, media_number = $4, media_at = NOW(), used_at = NOW() WHERE tenant_id = $1::uuid AND id = $2::uuid',
      [tenantId, imageId, mediaId, phoneNumberId]
    ));
    return mediaId;
  }

  return function mediaFor(tenantId, imageId, phoneNumberId) {
    if (!imageId) return Promise.reject(Object.assign(new Error('this template needs a picture'), { notSent: true }));
    const key = `${tenantId}:${imageId}:${phoneNumberId}`;
    if (!uploads.has(key)) uploads.set(key, find(tenantId, imageId, phoneNumberId).finally(() => uploads.delete(key)));
    return uploads.get(key);
  };
}
