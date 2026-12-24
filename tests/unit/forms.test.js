import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answersCsv, cleanForm, flowJson, formMessage, parseFormReply, readAnswers } from '../../ingress/lib/forms.js';
import { cleanFlow, matchFlow } from '../../ingress/lib/flows.js';

const input = {
  name: 'Devis', intro: 'Remplissez', button: 'Remplir', thanks: 'Merci', fields: [
    { type: 'text', label: 'Votre nom' }, { type: 'text', label: 'Quelle quantité de ciment voulez-vous ?' },
    { type: 'choices', label: 'Produits', options: ['Ciment', 'Fer'], required: false }
  ]
};
const form = cleanForm(input);

test('a form is checked, and refused with the question that is wrong', () => {
  assert.equal(form.fields.length, 3);
  assert.deepEqual(cleanForm({ ...input, name: 'x'.repeat(31) }), { error: 'bad_request' });
  assert.deepEqual(cleanForm({ ...input, fields: [] }), { error: 'form_fields' });
  assert.deepEqual(cleanForm({ ...input, fields: [{ type: 'password', label: 'Code' }] }), { error: 'form_field', field: 0 });
  assert.deepEqual(cleanForm({ ...input, fields: [{ type: 'choice', label: 'x', options: ['a', 'A'] }] }), { error: 'form_options', field: 0 });
});

test("Meta's form: a long question goes above its field, and the button sends every answer", () => {
  const { children } = flowJson(form).screens[0].layout;
  assert.deepEqual(children.map((c) => c.type), ['TextInput', 'TextBody', 'TextInput', 'CheckboxGroup', 'Footer']);
  assert.ok(children.every((c) => c.type === 'TextBody' || (c.label.length <= 35)));
  assert.equal(children[2].label, 'Votre réponse');
  assert.deepEqual(children.at(-1)['on-click-action'].payload, { f1: '${form.f1}', f2: '${form.f2}', f3: '${form.f3}' });
  const sent = formMessage({ ...form, id: 'ID', meta_flow_id: '42' }, { from: { flowId: 'F', step: 's2' } });
  assert.equal(sent.interactive.action.parameters.flow_token, 'form:ID:F:s2');
});

test('answers are read in the words of the form; anything else is ignored', () => {
  assert.deepEqual(readAnswers(form.fields, { f1: ' Ama ', f2: 20, f3: ['1', '0', '9', 'x'], evil: 'y' }).map((a) => a.value), ['Ama', '20', 'Fer, Ciment']);
  assert.equal(parseFormReply({ response_json: 'not json' }), null);
  assert.equal(parseFormReply({ response_json: '{"flow_token":"unused"}' }), null);
  const csv = answersCsv(form.fields, [{ created_at: new Date(0), profile_name: '=cmd', wa_id: '2376', answers: [{ id: 'f1', value: 'a;"b"' }] }], ['D', 'N', 'T']);
  assert.ok(csv.includes(`"'=cmd"`) && csv.includes('"a;""b"""'));
});

test('a chatbot sends a form, waits, and goes on once it is filled in', () => {
  const id = '11111111-1111-1111-1111-111111111111';
  const formId = '22222222-2222-2222-2222-222222222222';
  const flow = { id, ...cleanFlow({ name: 'Menu', keywords: ['devis'], steps: [{ id: 's1', type: 'form', form_id: formId, next: 's2' }, { id: 's2', text: 'Autre chose ?', options: [] }] }) };
  const forms = [{ ...form, id: formId, meta_flow_id: '1' }];
  const first = matchFlow([flow], { text: 'devis', forms });
  assert.deepEqual(first.steps.map((s) => [s.id, s.text]), [['s1', 'Remplissez']]);
  assert.deepEqual(matchFlow([flow], { after: { flow_id: id, step: 's1' }, forms }).steps.map((s) => s.id), ['s2']);
  assert.deepEqual(matchFlow([flow], { text: 'devis', forms: [] }).steps.map((s) => s.id), ['s2'], 'a deleted form is skipped');
});
