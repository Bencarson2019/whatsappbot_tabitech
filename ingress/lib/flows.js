import { consentIntent } from './consent.js';
import { formMessage, formText } from './forms.js';
import { catalogueMessage, salesSettings } from './orders.js';
import { foldPhrase } from './words.js';

export const MAX_STEPS = 40;
const MAX_IN_A_ROW = 5; // messages sent without waiting for the customer
const MAX_TEXT = 1024; // Meta's limit for a message with buttons
const MAX_TITLE = 20;
const WAIT_HOURS = 24; // an older question or menu no longer catches what the customer writes
const UUID = '[0-9a-f-]{36}';
const UUID_RE = new RegExp(`^${UUID}$`);
const TAP_RE = new RegExp(`^flow:(${UUID}):(s\\d{1,2}):(\\d)$`);

const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};
const position = (v) => (Number.isFinite(v) ? { value: Math.min(Math.max(Math.round(v), 0), 20_000) } : null);

/** What a condition looks at. Returns the checked rule, or null. */
function cleanRule(r) {
  const field = clean(r?.field, 40);
  if (r?.test === 'field_is') { const value = clean(r.value, 200); return field && value && foldPhrase(value) ? { test: r.test, field, value } : null; }
  if (r?.test === 'field_known') return field ? { test: r.test, field } : null;
  if (r?.test === 'label') return UUID_RE.test(r.label_id) ? { test: r.test, label_id: r.label_id } : null;
  if (r?.test === 'hours') {
    const days = Array.isArray(r.days) ? [...new Set(r.days)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort() : [];
    return Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to <= 24 && r.from < r.to && days.length ? { test: r.test, from: r.from, to: r.to, days } : null;
  }
  return null;
}

/**
 * Checks a flow from the page or from a ready-made set. Returns the flow to store, or { error, step }.
 * Steps, the first one being the start (`next`, `yes` and `no` are a step id, 'staff' or 'ai'):
 *   message   { text, options: [{ title, next }] } or { text, options: [], next? }; without next, the AI answers what follows
 *   question  { type: 'question', text, save_as, next }; the customer's answer is kept on the contact under save_as
 *   form      { type: 'form', form_id, next }; sends one of the client's forms, and goes on once it is filled in
 *   catalogue { type: 'catalogue', text, next }; sends the client's WhatsApp catalogue and goes on
 *   condition { type: 'condition', rule, yes, no }; sends nothing
 */
export function cleanFlow(input) {
  const name = clean(input?.name, 80);
  const keywords = Array.isArray(input?.keywords) ? [...new Set(input.keywords.map(foldPhrase).filter(Boolean))] : [];
  const steps = Array.isArray(input?.steps) ? input.steps : [];
  const ids = new Set(steps.map((s) => s?.id));
  if (!name || keywords.length > 30 || keywords.some((k) => k.length > 60)) return { error: 'bad_request' };
  if (!steps.length || steps.length > MAX_STEPS || ids.size !== steps.length) return { error: 'flow_steps' };
  if (keywords.some((k) => consentIntent(k) === 'opted_out')) return { error: 'flow_stop_word' };
  if (!keywords.length && input.on_first_message !== true) return { error: 'flow_no_start' };
  const known = (next) => ids.has(next) || next === 'ai' || next === 'staff';
  const out = [];
  for (const s of steps) {
    if (!/^s\d{1,2}$/.test(s?.id)) return { error: 'flow_steps' };
    const bad = { error: 'flow_steps', step: s.id };
    const [x, y] = [position(s.x), position(s.y)];
    const base = { id: s.id, ...(x && y ? { x: x.value, y: y.value } : {}) };
    if (s.type === 'condition') {
      const rule = cleanRule(s.rule);
      if (!rule || !known(s.yes) || !known(s.no)) return bad;
      out.push({ ...base, type: 'condition', rule, yes: s.yes, no: s.no });
      continue;
    }
    if (s.type === 'form') {
      if (!UUID_RE.test(s.form_id) || !known(s.next)) return bad;
      out.push({ ...base, type: 'form', form_id: s.form_id, next: s.next, ...(UUID_RE.test(s.label_id) ? { label_id: s.label_id } : {}) });
      continue;
    }
    const text = clean(s.text, MAX_TEXT);
    if (!text) return bad;
    Object.assign(base, { text }, UUID_RE.test(s.label_id) ? { label_id: s.label_id } : {});
    if (s.type === 'catalogue') {
      if (!known(s.next)) return bad;
      out.push({ ...base, type: 'catalogue', next: s.next });
      continue;
    }
    if (s.type === 'question') {
      const saveAs = clean(s.save_as, 40);
      if (!saveAs || /[{}]/.test(saveAs) || !known(s.next)) return bad;
      out.push({ ...base, type: 'question', save_as: saveAs, next: s.next });
      continue;
    }
    const options = (Array.isArray(s.options) ? s.options : []).map((o) => ({ title: clean(o?.title, MAX_TITLE), next: o?.next }));
    if (options.length > 10 || options.some((o) => !o.title || !known(o.next))) return bad;
    if (new Set(options.map((o) => foldPhrase(o.title) || o.title)).size !== options.length) return { error: 'flow_same_option', step: s.id };
    if (!options.length && s.next && !known(s.next)) return bad;
    out.push({ ...base, options, ...(!options.length && s.next && s.next !== 'ai' ? { next: s.next } : {}) });
  }
  return tooLong(out) ?? { name, keywords, match_anywhere: input.match_anywhere === true, on_first_message: input.on_first_message === true, steps: out };
}

const waits = (s) => s.type === 'question' || s.type === 'form' || s.options?.length > 0;

/** Refuses a flow that would send too many messages in a row, or go round in circles, without the customer writing. */
function tooLong(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const done = new Map();
  const open = new Set();
  const count = (id) => {
    const s = byId.get(id);
    if (!s) return 0;
    if (open.has(id)) return Infinity;
    if (!done.has(id)) {
      open.add(id);
      done.set(id, s.type === 'condition' ? Math.max(count(s.yes), count(s.no)) : 1 + (waits(s) ? 0 : count(s.next)));
      open.delete(id);
    }
    return done.get(id);
  };
  const step = steps.find((s) => count(s.id) > MAX_IN_A_ROW);
  return step ? { error: 'flow_too_long', step: step.id } : null;
}

/** The WhatsApp message for a step: plain text, up to 3 buttons, a list, or a form. */
export function stepMessage(flowId, step) {
  if (step.form) return formMessage(step.form, { text: step.text, from: { flowId, step: step.id } });
  if (step.type === 'catalogue') return catalogueMessage(step.text);
  const options = step.options ?? [];
  const reply = (o, i) => ({ id: `flow:${flowId}:${step.id}:${i}`, title: o.title });
  if (!options.length) return { type: 'text', text: { preview_url: false, body: step.text } };
  return {
    type: 'interactive',
    interactive: {
      body: { text: step.text },
      ...(options.length <= 3
        ? { type: 'button', action: { buttons: options.map((o, i) => ({ type: 'reply', reply: reply(o, i) })) } }
        : { type: 'list', action: { button: 'Choisir / Choose', sections: [{ rows: options.map(reply) }] } })
    }
  };
}

/** What staff and the AI see of a step in the conversation. */
export const stepText = (step) => (step.form ? formText(step.form, step.text) : step.type === 'catalogue' ? `[catalogue]\n${step.text}` : [step.text, (step.options ?? []).map((o) => `• ${o.title}`).join('\n')].filter(Boolean).join('\n\n'));

const fieldOf = (contact, name) => (Object.hasOwn(contact.fields, name) ? String(contact.fields[name]) : '');

/** {{Nom}} becomes what the customer answered, {{name}} their WhatsApp name; nothing when it is not known. */
const fill = (text, contact) => text.replace(/\{\{([^{}]{1,60})\}\}/g, (_, key) => (key.trim() === 'name' ? contact.name ?? '' : fieldOf(contact, key.trim())))
  .replace(/ ([,.])/g, '$1').trim().slice(0, MAX_TEXT) || '…';

function holds(rule, contact, now) {
  if (rule.test === 'label') return contact.labels.includes(rule.label_id);
  if (rule.test === 'hours') {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Douala', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const get = (type) => parts.find((p) => p.type === type).value;
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1;
    return rule.days.includes(day) && Number(get('hour')) >= rule.from && Number(get('hour')) < rule.to;
  }
  const answer = foldPhrase(fieldOf(contact, rule.field));
  if (rule.test === 'field_known') return answer !== '';
  const words = asWords(answer);
  return rule.value.split(/[,;]/).map(foldPhrase).some((v) => v && words.includes(asWords(v)));
}
const asWords = (folded) => ` ${folded.replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

/** Follows the flow from `next` until the customer has to write, a person takes over, or it ends. */
function run(flow, next, { contact, now, forms, catalogue }, save) {
  const steps = [];
  const labels = [];
  let at = next;
  for (let n = 0; n < MAX_STEPS && at && at !== 'ai' && at !== 'staff'; n += 1) {
    const step = flow.steps.find((s) => s.id === at);
    if (!step) break;
    if (step.type === 'condition') { at = holds(step.rule, contact, now) ? step.yes : step.no; continue; }
    const form = step.type === 'form' ? forms.find((f) => f.id === step.form_id) : null;
    if (step.type === 'form' && !form) { at = step.next; continue; } // deleted or switched off since
    if (step.type === 'catalogue' && !catalogue) { at = step.next; continue; }
    if (steps.length === MAX_IN_A_ROW) { at = null; break; }
    steps.push({ ...step, text: fill(step.text ?? form.intro, contact), ...(form ? { form } : {}) });
    if (step.label_id) { labels.push(step.label_id); contact.labels.push(step.label_id); }
    at = waits(step) ? null : step.next;
  }
  return { flowId: flow.id, steps, labels, staff: at === 'staff', save };
}

/**
 * What the flows do with a message, or null when it is for the AI alone. In order: a form just filled in, a tapped button, the answer to a
 * question, an option typed by hand (its name or number), a keyword, the first message ever.
 * after: { flow_id, step } of the form that was filled in. forms: the client's forms that may be sent.
 * last: { flow_id, flow_step, at } of the message just before. contact: { name, fields, labels }.
 * Returns { flowId, steps to send, labels to give, staff, save: { field, value } }; no steps and no staff = the AI answers.
 */
export function matchFlow(flows, { text, replyId, last, isFirst, contact: known = {}, now = new Date(), after = null, forms = [], catalogue = false }) {
  const contact = { name: known.name, fields: { ...known.fields }, labels: [...(known.labels ?? [])] };
  const go = (flow, next, save) => run(flow, next, { contact, now, forms, catalogue }, save);
  if (after) {
    const flow = flows.find((f) => f.id === after.flow_id);
    const step = flow?.steps.find((s) => s.id === after.step);
    return step?.type === 'form' ? go(flow, step.next) : null;
  }
  const [, tappedFlow, tappedStep, index] = TAP_RE.exec(replyId ?? '') ?? [];
  if (tappedFlow) {
    const flow = flows.find((f) => f.id === tappedFlow);
    const option = flow?.steps.find((s) => s.id === tappedStep)?.options?.[Number(index)];
    return option?.title === text ? go(flow, option.next) : null; // the flow was changed since: the AI reads the title instead
  }
  const said = foldPhrase(text);
  const recent = !last?.at || now - new Date(last.at) < WAIT_HOURS * 3_600_000;
  const open = recent ? flows.find((f) => f.id === last?.flow_id) : null;
  const asked = open?.steps.find((s) => s.id === last.flow_step);
  if (asked?.type === 'question' && text?.trim()) {
    const save = { field: asked.save_as, value: text.trim().slice(0, 200) };
    contact.fields = { ...contact.fields, [save.field]: save.value };
    return go(open, asked.next, save);
  }
  const typed = (asked?.options ?? []).find((o, i) => said && (foldPhrase(o.title) === said || String(i + 1) === said));
  if (typed) return go(open, typed.next);

  const words = asWords(said);
  let best = null;
  for (const flow of flows) {
    for (const k of flow.keywords) {
      const score = k === said ? 1000 + k.length : flow.match_anywhere && words.includes(asWords(k)) ? k.length : 0;
      if (score > (best?.score ?? 0)) best = { flow, score };
    }
  }
  const flow = best?.flow ?? (isFirst ? flows.find((f) => f.on_first_message) : null);
  return flow ? go(flow, flow.steps[0].id) : null;
}

/**
 * Runs the flows for a message just stored, and keeps answers and labels. Runs on a client already in tenant context.
 * Each of the client's numbers is its own exchange: a menu sent from one is not answered by a message to another, and
 * "first message" means the first one to this number. A flow made for this number goes before one for all numbers.
 */
export async function findFlowSteps(client, tenantId, contactId, messageId, evt) {
  const { rows: flows } = await client.query('SELECT id, keywords, match_anywhere, on_first_message, steps FROM wa_flows WHERE tenant_id = $1::uuid AND is_active AND (phone_number_id IS NULL OR phone_number_id = $2) ORDER BY phone_number_id IS NULL, created_at, id', [tenantId, evt.phoneNumberId]);
  if (!flows.length) return null;
  const { rows: [now] } = await client.query(
    `SELECT c.profile_name AS name, c.custom_fields AS fields, before.metadata, before.created_at,
            ARRAY(SELECT l.label_id FROM wa_contact_labels l WHERE l.contact_id = c.id AND l.tenant_id = c.tenant_id) AS labels
     FROM wa_contacts c LEFT JOIN LATERAL (
       SELECT m.metadata, m.created_at FROM wa_messages m WHERE m.tenant_id = c.tenant_id AND m.contact_id = c.id AND m.id <> $3
         AND (m.phone_number_id IS NULL OR m.phone_number_id = $4)
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1) before ON TRUE
     WHERE c.tenant_id = $1::uuid AND c.id = $2::uuid`, [tenantId, contactId, messageId, evt.phoneNumberId]
  );
  const wanted = flows.flatMap((f) => f.steps.map((s) => s.form_id)).filter(Boolean);
  const forms = wanted.length ? (await client.query(
    'SELECT id, name, intro, button, meta_flow_id FROM wa_forms WHERE tenant_id = $1::uuid AND id = ANY ($2::uuid[]) AND is_active', [tenantId, wanted]
  )).rows : [];
  const catalogue = flows.some((f) => f.steps.some((s) => s.type === 'catalogue')) && (await salesSettings(client, tenantId)).catalogue_on;
  const found = matchFlow(flows, {
    after: evt.after, forms, catalogue,
    text: evt.textBody, replyId: evt.replyId, last: { ...now.metadata, at: now.created_at }, isFirst: !now.created_at, contact: now
  });
  if (found?.save) {
    await client.query('UPDATE wa_contacts SET custom_fields = custom_fields || jsonb_build_object($3::text, $4::text) WHERE tenant_id = $1::uuid AND id = $2::uuid',
      [tenantId, contactId, found.save.field, found.save.value]);
  }
  if (found?.labels.length) {
    await client.query(
      `INSERT INTO wa_contact_labels (tenant_id, contact_id, label_id)
       SELECT $1::uuid, $2::uuid, l.id FROM wa_labels l WHERE l.tenant_id = $1::uuid AND l.id = ANY ($3::uuid[]) ON CONFLICT DO NOTHING`,
      [tenantId, contactId, found.labels]
    );
  }
  return found?.steps.length || found?.staff ? found : null;
}
