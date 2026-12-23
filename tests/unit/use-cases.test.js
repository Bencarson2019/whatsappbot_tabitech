// The public use cases: complete in both languages, and nothing WhatsApp forbids businesses to sell or ask for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USE_CASES } from '../../public/use-cases.js';

test('every use case has the same content in French and English', () => {
  assert.equal(new Set(USE_CASES.map((c) => c.id)).size, USE_CASES.length);
  for (const { id, icon, fr, en } of USE_CASES) {
    assert.match(id, /^[a-z-]+$/);
    assert.ok(icon, id);
    for (const key of ['name', 'line', 'who', 'team']) assert.ok(fr[key] && en[key], `${id}.${key}`);
    assert.equal(fr.bot.length, en.bot.length, id);
    assert.deepEqual(fr.chat.map(([kind]) => kind), en.chat.map(([kind]) => kind), id);
    // Each sample ends with the assistant handing over and a person replying.
    assert.deepEqual(fr.chat.slice(-3).map(([kind]) => kind), ['b', 'h', 's'], id);
    for (const [kind, text] of [...fr.chat, ...en.chat]) assert.ok(kind === 'h' || (/^[cvbs]$/.test(kind) && text), id);
  }
});

test('no use case mentions goods or requests that WhatsApp restricts', () => {
  const restricted = /alcool|alcohol|bière|\bbeer|\bvin\b|\bwine|whisky|liqueur|liquor|tabac|tobacco|cigar|médicament|medicine|pharmac|ordonnance|prescription|symptom|loan|\bprêts?\b|crédit|\bcredit|casino|\bparis sportifs|betting|gambl|\barmes?\b|weapon|card number|numéro de carte|account number|numéro de compte/i;
  for (const c of USE_CASES) for (const l of ['fr', 'en']) assert.doesNotMatch(JSON.stringify(c[l]), restricted, `${c.id} ${l}`);
});
