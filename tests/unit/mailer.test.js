import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMailerFromEnv } from '../../ingress/lib/mailer.js';

const ENV = { SMTP_HOST: 'smtp.test', SMTP_USER: 'noreply@tabitech.org', SMTP_PASSWORD: 'p', MAIL_FROM: 'WA Desk AI <noreply@tabitech.org>' };

test('mailer: off without SMTP_HOST, refuses a half-filled configuration', () => {
  assert.equal(createMailerFromEnv({}), null);
  assert.throws(() => createMailerFromEnv({ SMTP_HOST: 'smtp.test' }), /SMTP_USER/);
});

test('mailer: encrypted transport on both ports, code in the chosen language', async () => {
  const sent = [];
  const options = [];
  const createTransport = (o) => { options.push(o); return { sendMail: async (m) => { sent.push(m); } }; };
  await createMailerFromEnv(ENV, { createTransport }).sendResetCode('a@b.cm', '012345', 'fr');
  await createMailerFromEnv({ ...ENV, SMTP_PORT: '587' }, { createTransport }).sendResetCode('a@b.cm', '012345', 'en');
  assert.deepEqual(options.map((o) => [o.port, o.secure, o.requireTLS]), [[465, true, false], [587, false, true]]);
  assert.match(sent[0].text, /nouveau mot de passe est : 012345/);
  assert.match(sent[1].text, /new password is: 012345/);
  assert.equal(sent[0].to.address, 'a@b.cm');
});

test('mailer: a send failure is logged without the code and does not throw', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const mailer = createMailerFromEnv(ENV, { createTransport: () => ({ sendMail: async () => { throw new Error('535 auth failed'); } }) });
  assert.equal(await mailer.sendResetCode('a@b.cm', '987654', 'fr'), false);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map((c) => c.arguments)), /987654/);
});
