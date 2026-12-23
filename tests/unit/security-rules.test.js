// Source-level security rules (docs/security-rules.md). They fail the build when a change breaks one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const files = (dir, ext) => readdirSync(path.join(ROOT, dir), { recursive: true })
  .filter((f) => f.endsWith(ext)).map((f) => ({ name: `${dir}/${f}`, text: readFileSync(path.join(ROOT, dir, f), 'utf8') }));
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

const server = files('ingress', '.js');
const pages = files('public', '.html');
const browser = files('public', '.js');

const offenders = (list, re, strip = true) => list.filter((f) => re.test(strip ? code(f.text) : f.text)).map((f) => f.name);

test('browser code never stores credentials', () => {
  assert.ok(browser.length);
  assert.deepEqual(offenders(browser, /\b(localStorage|sessionStorage|indexedDB)\b|document\.cookie/), []);
});

test('pages work under the strict CSP: no inline scripts, styles or event handlers', () => {
  assert.ok(pages.length);
  assert.deepEqual(offenders(pages, /<script(?![^>]*\bsrc=)[^>]*>|<style\b|\sstyle\s*=|\son[a-z]+\s*=|javascript:/i, false), []);
  const csp = server.find((f) => f.name === 'ingress/server.js').text;
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
});

test('tenant context is only ever set for one transaction', () => {
  // The third argument of set_config must be true, or the client would stay set on a pooled connection.
  for (const f of server) {
    for (const [call] of code(f.text).matchAll(/set_config\([^)]*\)/g)) assert.match(call, /,\s*true\s*\)$/, `${f.name}: ${call}`);
  }
  assert.deepEqual(offenders(server, /\bSET\s+(SESSION\s+)?app\./i), []);
});

test('no JSON parser is installed for the whole app, so webhook routes keep the raw body', () => {
  assert.deepEqual(offenders(server, /app\.use\(\s*(express\.json|express\.urlencoded|bodyParser)/), []);
});

test('the WhatsApp webhook checks the signature before it answers, parses or queues anything', () => {
  const src = server.find((f) => f.name === 'ingress/server.js').text;
  const route = src.slice(src.indexOf("app.post('/webhooks/whatsapp'"));
  const check = route.indexOf('verifyMetaSignature(');
  assert.ok(check > 0);
  for (const step of ["res.status(200)", 'JSON.parse', 'enqueue(']) assert.ok(route.indexOf(step) > check, step);
  assert.match(src, /timingSafeEqual/);
});

test('TLS verification is never switched off', () => {
  assert.deepEqual(offenders(server, /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/), []);
});
