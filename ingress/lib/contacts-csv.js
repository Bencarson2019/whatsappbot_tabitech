// Reads a contact list exported from Excel, Google Sheets or a phone.

export const MAX_ROWS = 5000;
const MAX_FIELDS = 10;

/** CSV with quotes. The separator is whichever of ; , or tab the first line uses most (French Excel writes ;). */
export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const first = src.slice(0, (src.search(/\r|\n/) + 1 || src.length + 1) - 1);
  const sep = [';', ',', '\t'].reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best), ';');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      cell = '';
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/**
 * Phone number as WhatsApp writes it: digits with the country code. A 9-digit number starting with 6 or 2 is
 * Cameroonian. Anything else needs its country code (+, 00, or at least 11 digits). Null when it cannot be a number.
 */
export function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && /^[62]\d{8}$/.test(digits)) digits = `237${digits}`;
  else if (!international && digits.length < 11) return null;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const PHONE = /^(phone|telephone|tel|numero|number|mobile|whatsapp|contact)\b|phone number|numero de telephone/;
const NAME = /^(name|nom|full name|nom complet|prenom|client|customer)\b/;

/** Returns { contacts: [{ phone, name, fields }], invalid, duplicates } or { error }. Extra columns become fields. */
export function readContacts(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { error: 'empty' };
  let header = rows[0].map(plain);
  let phoneAt = header.findIndex((h) => PHONE.test(h));
  let body = rows.slice(1);
  if (phoneAt < 0) {
    // No heading: accept a list whose first line already holds a number.
    phoneAt = rows[0].findIndex((v) => normalizePhone(v));
    if (phoneAt < 0) return { error: 'no_phone_column' };
    header = rows[0].map((_, i) => (i === phoneAt ? 'phone' : i === (phoneAt ? 0 : 1) ? 'name' : ''));
    body = rows;
  }
  if (body.length > MAX_ROWS) return { error: 'too_many' };
  const nameAt = header.findIndex((h, i) => i !== phoneAt && NAME.test(h));
  const extra = header.map((h, i) => ({ i, key: h.slice(0, 40) })).filter(({ i, key }) => key && i !== phoneAt && i !== nameAt).slice(0, MAX_FIELDS);
  const seen = new Map();
  let invalid = 0;
  let duplicates = 0;
  for (const cells of body) {
    const phone = normalizePhone(cells[phoneAt]);
    if (!phone) { invalid += 1; continue; }
    if (seen.has(phone)) duplicates += 1;
    seen.set(phone, {
      phone, name: (cells[nameAt] ?? '').slice(0, 120) || null,
      fields: Object.fromEntries(extra.map(({ i, key }) => [key, (cells[i] ?? '').slice(0, 200)]).filter(([, v]) => v))
    });
  }
  return { contacts: [...seen.values()], invalid, duplicates };
}
