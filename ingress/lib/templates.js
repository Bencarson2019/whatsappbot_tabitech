// WhatsApp message templates: what a template needs, what the customer will see, and what Meta must be sent.

const PARAM_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
export const MAX_BODY = 1024;
export const MAX_FOOTER = 60;
const MAX_VALUE = 200;

const paramsIn = (text) => [...new Set([...String(text ?? '').matchAll(PARAM_RE)].map((m) => m[1]))]
  .sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? a - b : 0));
const find = (components, type) => (components ?? []).find((c) => String(c?.type).toUpperCase() === type);

/**
 * Reads a template's components. `supported` is false for what campaigns cannot fill in yet: video and document
 * headers, variables outside the body, and special buttons. `image` means a picture must be sent along.
 */
export function describeTemplate(components) {
  const body = find(components, 'BODY')?.text ?? '';
  const header = find(components, 'HEADER');
  const buttons = find(components, 'BUTTONS')?.buttons ?? [];
  const known = (components ?? []).every((c) => ['HEADER', 'BODY', 'FOOTER', 'BUTTONS'].includes(String(c?.type).toUpperCase()));
  const format = header ? String(header.format ?? 'TEXT').toUpperCase() : null;
  const plainHeader = !header || format === 'IMAGE' || (format === 'TEXT' && !paramsIn(header.text).length);
  const plainButtons = buttons.every((b) => ['QUICK_REPLY', 'PHONE_NUMBER', 'URL'].includes(String(b?.type).toUpperCase()) && !paramsIn(b.url).length);
  return {
    header: header?.text ?? null, image: format === 'IMAGE', body, footer: find(components, 'FOOTER')?.text ?? null, buttons: buttons.map((b) => String(b.text ?? '')),
    params: paramsIn(body), supported: Boolean(body && known && plainHeader && plainButtons)
  };
}

/** Meta refuses values with line breaks, tabs or long runs of spaces. */
const cleanValue = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE);

/**
 * Checks the setting for each variable: { source: 'name' | 'field' | 'text', field?, text }.
 * `text` is the value itself, or what to write when the contact has no name or field. Returns null when incomplete.
 */
export function cleanVariables(params, input) {
  const out = {};
  for (const p of params) {
    const v = Object.hasOwn(input ?? {}, p) ? input[p] : null;
    const text = cleanValue(v?.text);
    if (!text || !['name', 'field', 'text'].includes(v?.source)) return null;
    if (v.source === 'field' && !cleanValue(v.field)) return null;
    out[p] = { source: v.source, text, ...(v.source === 'field' ? { field: cleanValue(v.field) } : {}) };
  }
  return out;
}

export function valuesFor(variables, contact) {
  return Object.fromEntries(Object.entries(variables).map(([p, v]) => {
    const own = v.source === 'name' ? contact.profile_name
      : v.source === 'field' && Object.hasOwn(contact.custom_fields ?? {}, v.field) ? contact.custom_fields[v.field] : null;
    return [p, cleanValue(own) || v.text];
  }));
}

/** The text the customer reads, for the inbox and previews. */
export function renderTemplate(components, values) {
  const { header, body, footer } = describeTemplate(components);
  const filled = body.replace(PARAM_RE, (all, p) => (Object.hasOwn(values, p) ? values[p] : all));
  return [header, filled, footer].filter(Boolean).join('\n\n');
}

/** `mediaId`: Meta's id of the picture, for a template with a picture. */
export function templateMessage({ name, language, components, values, mediaId }) {
  const { params, image } = describeTemplate(components);
  const parameters = params.map((p) => ({ type: 'text', ...(/^\d+$/.test(p) ? {} : { parameter_name: p }), text: values[p] }));
  const filled = [
    ...(image ? [{ type: 'header', parameters: [{ type: 'image', image: { id: mediaId } }] }] : []),
    ...(parameters.length ? [{ type: 'body', parameters }] : [])
  ];
  return { type: 'template', template: { name, language: { code: language }, ...(filled.length ? { components: filled } : {}) } };
}

/** The address behind a link button: a plain https link, or null. */
function cleanLink(value) {
  try {
    const url = new URL(String(value).trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2000 && !paramsIn(decodeURI(url.href)).length ? url.href : null;
  } catch { return null; }
}

const STOP_BUTTON = { fr: 'Stop offres', en: 'Stop offers' };

/**
 * Turns the simple form into Meta's create request, or returns null when Meta would refuse it. Marketing templates
 * always get a stop button; tapping it opts the customer out (consentIntent in lib/consent.js knows the words).
 * imageHandle: what Meta returned for the sample picture. link_text and link_url: an optional button that opens a page.
 */
export function newTemplate({ name, language, category, body, footer, examples, link_text: linkText, link_url: linkUrl, imageHandle }) {
  const slug = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  const text = String(body ?? '').trim().replace(/\r\n/g, '\n');
  const foot = String(footer ?? '').trim();
  const params = paramsIn(text);
  const numbered = params.every((p, i) => p === String(i + 1));
  const samples = params.map((_, i) => cleanValue(examples?.[i]));
  if (!slug || !['fr', 'en'].includes(language) || !['MARKETING', 'UTILITY'].includes(category)) return null;
  if (!text || text.length > MAX_BODY || foot.length > MAX_FOOTER || paramsIn(foot).length || !numbered || samples.some((s) => !s)) return null;
  const label = String(linkText ?? '').trim();
  const link = label || String(linkUrl ?? '').trim() ? cleanLink(linkUrl) : null;
  if ((label || linkUrl) && (!link || !label || label.length > 25 || paramsIn(label).length)) return null;
  // Meta wants quick replies together, after or before the other buttons.
  const buttons = [
    ...(link ? [{ type: 'URL', text: label, url: link }] : []),
    ...(category === 'MARKETING' ? [{ type: 'QUICK_REPLY', text: STOP_BUTTON[language] }] : [])
  ];
  if (/^\{\{[^}]*\}\}|\{\{[^}]*\}\}$/.test(text)) return null; // Meta: no variable at the very start or end
  return {
    name: slug, language, category, parameter_format: 'positional',
    components: [
      ...(imageHandle ? [{ type: 'HEADER', format: 'IMAGE', example: { header_handle: [imageHandle] } }] : []),
      { type: 'BODY', text, ...(params.length ? { example: { body_text: [samples] } } : {}) },
      ...(foot ? [{ type: 'FOOTER', text: foot }] : []),
      ...(buttons.length ? [{ type: 'BUTTONS', buttons }] : [])
    ]
  };
}
