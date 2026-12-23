import { Worker } from 'node:worker_threads';
import { fold } from './words.js';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_CHARS = 200_000;
const CHUNK = 900;
const BUDGET = 6000; // characters given to the AI per reply, about 1,700 tokens: they are paid for on every reply

/** What a file is, from its first bytes. Null when its text cannot be read here. */
export function documentKind(buffer, name) {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buffer.subarray(0, 4).toString('hex') === '504b0304') return ['docx', 'xlsx'].includes(ext) ? ext : null;
  return ['txt', 'csv', 'md'].includes(ext) && !buffer.includes(0) ? 'text' : null;
}

/**
 * Text of a file. Runs in a worker thread with its own memory limit and a deadline, so a broken or hostile file
 * cannot freeze or crash the bot. Throws when the file cannot be read.
 */
export function extractText(buffer, kind, { timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = new Uint8Array(buffer); // a copy, so it can be handed over
    const worker = new Worker(new URL('./document-worker.js', import.meta.url), {
      workerData: { data, kind }, transferList: [data.buffer], env: {}, resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true, stderr: true
    });
    const end = (fn, value) => { clearTimeout(timer); worker.terminate(); fn(value); };
    const timer = setTimeout(() => end(reject, new Error('reading the file took too long')), timeoutMs);
    worker.once('message', (m) => (m.error ? end(reject, new Error(m.error)) : end(resolve, m.text)));
    worker.once('error', (err) => end(reject, err));
    worker.once('exit', () => end(reject, new Error('the file could not be read')));
  });
}

export const cleanText = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' '))
  .replace(/[ \u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Cuts text at paragraph, line or sentence ends into pieces of up to about 900 characters. */
export function splitText(text) {
  const out = [];
  let rest = text;
  while (rest.length > CHUNK) {
    const part = rest.slice(0, CHUNK);
    const at = [part.lastIndexOf('\n\n'), part.lastIndexOf('\n'), part.lastIndexOf('. ') + 1, part.lastIndexOf(' ')].find((i) => i > CHUNK / 2) ?? CHUNK;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Stores a document in pieces. Runs on a client already in tenant context. */
export async function saveDocument(client, tenantId, name, text) {
  const { rows: [doc] } = await client.query(
    'INSERT INTO wa_documents (tenant_id, name, chars) VALUES ($1::uuid, $2, $3) ON CONFLICT DO NOTHING RETURNING id', [tenantId, name, text.length]
  );
  if (!doc) return null;
  await client.query(
    `INSERT INTO wa_document_chunks (document_id, position, tenant_id, content, words)
     SELECT $2::uuid, p.n, $1::uuid, p.content,
            to_tsvector('french', wa_fold($4 || ' ' || p.content)) || to_tsvector('english', wa_fold($4 || ' ' || p.content))
     FROM unnest($3::text[]) WITH ORDINALITY AS p(content, n)`, [tenantId, doc.id, splitText(text), name]
  );
  return doc.id;
}

/**
 * The parts of the client's documents to give the AI for this question: everything when it is short, otherwise the
 * best matches. Returns text for the system prompt, or ''. Runs on a client already in tenant context.
 */
export async function findKnowledge(client, tenantId, question) {
  const docs = (await client.query('SELECT id, name, chars FROM wa_documents WHERE tenant_id = $1::uuid ORDER BY name', [tenantId])).rows;
  if (!docs.length) return '';
  const everything = docs.reduce((n, d) => n + d.chars, 0) <= BUDGET;
  const words = [...new Set(fold(question).match(/[a-z0-9]{2,}/g) ?? [])].slice(-40);
  let rows = [];
  if (everything) {
    rows = (await client.query('SELECT document_id, position, content FROM wa_document_chunks WHERE tenant_id = $1::uuid ORDER BY document_id, position', [tenantId])).rows;
  } else if (words.length) {
    rows = (await client.query(
      `SELECT k.document_id, k.position, k.content FROM wa_document_chunks k,
              (SELECT to_tsquery('french', $2) || to_tsquery('english', $2) AS q) s
       WHERE k.tenant_id = $1::uuid AND k.words @@ s.q ORDER BY ts_rank(k.words, s.q, 1) DESC LIMIT 12`, [tenantId, words.join(' | ')]
    )).rows;
  }
  const names = new Map(docs.map((d) => [d.id, d.name]));
  const parts = [];
  let room = BUDGET + CHUNK;
  for (const r of rows) {
    if (r.content.length > room) break;
    room -= r.content.length;
    parts.push(`<extract document=${JSON.stringify(names.get(r.document_id))}>\n${r.content}\n</extract>`);
  }
  return `The business gave you these documents: ${docs.map((d) => d.name).join('; ').slice(0, 1000)}.
Take prices, dates, hours and conditions only from its instructions above and from the extracts below, and translate them if needed. If the answer is in neither, do not guess: ask one short question if that can help, otherwise hand over to a person.
<documents>\n${parts.join('\n') || '(no extract matches this question)'}\n</documents>`;
}
