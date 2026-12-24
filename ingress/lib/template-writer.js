import { MAX_BODY, MAX_FOOTER, newTemplate } from './templates.js';

const RULES = `You write WhatsApp message templates for small businesses in Cameroon and Central Africa. The user is a manager of the
business; they describe what they want to tell their customers. WhatsApp reviews the template before it can be sent.

Write the body, footer and examples in the requested language, whatever language the description is in.
- Body: at most 600 characters, friendly and concrete, with one clear next step (reply to this message, or visit the shop).
  WhatsApp formatting (*bold*) and one or two emoji are fine.
- Fields are written {{1}}, {{2}}... numbered in order from 1. Use {{1}} for the customer's name, in the middle of the
  greeting ("Bonjour {{1}}, ..."). The body never starts or ends with a field, and two fields never stand side by side.
  Use at most 4.
- Never invent a price, discount, date, address, phone number or product. When the message needs a detail the manager did
  not give, put a field there.
- examples: one realistic value for each field, in order. An example is only a sample for WhatsApp's reviewer.
- No web address and no phone number unless the manager gave it. No "reply STOP" line: a stop button is added by the app.
- Footer: at most ${MAX_FOOTER} characters, usually the business name. Empty if it adds nothing.
- name: a short name for the manager's own list, at most 40 characters.
- category: UTILITY only for news about something the customer already ordered, booked or uses, with nothing promotional in
  it. Everything else is MARKETING.

Set allowed to false, and leave the other fields empty, when WhatsApp's business policy forbids the message (for example
alcohol, tobacco, medicines, weapons, gambling, adult content, loans that mislead) or when it would deceive customers. Also when the
description asks for something other than a message to customers.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['allowed', 'name', 'category', 'body', 'footer', 'examples'],
  properties: {
    allowed: { type: 'boolean' }, name: { type: 'string' }, category: { type: 'string', enum: ['MARKETING', 'UTILITY'] },
    body: { type: 'string' }, footer: { type: 'string' }, examples: { type: 'array', items: { type: 'string' } }
  }
};
const LANGUAGES = { fr: 'French', en: 'English' };

/**
 * Drafts a template from a manager's description. Returns a function that gives { name, category, body, footer,
 * examples }, { refused: true }, or throws. A draft always passes the same check as one typed by hand (newTemplate),
 * and only fills in the form: a person sends it to WhatsApp.
 */
export function createTemplateWriter({ apiKey, model, effort = 'low', fetchImpl = fetch, timeoutMs = 45_000 }) {
  async function ask(content) {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model, max_tokens: 4096, system: RULES, messages: [{ role: 'user', content }],
        output_config: { ...(effort ? { effort } : {}), format: { type: 'json_schema', schema: SCHEMA } }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`Claude API returned ${res.status}: ${String((await res.json().catch(() => null))?.error?.message ?? '').slice(0, 300)}`);
    const data = await res.json();
    if (data.stop_reason === 'refusal') return { allowed: false };
    if (data.stop_reason !== 'end_turn') return null;
    try {
      return JSON.parse((data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
    } catch { return null; }
  }

  return async function writeTemplate({ description, language, businessName }) {
    const content = `Business: ${businessName}\nLanguage of the message: ${LANGUAGES[language]}\n\nWhat the manager wants to say:\n${description}`;
    // WhatsApp's rules on fields are easy to miss, so a draft that breaks one is written again, once.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const draft = await ask(content);
      if (draft?.allowed === false) return { refused: true };
      if (!draft) continue;
      const { name, category, body, footer, examples } = draft;
      const clean = { name: String(name).trim().slice(0, 60), category, body: String(body).trim(), footer: String(footer).trim(), examples };
      if (clean.body.length <= MAX_BODY && newTemplate({ ...clean, language })) return clean;
    }
    throw new Error('Claude did not write a usable template');
  };
}
