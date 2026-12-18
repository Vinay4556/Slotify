/**
 * Reads an uploaded CSV or Excel file into sheets of text cells.
 * Checks: size limit, file type by extension AND content (an .xlsx is a zip container; a CSV is text).
 * Nothing is interpreted here: no mapping, no meaning. That happens in later steps.
 */
import * as XLSX from 'xlsx';
import { HttpError } from '../http/errors.js';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 2000;
export const MAX_COLUMNS = 60;

export interface Sheet { name: string; rows: string[][] }

/** RFC 4180 style CSV: quoted fields, doubled quotes, commas, semicolons or tabs, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else { quoted = false; }
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (quoted) throw new HttpError(422, 'CSV_UNCLOSED_QUOTE', 'A quoted cell is never closed in the CSV file');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

function detectDelimiter(src: string): string {
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const candidates: Array<[string, number]> = [[',', 0], [';', 0], ['\t', 0]];
  for (const c of firstLine) {
    const hit = candidates.find(x => x[0] === c);
    if (hit) hit[1]++;
  }
  candidates.sort((a, b) => b[1] - a[1]);
  return candidates[0][1] > 0 ? candidates[0][0] : ',';
}

function checkedRows(rows: string[][]): string[][] {
  if (rows.length > MAX_ROWS) throw new HttpError(422, 'TOO_MANY_ROWS', `A sheet may have at most ${MAX_ROWS} rows`);
  for (const r of rows) if (r.length > MAX_COLUMNS) throw new HttpError(422, 'TOO_MANY_COLUMNS', `A sheet may have at most ${MAX_COLUMNS} columns`);
  return rows.map(r => r.map(c => String(c ?? '').trim()));
}

function readXlsx(bytes: Buffer): Sheet[] {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: 'buffer', cellDates: true });
  } catch {
    throw new HttpError(422, 'BAD_FILE', 'The Excel file could not be read');
  }
  const sheets: Sheet[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: '', raw: false, dateNF: 'yyyy-mm-dd' });
    const rows = grid.map(r => (r as unknown[]).map(v => (v == null ? '' : String(v))));
    if (rows.length) sheets.push({ name, rows: checkedRows(rows) });
  }
  if (!sheets.length) throw new HttpError(422, 'NO_DATA', 'The workbook has no data');
  return sheets;
}

export async function readUpload(filename: string, bytes: Buffer): Promise<Sheet[]> {
  if (bytes.length === 0) throw new HttpError(422, 'EMPTY_FILE', 'The file is empty');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new HttpError(413, 'FILE_TOO_LARGE', `Files must be ${MAX_UPLOAD_BYTES / 1048576} MB or smaller`);
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": .xlsx is a zip package
  if (ext === 'xlsx') {
    if (!isZip) throw new HttpError(422, 'BAD_FILE', 'The file name says .xlsx but the content is not an Excel file');
    return readXlsx(bytes);
  }
  if (ext === 'csv') {
    if (isZip) throw new HttpError(422, 'BAD_FILE', 'The file name says .csv but the content is an Excel file');
    const text = bytes.toString('utf8');
    if (text.includes('\u0000')) throw new HttpError(422, 'BAD_FILE', 'The file is not plain text');
    return [{ name: 'Sheet1', rows: checkedRows(parseCsv(text)) }];
  }
  throw new HttpError(422, 'UNSUPPORTED_TYPE', 'Upload a .csv or .xlsx file');
}
