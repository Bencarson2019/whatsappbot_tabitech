import { consentIntent } from './consent.js';
import { foldPhrase } from './words.js';

export const MAX_STEPS = 20;
const MAX_TEXT = 1024; // Meta's limit for a message with buttons
const MAX_TITLE = 20;
const UUID = '[0-9a-f-]{36}';
const TAP_RE = new RegExp(`^flow:(${UUID}):(s\\d{1,2}):(\\d)$`);

const clean = (v, max) => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text && text.length <= max ? text : null;
};

/** Checks a flow from the page or from a ready-made set. Returns the flow to store, or { error }. */
export function cleanFlow(input) {
  const name = clean(input?.name, 80);
  const keywords = Array.isArray(input?.keywords) ? [...new Set(input.keywords.map(foldPhrase).filter(Boolean))] : [];
  const steps = Array.isArray(input?.steps) ? input.steps : [];
  const ids = new Set(steps.map((s) => s?.id));
  if (!name || keywords.length > 30 || keywords.some((k) => k.length > 60)) return { error: 'bad_request' };
  if (!steps.length || steps.length > MAX_STEPS || ids.size !== steps.length) return { error: 'flow_steps' };
  if (keywords.some((k) => consentIntent(k) === 'opted_out')) return { error: 'flow_stop_word' };
  if (!keywords.length && input.on_first_message !== true) return { error: 'flow_no_start' };
  const out = [];
  for (const s of steps) {
    const text = clean(s?.text, MAX_TEXT);
    const options = (Array.isArray(s?.options) ? s.options : []).map((o) => ({ title: clean(o?.title, MAX_TITLE), next: o?.next }));
    if (!/^s\d{1,2}$/.test(s?.id) || !text || options.length > 10) return { error: 'flow_steps' };
    if (options.some((o) => !o.title || !(ids.has(o.next) || o.next === 'ai' || o.next === 'staff'))) return { error: 'flow_steps' };
    if (new Set(options.map((o) => foldPhrase(o.title) || o.title)).size !== options.length) return { error: 'flow_same_option' };
    out.push({ id: s.id, text, options, ...(typeof s.label_id === 'string' && new RegExp(`^${UUID}$`).test(s.label_id) ? { label_id: s.label_id } : {}) });
  }
  return { name, keywords, match_anywhere: input.match_anywhere === true, on_first_message: input.on_first_message === true, steps: out };
}

/** The WhatsApp message for a step: plain text, up to 3 buttons, or a list. */
export function stepMessage(flowId, step) {
  const reply = (o, i) => ({ id: `flow:${flowId}:${step.id}:${i}`, title: o.title });
  if (!step.options.length) return { type: 'text', text: { preview_url: false, body: step.text } };
  return {
    type: 'interactive',
    interactive: {
      body: { text: step.text },
      ...(step.options.length <= 3
        ? { type: 'button', action: { buttons: step.options.map((o, i) => ({ type: 'reply', reply: reply(o, i) })) } }
        : { type: 'list', action: { button: 'Choisir / Choose', sections: [{ rows: step.options.map(reply) }] } })
    }
  };
}

/** What staff and the AI see of a step in the conversation. */
export const stepText = (step) => [step.text, step.options.map((o) => `• ${o.title}`).join('\n')].filter(Boolean).join('\n\n');

const goTo = (flow, option) => {
  if (!option || option.next === 'ai') return null;
  if (option.next === 'staff') return { flowId: flow.id, staff: true };
  const step = flow.steps.find((s) => s.id === option.next);
  return step ? { flowId: flow.id, step } : null;
};

/**
 * Which flow step answers a message, or null when the AI should. In order: a tapped button, an option typed by hand
 * (its name or number), a keyword, the first message ever. `last` is the metadata of the message just before.
 */
export function matchFlow(flows, { text, replyId, last, isFirst }) {
  const [, tappedFlow, tappedStep, index] = TAP_RE.exec(replyId ?? '') ?? [];
  if (tappedFlow) {
    const flow = flows.find((f) => f.id === tappedFlow);
    const option = flow?.steps.find((s) => s.id === tappedStep)?.options[Number(index)];
    return option?.title === text ? goTo(flow, option) : null; // the flow was changed since: the AI reads the title instead
  }
  const said = foldPhrase(text);
  const open = flows.find((f) => f.id === last?.flow_id);
  const options = open?.steps.find((s) => s.id === last.flow_step)?.options ?? [];
  const typed = options.find((o, i) => said && (foldPhrase(o.title) === said || String(i + 1) === said));
  if (typed) return goTo(open, typed);

  const padded = ` ${said.replace(/[^\p{L}\p{N}']+/gu, ' ')} `;
  let best = null;
  for (const flow of flows) {
    for (const k of flow.keywords) {
      const score = k === said ? 1000 + k.length : flow.match_anywhere && padded.includes(` ${k.replace(/[^\p{L}\p{N}']+/gu, ' ')} `) ? k.length : 0;
      if (score > (best?.score ?? 0)) best = { flow, score };
    }
  }
  const flow = best?.flow ?? (isFirst ? flows.find((f) => f.on_first_message) : null);
  return flow ? { flowId: flow.id, step: flow.steps[0] } : null;
}

/** Looks up the flow answer for a message just stored. Runs on a client already in tenant context. */
export async function findFlowStep(client, tenantId, contactId, messageId, evt) {
  const { rows: flows } = await client.query('SELECT id, keywords, match_anywhere, on_first_message, steps FROM wa_flows WHERE tenant_id = $1::uuid AND is_active ORDER BY created_at, id', [tenantId]);
  if (!flows.length) return null;
  const before = (await client.query(
    `SELECT metadata FROM wa_messages WHERE tenant_id = $1::uuid AND contact_id = $2::uuid AND id <> $3
     ORDER BY created_at DESC, id DESC LIMIT 1`, [tenantId, contactId, messageId]
  )).rows[0];
  const found = matchFlow(flows, { text: evt.textBody, replyId: evt.replyId, last: before?.metadata, isFirst: !before });
  if (found?.step?.label_id) {
    await client.query(
      `INSERT INTO wa_contact_labels (tenant_id, contact_id, label_id)
       SELECT $1::uuid, $2::uuid, l.id FROM wa_labels l WHERE l.tenant_id = $1::uuid AND l.id = $3::uuid ON CONFLICT DO NOTHING`,
      [tenantId, contactId, found.step.label_id]
    );
  }
  return found;
}
