import { parse } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';
import { dateToDay } from '@/lib/dates';
import { unguardCell } from '@/lib/csv';
import { normalizePhone } from '@/lib/phone';
import { UserError } from '../errors';

export const UPLOAD_LIMITS = {
  bytes: 5 * 1024 * 1024,
  rows: 20_000,
  columns: 60,
  cell: 10_000,
  /** An .xlsx is a zip. This stops a tiny file from unpacking into gigabytes. */
  unpackedBytes: 60 * 1024 * 1024,
} as const;

export type Table = {
  headers: string[];
  rows: string[][];
  /** The spreadsheet row each entry came from, so problems can be found in the file. */
  rowNumbers: number[];
};

const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLD_EXCEL = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

const startsWith = (bytes: Buffer, signature: Buffer) => bytes.subarray(0, signature.length).equals(signature);

/** Adds up the unpacked sizes listed in the zip's directory. */
function unpackedSize(zip: Buffer): number {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length) throw new UserError('This Excel file is damaged. Save it again and retry.');
  const entries = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  let total = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== 0x02014b50) return Infinity;
    total += zip.readUInt32LE(offset + 24);
    offset += 46 + zip.readUInt16LE(offset + 28) + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return total;
}

function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.includes(0)) throw new UserError('This is not a CSV or Excel file.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function readCsv(bytes: Buffer): string[][] {
  const text = decodeText(bytes).replace(/^\ufeff/, '');
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  const delimiter = [',', ';', '\t'].reduce((best, mark) =>
    firstLine.split(mark).length > firstLine.split(best).length ? mark : best,
  );
  try {
    return parse(text, {
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      to: UPLOAD_LIMITS.rows + 2,
    });
  } catch {
    throw new UserError('This CSV could not be read. Open it in Excel or Google Sheets, export it as CSV again and retry.');
  }
}

async function readExcel(bytes: Buffer): Promise<string[][]> {
  if (unpackedSize(bytes) > UPLOAD_LIMITS.unpackedBytes) {
    throw new UserError('This Excel file is too large once opened. Split it into smaller files.');
  }
  try {
    const rows = await readSheet(bytes);
    return rows.map((row) =>
      row.map((cell) => {
        if (cell === null || cell === undefined) return '';
        return cell instanceof Date ? dateToDay(cell) : String(cell);
      }),
    );
  } catch {
    throw new UserError('This Excel file could not be read. Save it as .xlsx or CSV again and retry.');
  }
}

/** Gives every column a name, even when the header cell is empty or repeated. */
function nameHeaders(cells: readonly string[], width: number): string[] {
  const used = new Map<string, number>();
  return Array.from({ length: width }, (_, index) => {
    const name = (cells[index] ?? '').trim().slice(0, 80) || `Column ${index + 1}`;
    const seen = (used.get(name) ?? 0) + 1;
    used.set(name, seen);
    return seen === 1 ? name : `${name} (${seen})`;
  });
}

/**
 * Reads an uploaded list. The file's contents decide its type, not its name.
 */
export async function parseTable(bytes: Buffer, options: { defaultCountry: string }): Promise<Table> {
  if (bytes.length === 0) throw new UserError('This file is empty.');
  if (bytes.length > UPLOAD_LIMITS.bytes) throw new UserError('Files can be up to 5 MB. Split this one and import the parts.');
  if (startsWith(bytes, OLD_EXCEL)) {
    throw new UserError('This is an old .xls file. Open it in Excel, save it as .xlsx or CSV, and retry.');
  }

  const raw = startsWith(bytes, ZIP) ? await readExcel(bytes) : readCsv(bytes);
  const cells = raw.map((row) => row.map((cell) => unguardCell(cell.trim()).slice(0, UPLOAD_LIMITS.cell)));
  const numbered = cells.map((row, index) => ({ row, number: index + 1 })).filter(({ row }) => row.some(Boolean));
  const first = numbered[0];
  if (!first) throw new UserError('This file has no rows.');

  const width = numbered.reduce((max, { row }) => Math.max(max, row.length), 0);
  if (width > UPLOAD_LIMITS.columns) throw new UserError(`This file has ${width} columns. The limit is ${UPLOAD_LIMITS.columns}.`);

  // A bare list of numbers has no header, and its first row is a customer too.
  const hasHeader = !first.row.some((cell) => normalizePhone(cell, options).ok);
  const body = hasHeader ? numbered.slice(1) : numbered;
  if (body.length === 0) throw new UserError('This file has column names but no rows.');
  if (body.length > UPLOAD_LIMITS.rows) {
    throw new UserError(`Import up to ${UPLOAD_LIMITS.rows.toLocaleString('en-US')} rows at a time. Split this file and import the parts.`);
  }

  return {
    headers: nameHeaders(hasHeader ? first.row : [], width),
    rows: body.map(({ row }) => Array.from({ length: width }, (_, index) => row[index] ?? '')),
    rowNumbers: body.map(({ number }) => number),
  };
}
