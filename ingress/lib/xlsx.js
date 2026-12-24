import { Zip, ZipDeflate, strToU8 } from 'fflate';

export const MAX_SHEET_ROWS = 1_048_576; // Excel's limit
const MAX_CELL = 32_767;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** Text safe inside XML: characters XML forbids (customers can send them) are dropped, the rest is escaped. */
const escape = (value) => String(value).slice(0, MAX_CELL)
  .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Every cell is stored as text, so a message that starts with "=" is shown, never run as a formula.
const cell = (value) => (value == null || value === '' ? '<c/>' : `<c t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`);
const row = (values) => `<row>${values.map(cell).join('')}</row>`;

/**
 * Writes an Excel file with one sheet to a stream, a page of rows at a time, so a large export never sits in memory.
 * pages: async iterable of arrays of rows. Stops early when the reader has gone away.
 */
export async function writeXlsx(out, { sheet, columns, pages }) {
  let failed = null;
  const zip = new Zip((err, chunk, final) => {
    if (err) { failed = err; return; }
    if (out.destroyed) return;
    out.write(chunk);
    if (final) out.end();
  });
  const add = (name) => {
    const file = new ZipDeflate(name, { level: 6 });
    // "Sizes come after the data". fflate says so before each file but not in the list at the end of the archive, and
    // LibreOffice refuses an archive where the two disagree.
    file.flag |= 4;
    zip.add(file);
    return file;
  };
  const whole = (name, text) => add(name).push(strToU8(XML + text), true);

  whole('[Content_Types].xml', `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  whole('_rels/.rels', `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  whole('xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${escape(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  whole('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);

  const body = add('xl/worksheets/sheet1.xml');
  const widths = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('');
  body.push(strToU8(`${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${row(columns.map((c) => c.title))}`));
  for await (const rows of pages) {
    if (out.destroyed) return;
    body.push(strToU8(rows.map(row).join('')));
    if (failed) throw failed;
    if (out.writableNeedDrain) {
      await new Promise((resolve) => {
        const done = () => { out.off('drain', done); out.off('close', done); resolve(); };
        out.once('drain', done);
        out.once('close', done);
      });
    }
  }
  body.push(strToU8('</sheetData></worksheet>'), true);
  zip.end();
  if (failed) throw failed;
}
