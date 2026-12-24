// Forms filled in inside WhatsApp. Meta draws them from a "Flow JSON"; the answers come back as one message.
import { UUID_RE } from './security.js';

export const FIELD_TYPES = ['text', 'long', 'number', 'phone', 'email', 'date', 'choice', 'choices'];
export const MAX_FIELDS = 15;
const FLOW_JSON_VERSION = '7.3';
const MAX_ANSWER = 1000;
const SCREEN = 'FORM';
// Meta's limits for the name of a field. A longer question goes above the field instead.
const LABEL_LIMIT = { choice: 30, choices: 30, date: 40 };
const TEXTS = {
  fr: { answer: 'Votre réponse', send: 'Envoyer' },
  en: { answer: 'Your answer', send: 'Send' }
};
const TOKEN_RE = /^form:([0-9a-f-]{36})(?::([0-9a-f-]{36}):(s\d{1,2}))?$/;

const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};

/** Checks a form from the page. Returns the form to store, or { error, field } with the position of the wrong question. */
export function cleanForm(input) {
  const form = {
    name: clean(input?.name, 30), intro: clean(input?.intro, 1024), button: clean(input?.button, 20), thanks: clean(input?.thanks, 1024),
    language: input?.language === 'en' ? 'en' : 'fr', fields: []
  };
  if (!form.name || !form.intro || !form.button || !form.thanks) return { error: 'bad_request' };
  const fields = Array.isArray(input.fields) ? input.fields : [];
  if (!fields.length || fields.length > MAX_FIELDS) return { error: 'form_fields' };
  for (const [i, f] of fields.entries()) {
    const label = clean(f?.label, 200);
    if (!label || !FIELD_TYPES.includes(f.type)) return { error: 'form_field', field: i };
    const field = { id: `f${i + 1}`, type: f.type, label, required: f.required !== false };
    if (f.type === 'choice' || f.type === 'choices') {
      field.options = (Array.isArray(f.options) ? f.options : []).map((o) => clean(o, 30));
      const different = new Set(field.options.map((o) => o?.toLowerCase())).size === field.options.length;
      if (field.options.length < 2 || field.options.length > 20 || field.options.includes(null) || !different) return { error: 'form_options', field: i };
    }
    form.fields.push(field);
  }
  return form;
}

const INPUT = {
  text: () => ({ type: 'TextInput', 'input-type': 'text', 'max-chars': 200 }),
  number: () => ({ type: 'TextInput', 'input-type': 'number' }),
  phone: () => ({ type: 'TextInput', 'input-type': 'phone' }),
  email: () => ({ type: 'TextInput', 'input-type': 'email' }),
  long: () => ({ type: 'TextArea', 'max-length': MAX_ANSWER }),
  date: () => ({ type: 'DatePicker' }),
  choice: (f) => ({ type: 'RadioButtonsGroup', 'data-source': f.options.map((title, i) => ({ id: String(i), title })) }),
  choices: (f) => ({ type: 'CheckboxGroup', 'data-source': f.options.map((title, i) => ({ id: String(i), title })) })
};

/** The form as Meta wants it: one screen whose button sends every answer. No server is called while it is open. */
export function flowJson(form) {
  const t = TEXTS[form.language];
  const children = form.fields.flatMap((f) => {
    const fits = f.label.length <= (LABEL_LIMIT[f.type] ?? 20);
    const input = { ...INPUT[f.type](f), name: f.id, label: fits ? f.label : t.answer, required: f.required };
    return fits ? [input] : [{ type: 'TextBody', text: f.label }, input];
  });
  const payload = Object.fromEntries(form.fields.map((f) => [f.id, `\${form.${f.id}}`]));
  children.push({ type: 'Footer', label: t.send, 'on-click-action': { name: 'complete', payload } });
  return { version: FLOW_JSON_VERSION, screens: [{ id: SCREEN, title: form.name, terminal: true, success: true, layout: { type: 'SingleColumnLayout', children } }] };
}

/** The WhatsApp message that opens a form. from: the chatbot step that sends it, so the chatbot goes on afterwards. */
export function formMessage(form, { text = form.intro, from = null } = {}) {
  return {
    type: 'interactive',
    interactive: {
      type: 'flow', body: { text },
      action: {
        name: 'flow',
        parameters: {
          flow_message_version: '3', flow_id: form.meta_flow_id, flow_cta: form.button, flow_action: 'navigate', flow_action_payload: { screen: SCREEN },
          flow_token: from ? `form:${form.id}:${from.flowId}:${from.step}` : `form:${form.id}`
        }
      }
    }
  };
}
/** What staff and the AI see of a form that was sent. */
export const formText = (form, text = form.intro) => `[form] ${form.name}\n${text}`;

/** Reads the message Meta sends when a form was filled in: { token, values }, or null when it is something else. */
export function parseFormReply(reply) {
  try {
    const { flow_token: token, ...values } = JSON.parse(reply.response_json);
    return typeof token === 'string' && TOKEN_RE.test(token) ? { token, values } : null;
  } catch { return null; }
}

/** The customer's answers in the words of the form. Anything the form does not ask is ignored. */
export function readAnswers(fields, values) {
  const text = (v) => (['string', 'number'].includes(typeof v) ? String(v).trim().slice(0, MAX_ANSWER) : '');
  return fields.map((f) => {
    const given = values?.[f.id];
    const title = (v) => (/^\d{1,2}$/.test(String(v)) ? f.options[Number(v)] : null) ?? '';
    const value = f.type === 'choices' ? (Array.isArray(given) ? [...new Set(given.map(title))].filter(Boolean).join(', ') : '')
      : f.type === 'choice' ? title(given) : text(given);
    return { id: f.id, label: f.label, value };
  }).filter((a) => a.value);
}

/** Finds the client's form a reply belongs to. Runs on a client already in tenant context, so never another client's form. */
export async function openFormReply(client, tenantId, { token, values }) {
  const [, formId, flowId, step] = TOKEN_RE.exec(token) ?? [];
  const form = UUID_RE.test(formId ?? '') ? (await client.query('SELECT id, name, thanks, fields FROM wa_forms WHERE tenant_id = $1::uuid AND id = $2::uuid', [tenantId, formId])).rows[0] : null;
  if (!form) return null;
  const answers = readAnswers(form.fields, values);
  return { form, answers, after: flowId ? { flow_id: flowId, step } : null, text: [`[form] ${form.name}`, ...answers.map((a) => `${a.label} : ${a.value}`)].join('\n') };
}

/** Answers as a file for Excel in French or English: semicolons, and a text that starts like a formula is made harmless. */
export function answersCsv(fields, rows, heads) {
  const cell = (v) => {
    const text = String(v ?? '');
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  const lines = [[...heads, ...fields.map((f) => f.label)], ...rows.map((r) => [
    r.created_at.toISOString().slice(0, 16).replace('T', ' '), r.profile_name, r.wa_id, ...fields.map((f) => r.answers.find((a) => a.id === f.id)?.value)
  ])];
  return `\ufeff${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}
