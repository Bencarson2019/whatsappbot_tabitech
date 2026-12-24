import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTemplateWriter } from '../../ingress/lib/template-writer.js';
import { fakeFetch, json } from './helpers.js';

const GOOD = { allowed: true, name: 'Promo pagnes', category: 'MARKETING', body: 'Bonjour {{1}}, -20 % sur les pagnes.', footer: 'Boutique Akwa', examples: ['Ama'] };
const says = (draft, stop = 'end_turn') => () => json({ stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(draft) }] });
const ask = { description: 'Promo sur les pagnes', language: 'fr', businessName: 'Akwa' };
function writer(...answers) {
  const fetchImpl = fakeFetch([['https://api.anthropic.com/', (...args) => (answers.length > 1 ? answers.shift() : answers[0])(...args)]]);
  return { fetchImpl, write: createTemplateWriter({ apiKey: 'k', model: 'm', fetchImpl }) };
}

test('a good draft comes back without the "allowed" flag, asked for in the chosen language', async () => {
  const { write, fetchImpl } = writer(says(GOOD));
  const { allowed, ...expected } = GOOD;
  assert.deepEqual(await write(ask), expected);
  const sent = JSON.parse(fetchImpl.calls[0].init.body);
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.match(sent.messages[0].content, /Language of the message: French[\s\S]*Promo sur les pagnes/);
});

test('a draft WhatsApp would refuse is written again once, then given up', async () => {
  const bad = { ...GOOD, body: '{{1}}, promo !' };
  const second = writer(says(bad), says(GOOD));
  assert.equal((await second.write(ask)).body, GOOD.body);
  for (const answer of [says(bad), says({ ...GOOD, examples: [] }), says(GOOD, 'max_tokens'), says({ ...GOOD, footer: 'x'.repeat(61) })]) {
    const { write, fetchImpl } = writer(answer);
    await assert.rejects(write(ask), /usable/);
    assert.equal(fetchImpl.calls.length, 2);
  }
});

test('forbidden subjects and API errors are told apart', async () => {
  assert.deepEqual(await writer(says({ ...GOOD, allowed: false })).write(ask), { refused: true });
  assert.deepEqual(await writer(says(GOOD, 'refusal')).write(ask), { refused: true });
  await assert.rejects(writer(() => json({ error: { message: 'overloaded' } }, 529)).write(ask), /529: overloaded/);
});
