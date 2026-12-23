import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createFailureLock, requireBearer } from '../../ingress/lib/security.js';

let lines;
beforeEach(() => {
  lines = [];
  mock.method(console, 'warn', (line) => lines.push(line));
});
afterEach(() => mock.restoreAll());

test('an IP is locked after too many failures and released when the lock ends', () => {
  let now = 0;
  const lock = createFailureLock({ maxFailures: 3, windowMs: 100, lockMs: 1000, now: () => now });
  assert.equal(lock.fail('a'), false);
  assert.equal(lock.fail('a'), false);
  assert.equal(lock.isLocked('a'), false);
  assert.equal(lock.fail('a'), true);
  assert.equal(lock.isLocked('a'), true);
  assert.equal(lock.isLocked('b'), false);
  now = 1000;
  assert.equal(lock.isLocked('a'), false);
});

test('old failures are forgotten, and memory use is bounded', () => {
  let now = 0;
  const lock = createFailureLock({ maxFailures: 2, windowMs: 100, maxEntries: 2, now: () => now });
  lock.fail('a');
  now = 101;
  assert.equal(lock.fail('a'), false);
  lock.fail('b');
  lock.fail('c'); // pushes out 'a'
  assert.equal(lock.fail('a'), false);
});

test('wrong admin tokens are logged without the token, then the IP is locked out', async (t) => {
  const app = express();
  const lock = createFailureLock({ maxFailures: 2 });
  app.get('/admin', requireBearer(() => 'right-token', { lock }), (_req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const call = async (token) => (await fetch(`http://127.0.0.1:${server.address().port}/admin?secret=1`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} })).status;

  assert.equal(await call(), 401);           // no token is not a guess
  assert.equal(lines.length, 0);
  assert.equal(await call('guess-one'), 401);
  assert.equal(await call('right-token'), 200); // success clears the count
  assert.equal(await call('guess-one'), 401);
  assert.equal(await call('guess-two'), 401);
  assert.equal(await call('right-token'), 429);

  assert.deepEqual(lines.map((l) => JSON.parse(l).security_event),
    ['admin_auth_failed', 'admin_auth_failed', 'admin_auth_failed', 'admin_auth_locked']);
  assert.equal(JSON.parse(lines[0]).path, '/admin');
  assert.doesNotMatch(lines.join('\n'), /guess|right-token|secret=/);
});
