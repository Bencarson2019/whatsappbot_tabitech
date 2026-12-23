import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { allowedEventUrl } from '../../ingress/automation.js';
import { cleanText, documentKind, extractText, splitText } from '../../ingress/lib/documents.js';
import { cleanFlow, matchFlow, stepMessage } from '../../ingress/lib/flows.js';
import { BUSINESS_TYPES, flowSet } from '../../ingress/lib/flow-sets.js';

test('ready-made sets are valid WhatsApp menus in both languages and offer nothing WhatsApp restricts', () => {
  for (const type of BUSINESS_TYPES) {
    const set = flowSet(type);
    assert.equal(set.length, 2);
    for (const f of set) {
      assert.equal(cleanFlow(f).error, undefined, `${type} ${f.name}`);
      assert.ok(f.steps[0].options.some((o) => o.next === 'staff'), 'a way to reach a person');
      assert.doesNotMatch(JSON.stringify(f), /alcool|alcohol|liquor|vin\b|bière|beer|wine|tabac|tobacco|médicament|medicine|drug/i);
    }
  }
  assert.equal(flowSet('constructor'), null);
});

const step = (id, text, options = []) => ({ id, text, options });
const FLOW = { id: '11111111-1111-4111-8111-111111111111', name: 'F', keywords: ['prix', 'frais de scolarite'], match_anywhere: false, on_first_message: false,
  steps: [step('s1', 'Menu', [{ title: 'Tarifs', next: 's2' }, { title: 'Un conseiller', next: 'staff' }, { title: 'Autre', next: 'ai' }]), step('s2', '5 000 FCFA')] };
const tap = (i, title, flow = FLOW) => matchFlow([flow], { text: title, replyId: `flow:${FLOW.id}:s1:${i}` });

test('flows: taps, typed options, keywords, first message, and everything else for the AI', () => {
  const say = (text, o = {}) => matchFlow([{ ...FLOW, ...o.flow }], { text, last: o.last, isFirst: o.isFirst });
  assert.equal(tap(0, 'Tarifs').steps[0].id, 's2');
  assert.equal(tap(1, 'Un conseiller').staff, true);
  assert.deepEqual([tap(2, 'Autre').steps, tap(2, 'Autre').staff], [[], false], 'nothing to send: the AI answers');
  assert.equal(tap(0, 'Ancien titre'), null, 'the menu changed since');
  const last = { flow_id: FLOW.id, flow_step: 's1' };
  assert.equal(say('1', { last }).steps[0].id, 's2');
  assert.equal(say('tarifs !', { last }).steps[0].id, 's2');
  assert.equal(say('1'), null);
  assert.equal(say('PRIX ?').steps[0].id, 's1');
  assert.equal(say('Frais de scolarité').steps[0].id, 's1');
  assert.equal(say('quel est le prix du pagne ?'), null);
  assert.equal(say('quel est le prix du pagne ?', { flow: { match_anywhere: true } }).steps[0].id, 's1');
  assert.equal(say('prixes', { flow: { match_anywhere: true } }), null);
  assert.equal(say('???', { flow: { match_anywhere: true } }), null);
  assert.equal(say('coucou', { isFirst: true, flow: { on_first_message: true } }).steps[0].id, 's1');
  assert.equal(say('coucou', { flow: { on_first_message: true } }), null);
});

test('flows: what cannot be sent is refused', () => {
  const bad = (change) => cleanFlow({ ...FLOW, ...change }).error;
  assert.equal(bad({}), undefined);
  assert.equal(bad({ keywords: ['stop'] }), 'flow_stop_word');
  assert.equal(bad({ keywords: [] }), 'flow_no_start');
  assert.equal(bad({ steps: [step('s1', 'x', [{ title: 'A', next: 's9' }])] }), 'flow_steps');
  assert.equal(bad({ steps: [step('s1', 'x', [{ title: 'Prix', next: 'ai' }, { title: 'prix ', next: 'ai' }])] }), 'flow_same_option');
  assert.equal(bad({ steps: [step('s1', 'x', [{ title: 'x'.repeat(21), next: 'ai' }])] }), 'flow_steps');
  assert.equal(bad({ steps: [step('s1', 'x'), step('s1', 'y')] }), 'flow_steps');
  assert.equal(stepMessage(FLOW.id, FLOW.steps[0]).interactive.type, 'button');
  const four = step('s1', 'x', ['a', 'b', 'c', 'd'].map((title) => ({ title, next: 'ai' })));
  const list = stepMessage(FLOW.id, four).interactive;
  assert.equal(list.type, 'list');
  assert.ok(list.action.button.length <= 20);
});

