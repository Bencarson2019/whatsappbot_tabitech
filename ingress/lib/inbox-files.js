import { ALLOWED_AUDIO_TYPES } from './media.js';

const MB = 1024 * 1024;
export const MAX_FILE_BYTES = 16 * MB;
const MAX_IMAGE_BYTES = 5 * MB; // WhatsApp's limit for photos

const OFFICE = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint'
};
const VIDEO = ['video/mp4', 'video/3gpp'];
/** Shown inside the page. Everything else is only ever offered as a download, so a customer's file cannot run here. */
const INLINE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', ...VIDEO, ...ALLOWED_AUDIO_TYPES]);
/** Types WhatsApp customers can send. */
export const INBOUND_TYPES = new Set([...INLINE_TYPES, 'application/pdf', 'text/plain', ...Object.values(OFFICE)]);

/** Name safe to show, store and send: no path, no control or direction-changing characters. */
export function cleanFileName(value) {
  const name = String(value ?? '').split(/[\\/]/).pop().replace(/[\p{Cc}\p{Cf}"]/gu, '').trim();
  if (name.length <= 120) return name;
  const ext = /\.[a-z0-9]{1,5}$/i.exec(name)?.[0] ?? '';
  return name.slice(0, 120 - ext.length) + ext;
}

/**
 * What a staff upload really is, from its first bytes; the browser's word is not trusted.
 * Returns { kind: 'image' | 'video' | 'document', mimeType }, or { error }.
 */
export function inspectUpload(buffer, fileName) {
  const head = buffer.subarray(0, 12);
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  const startsWith = (hex) => head.toString('hex').startsWith(hex);
  let found = null;
  if (startsWith('ffd8ff')) found = { kind: 'image', mimeType: 'image/jpeg' };
  else if (startsWith('89504e470d0a1a0a')) found = { kind: 'image', mimeType: 'image/png' };
  else if (head.toString('latin1', 0, 5) === '%PDF-') found = { kind: 'document', mimeType: 'application/pdf' };
  else if (head.toString('latin1', 4, 8) === 'ftyp' && ext === 'mp4') found = { kind: 'video', mimeType: 'video/mp4' };
  else if (startsWith('504b0304') && ['docx', 'xlsx', 'pptx'].includes(ext)) found = { kind: 'document', mimeType: OFFICE[ext] };
  else if (startsWith('d0cf11e0') && ['doc', 'xls', 'ppt'].includes(ext)) found = { kind: 'document', mimeType: OFFICE[ext] };
  if (!found) return { error: 'file_type' };
  return buffer.length > (found.kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES) ? { error: 'file_too_large' } : found;
}

/** Sends a stored file, with byte ranges because Safari plays audio and video only that way. */
export function serveFile(req, res, { data, mimeType, fileName }) {
  const inline = INLINE_TYPES.has(mimeType);
  res.setHeader('Content-Type', inline || INBOUND_TYPES.has(mimeType) ? mimeType : 'application/octet-stream');
  const name = encodeURIComponent(cleanFileName(fileName) || 'file').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Accept-Ranges', 'bytes');
  const ranges = req.range(data.length);
  if (ranges === -1) return res.status(416).setHeader('Content-Range', `bytes */${data.length}`).end();
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const [{ start, end }] = ranges;
    res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${data.length}`);
    return res.end(data.subarray(start, end + 1));
  }
  res.setHeader('Content-Length', data.length);
  return res.end(data);
}
