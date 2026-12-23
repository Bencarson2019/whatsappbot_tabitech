import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consentIntent } from '../../ingress/lib/consent.js';
import { normalizePhone, readContacts } from '../../ingress/lib/contacts-csv.js';
import { cleanVariables, describeTemplate, newTemplate, renderTemplate, templateMessage, valuesFor } from '../../ingress/lib/templates.js';
import { parseWebhookPayload, toClaudeMessages } from '../../ingress/pipeline.js';

test('only a message that is just the word opts out or in', () => {
  for (const s of ['STOP', ' stop. ', 'Arrêter', 'ARRET', 'Désabonner', 'Stop offres', 'unsubscribe!']) assert.equal(consentIntent(s), 'opted_out', s);
  for (const s of ['START', "s’abonner"]) assert.equal(consentIntent(s), 'opted_in', s);
  for (const s of ['Can you stop at the pharmacy?', 'non', '', null, 'stop le bot et passez-moi un humain']) assert.equal(consentIntent(s), null, String(s));
});

test('phone numbers: Cameroon numbers get 237, foreign ones need their country code', () => {
  for (const s of ['675 61 18 46', '+237 675611846', '00237675611846', '237675611846']) assert.equal(normalizePhone(s.replace('61 18 46', '611846')), '237675611846', s);
  assert.equal(normalizePhone('+33 6 12 34 56 78'), '33612345678');
  for (const s of ['12345', '0675611846', 'abc', '', '2,37676E+11']) assert.equal(normalizePhone(s), null, s);
});

test('contact files: French Excel, quotes, extra columns, duplicates and lists without headings', () => {
  const r = readContacts('\uFEFFNom;Téléphone;Ville\r\n"Ngo; Ama";675611846;Douala\r\nPaul;+237699000001;\r\nBad;12;X\r\nAma N;237675611846;Edéa\r\n');
  assert.deepEqual(r, {
    contacts: [{ phone: '237675611846', name: 'Ama N', fields: { ville: 'Edéa' } }, { phone: '237699000001', name: 'Paul', fields: {} }], invalid: 1, duplicates: 1
  });
  assert.deepEqual(readContacts('675611846,Ama').contacts, [{ phone: '237675611846', name: 'Ama', fields: {} }]);
  assert.equal(readContacts('a,b\nc,d').error, 'no_phone_column');
  assert.equal(readContacts(' \n').error, 'empty');
  assert.equal(readContacts(`phone\n${'675611846\n'.repeat(5001)}`).error, 'too_many');
});

const BODY = { type: 'BODY', text: 'Bonjour {{1}}, -{{2}} % ce {{1}}.' };
test('templates: variables, fallbacks and the message sent to Meta', () => {
  const components = [BODY, { type: 'FOOTER', text: 'Boutique Akwa' }];
  const about = describeTemplate(components);
  assert.deepEqual([about.params, about.supported], [['1', '2'], true]);
  assert.equal(cleanVariables(about.params, { 1: { source: 'name', text: 'cher client' } }), null);
  assert.equal(cleanVariables(['constructor'], {}), null);
  const v = cleanVariables(about.params, { 1: { source: 'name', text: 'cher client' }, 2: { source: 'field', field: 'remise', text: '10' } });
  const values = valuesFor(v, { profile_name: null, custom_fields: { remise: '20\n' } });
  assert.deepEqual(values, { 1: 'cher client', 2: '20' });
  assert.equal(renderTemplate(components, values), 'Bonjour cher client, -20 % ce cher client.\n\nBoutique Akwa');
  assert.deepEqual(templateMessage({ name: 'n', language: 'fr', components, values }).template.components, [
    { type: 'body', parameters: [{ type: 'text', text: 'cher client' }, { type: 'text', text: '20' }] }]);
  assert.equal(templateMessage({ name: 'n', language: 'fr', components: [{ type: 'BODY', text: 'Hi {{nom}}!' }], values: { nom: 'Ama' } })
    .template.components[0].parameters[0].parameter_name, 'nom');
  assert.equal(describeTemplate([BODY, { type: 'HEADER', format: 'VIDEO' }]).supported, false);
  assert.deepEqual([describeTemplate([BODY, { type: 'HEADER', format: 'IMAGE' }])].map((d) => [d.supported, d.image]), [[true, true]]);
  assert.equal(describeTemplate([BODY, { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://x/{{1}}' }] }]).supported, false);
});

test('new templates: Meta naming, examples, and a stop button that really opts out', () => {
  const t = newTemplate({ name: 'Promo Noël !', language: 'fr', category: 'MARKETING', body: 'Bonjour {{1}}, bienvenue.', footer: '', examples: ['Ama'] });
  assert.equal(t.name, 'promo_noel');
  assert.deepEqual(t.components[0].example, { body_text: [['Ama']] });
  for (const language of ['fr', 'en']) {
    const stop = newTemplate({ name: 'x', language, category: 'MARKETING', body: 'Hi', examples: [] }).components.at(-1).buttons[0].text;
    assert.equal(consentIntent(stop), 'opted_out');
  }
  const bad = { name: 'x', language: 'fr', category: 'MARKETING', body: 'Bonjour {{1}} !', examples: ['Ama'] };
  assert.ok(newTemplate(bad));
  for (const change of [{ examples: [] }, { body: 'Bonjour {{2}} !' }, { body: '{{1}} bonjour' }, { language: 'de' }, { name: '!!' }, { body: 'x'.repeat(1025) }]) {
    assert.equal(newTemplate({ ...bad, ...change }), null, JSON.stringify(change).slice(0, 60));
  }
});

test('webhook: offers stopped inside WhatsApp are read, other preferences are not', () => {
  const pref = (o) => ({ wa_id: '237675611846', category: 'marketing_messages', value: 'stop', ...o });
  const { preferences } = parseWebhookPayload({ entry: [{ changes: [{ field: 'user_preferences', value: {
    metadata: { phone_number_id: 'pn' }, user_preferences: [pref(), pref({ value: 'resume' }), pref({ category: 'other' }), pref({ value: 'x' })] } }] }] });
  assert.deepEqual(preferences.map((p) => [p.waId, p.status]), [['237675611846', 'opted_out'], ['237675611846', 'opted_in']]);
});

test('the bot knows which offer the customer is answering', () => {
  const out = toClaudeMessages([
    { role: 'assistant', content: 'Pagnes à -20 %', metadata: { campaign_id: 'x' } }, { role: 'user', content: 'Oui je veux' }]);
  assert.equal(out.length, 1);
  assert.match(out[0].content, /Pagnes à -20 %[\s\S]*Oui je veux/);
});