test('chatbot: questions, conditions, saved answers and several messages in a row', () => {
  const label = '22222222-2222-4222-8222-222222222222';
  const flow = { id: FLOW.id, ...cleanFlow({ name: 'Devis', keywords: ['devis'], steps: [
    { id: 's1', text: 'Bonjour {{name}}, merci.', next: 's2', x: 10.4, y: -5 },
    { id: 's2', type: 'condition', rule: { test: 'field_known', field: 'Quartier' }, yes: 's4', no: 's3' },
    { id: 's3', type: 'question', text: 'Quel quartier ?', save_as: 'Quartier', next: 's4', label_id: label },
    { id: 's4', type: 'condition', rule: { test: 'field_is', field: 'Quartier', value: 'akwa, bonabéri' }, yes: 's5', no: 'staff' },
    { id: 's5', text: 'Livraison gratuite à {{Quartier}}.', options: [] }] }) };
  assert.deepEqual([flow.steps[0].x, flow.steps[0].y], [10, 0]);
  const say = (text, o = {}) => matchFlow([flow], { text, contact: { name: 'Ama', ...o.contact }, last: o.last, now: o.now });
  const first = say('devis');
  assert.deepEqual(first.steps.map((s) => s.text), ['Bonjour Ama, merci.', 'Quel quartier ?']);
  assert.deepEqual(first.labels, [label]);
  const last = { flow_id: flow.id, flow_step: 's3', at: '2026-12-23T10:00:00Z' };
  const now = new Date('2026-12-23T12:00:00Z');
  const near = say('Bonaberi, près du marché', { last, now });
  assert.deepEqual([near.save, near.steps[0].text], [{ field: 'Quartier', value: 'Bonaberi, près du marché' }, 'Livraison gratuite à Bonaberi, près du marché.']);
  assert.equal(say('Makepe', { last, now }).staff, true);
  assert.equal(say('Makepe', { last, now: new Date('2026-12-25T12:00:00Z') }), null, 'a question from two days ago is over');
  assert.deepEqual(say('devis', { contact: { fields: { Quartier: 'Akwa' } } }).steps.map((s) => s.id), ['s1', 's5'], 'not asked twice');

  const open = (at) => matchFlow([{ ...flow, steps: [{ id: 's1', type: 'condition', rule: { test: 'hours', from: 8, to: 18, days: [1, 2, 3, 4, 5] }, yes: 'staff', no: 'ai' }] }], { text: 'devis', now: new Date(at) }).staff;
  assert.equal(open('2026-12-23T07:30:00Z'), true, '8:30 in Douala, a Wednesday');
  assert.equal(open('2026-12-23T17:00:00Z'), false, '18:00');
  assert.equal(open('2026-12-26T10:00:00Z'), false, 'Saturday');
});

test('chatbot: circles, long rows of messages and incomplete blocks are refused, naming the block', () => {
  const check = (...steps) => { const r = cleanFlow({ name: 'x', keywords: ['a'], steps }); return [r.error, r.step]; };
  const msg = (n, next) => ({ id: `s${n}`, text: 'x', next });
  assert.deepEqual(check(msg(1, 's2'), msg(2, 's1')), ['flow_too_long', 's1']);
  assert.deepEqual(check(msg(1, 's2'), msg(2, 's3'), msg(3, 's4'), msg(4, 's5'), msg(5)), [undefined, undefined]);
  assert.equal(check(msg(1, 's2'), msg(2, 's3'), msg(3, 's4'), msg(4, 's5'), msg(5, 's6'), msg(6))[0], 'flow_too_long');
  assert.deepEqual(check(msg(1), { id: 's2', type: 'question', text: 'Nom ?', next: 's1' }), ['flow_steps', 's2']);
  assert.deepEqual(check(msg(1), { id: 's2', type: 'condition', rule: { test: 'hours', from: 9, to: 9, days: [1] }, yes: 'ai', no: 'ai' }), ['flow_steps', 's2']);
  assert.equal(check({ id: 's1', type: 'question', text: 'Nom ?', save_as: 'Nom', next: 's1' })[0], undefined, 'it waits for the customer each time');
});

function pdfWith(text) {
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${text.length + 31}>>stream\nBT /F1 12 Tf 20 200 Td (${text}) Tj ET\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';
  const at = parts.map((p, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return pos; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

test('documents: PDF, Word, Excel and text files are read; hostile and unknown files are refused', async () => {
  assert.match(await extractText(pdfWith('Pension 150 000 FCFA'), 'pdf'), /Pension 150 000 FCFA/);
  const zip = (files) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
  const docx = zip({ 'word/document.xml': '<w:p><w:r><w:t>Horaires &amp; jours</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>Lundi</w:t></w:p></w:tc><w:tc><w:p><w:t>8h</w:t></w:p></w:tc></w:tr></w:tbl>' });
  assert.equal(documentKind(docx, 'a.docx'), 'docx');
  assert.match(await extractText(docx, 'docx'), /Horaires & jours\nLundi \| 8h/);
  assert.equal(await extractText(zip({ 'word/document.xml': '<w:t>Prix <scr<b>ipt x</w:t>: 5 &lt; 6 <script' }), 'docx'), 'Prix ipt x: 5 < 6 ');
  const xlsx = zip({
    'xl/sharedStrings.xml': '<sst><si><t>Ciment</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"/><c r="C1"><v>5200</v></c></row></sheetData>'
  });
  assert.equal(await extractText(xlsx, 'xlsx'), 'Ciment | 5200');
  assert.equal(await extractText(Buffer.from('Marché', 'latin1'), 'text'), 'Marché');
  await assert.rejects(extractText(Buffer.from('%PDF-1.4 broken'), 'pdf'));
  await assert.rejects(extractText(zip({ 'word/document.xml': ' '.repeat(31 * 1024 * 1024) }), 'docx'), /too large/);
  assert.equal(documentKind(docx, 'a.zip'), null);
  assert.equal(documentKind(Buffer.from([1, 0, 2]), 'a.txt'), null);
  const long = cleanText(`${'Phrase une. '.repeat(300)}\r\n\r\n\r\n\u200bFin`);
  const pieces = splitText(long);
  assert.ok(pieces.every((p) => p.length <= 900));
  assert.equal(pieces.join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' '));
});

test('events only go to the allowed hosts, over https', () => {
  const ok = 'https://connect.pabbly.com/workflow/sendwebhookdata/abc';
  assert.equal(allowedEventUrl(ok, ['pabbly.com']), ok);
  for (const u of ['http://connect.pabbly.com/x', 'https://pabbly.com.evil.net/x', 'https://evilpabbly.com/x', 'https://169.254.169.254/', 'https://a:b@connect.pabbly.com/x', 'https://connect.pabbly.com:8443/x', 'x', null]) {
    assert.equal(allowedEventUrl(u, ['pabbly.com']), null, String(u));
  }
});
