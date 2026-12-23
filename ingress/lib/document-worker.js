// Reads the text of one uploaded file. Started by extractText() in documents.js, in its own thread.
import { parentPort, workerData } from 'node:worker_threads';
import { strFromU8, unzipSync } from 'fflate';

const MAX_XML = 30 * 1024 * 1024; // unpacked: a small file can hide gigabytes
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// Keeps only what stands between tags, so a broken or nested tag can never end up in the text.
const plain = (xml) => Array.from(xml.matchAll(/(?:^|>)([^<>]*)/g), (m) => m[1]).join('').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
  if (name) return ENTITIES[name] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

function unzip(data, wanted) {
  let total = 0;
  const files = unzipSync(data, {
    filter: (f) => {
      if (!wanted.test(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_XML) throw new Error('the file is too large once unpacked');
      return true;
    }
  });
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

function docx(data) {
  const xml = unzip(data, /^word\/document\.xml$/)['word/document.xml'] ?? '';
  return plain(xml.replace(/<w:(tab|br)\b[^>]*>/g, ' ').replace(/<\/w:p>\s*<\/w:tc>/g, ' | ').replace(/<\/w:(p|tr)>/g, '\n'));
}

/** One line per row, cells separated by " | ". */
function xlsx(data) {
  const files = unzip(data, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
  const shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si\b[^>]*>(.*?)<\/si>/gs)].map((m) => plain(m[1].replace(/<rPh\b.*?<\/rPh>/gs, '')));
  return Object.keys(files).filter((n) => n.includes('worksheets/')).sort().map((name) =>
    [...files[name].matchAll(/<row\b[^>]*>(.*?)<\/row>/gs)].map((row) =>
      [...row[1].matchAll(/<c\b([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)].map(([, attrs, inner = '']) => {
        const value = plain(/<v\b[^>]*>(.*?)<\/v>/s.exec(inner)?.[1] ?? /<is\b[^>]*>(.*?)<\/is>/s.exec(inner)?.[1] ?? '');
        return /\bt="s"/.test(attrs) ? shared[Number(value)] ?? '' : value;
      }).filter(Boolean).join(' | ')).filter(Boolean).join('\n')).join('\n\n');
}

function text(data) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return new TextDecoder('windows-1252').decode(data); }
}

async function pdf(data) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const result = await extractText(await getDocumentProxy(data, { isEvalSupported: false }), { mergePages: false });
  return result.text.join('\n\n');
}

try {
  const read = { pdf, docx, xlsx, text }[workerData.kind];
  parentPort.postMessage({ text: await read(workerData.data) });
} catch (err) {
  parentPort.postMessage({ error: String(err?.message ?? err).slice(0, 200) });
}
