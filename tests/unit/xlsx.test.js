import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { strFromU8, unzipSync } from 'fflate';
import { writeXlsx } from '../../ingress/lib/xlsx.js';

const columns = [{ title: 'Client', width: 20 }, { title: 'Message', width: 80 }];

test('a sheet keeps every page of rows as text, whatever customers typed', async () => {
  const out = new PassThrough({ highWaterMark: 64 }); // small, so the writer has to wait for the reader
  async function* pages() { yield [['Ama', '=HYPERLINK("http://x")'], [null, 'a & b <c>\u0000\u0008 \uD83D\uDE00 \uD83D']]; yield [['Paul', 'ligne 1\nligne 2']]; }
  const [file] = await Promise.all([buffer(out), writeXlsx(out, { sheet: 'Conversations', columns, pages: pages() })]);
  const files = unzipSync(file);
  assert.deepEqual(Object.keys(files), ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']);
  const flags = (signature, at) => { const i = file.indexOf(Buffer.from(signature, 'latin1')); return file.readUInt16LE(i + at); };
  assert.equal(flags('PK\x01\x02', 8), flags('PK\x03\x04', 6), 'LibreOffice refuses a file where these differ');
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.equal(sheet.match(/<row>/g).length, 4);
  assert.doesNotMatch(sheet, /<f>/);
  assert.ok(sheet.includes('=HYPERLINK(&quot;http://x&quot;)'));
  assert.ok(sheet.includes('a &amp; b &lt;c&gt; \u{1F600} </t>'));
  assert.ok(sheet.includes('ligne 1\nligne 2'));
});

test('writing stops when the reader has gone away', async () => {
  const out = new PassThrough();
  let asked = 0;
  async function* pages() { for (;;) { asked += 1; if (asked === 3) out.destroy(); yield [['a', 'b']]; } }
  await writeXlsx(out, { sheet: 's', columns, pages: pages() });
  assert.equal(asked, 3);
});
