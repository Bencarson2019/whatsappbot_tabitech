import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderText, parseOrder, paymentText } from '../../ingress/lib/orders.js';
import { parseWebhookPayload } from '../../ingress/pipeline.js';

const item = { product_retailer_id: 'A1', quantity: 2, item_price: 1500, currency: 'XAF' };

test('an order is totalled; a doubtful one is left as an ordinary message', () => {
  const order = parseOrder({ catalog_id: '1', product_items: [item, { ...item, product_retailer_id: 'B2', quantity: 1 }] });
  assert.equal(order.amount, 4500);
  assert.match(orderText(order), /^\[order\]\n2 × A1 : 3 000 FCFA\n1 × B2 : 1 500 FCFA\nTotal : 4 500 FCFA$/);
  for (const bad of [{ quantity: 0 }, { quantity: 1.5 }, { item_price: -1 }, { item_price: 'x' }, { currency: 'USD' }]) {
    assert.equal(parseOrder({ product_items: [item, { ...item, ...bad }] }), null, JSON.stringify(bad));
  }
  assert.equal(parseOrder({ product_items: [] }), null);
  const { messages: [evt] } = parseWebhookPayload({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'p' }, messages: [{ from: '237', id: 'w', type: 'order', order: {} }] } }] }] });
  assert.equal(evt.kind, 'other');
});

test('the answer to an order says how to pay, in French and English', () => {
  const order = { number: 7, amount: 500, currency: 'XAF', items: [] };
  assert.match(paymentText(order, { url: 'https://pay.example/x' }), /Payez ici \/ Pay here:\nhttps:\/\/pay\.example\/x/);
  assert.match(paymentText(order, { instructions: 'MoMo 1' }), /To pay:\nMoMo 1/);
  assert.match(paymentText(order, { fromCatalogue: true }), /received your order[\s\S]*team will tell you/);
});

test('only an ad is taken as where a customer came from', () => {
  const read = (referral) => parseWebhookPayload({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'p' }, messages: [{ from: '237', id: 'w', type: 'text', text: { body: 'hi' }, referral }] } }] }] }).messages[0].ad;
  assert.deepEqual(read({ source_type: 'ad', source_id: '9', source_url: 'javascript:alert(1)' }), { id: '9', headline: null, url: null });
  assert.equal(read({ source_type: 'post', source_id: '9' }), undefined);
});
