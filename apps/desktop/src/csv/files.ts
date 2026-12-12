import { MAX_CSV_BYTES, MAX_CSV_CHARS } from '@ariadne/contracts';
import { basename, extname } from 'node:path';
import type { OpenedCsv } from './channels.ts';

/*
 * Reading and writing CSV files for databases (#914), apart from the
 * dialogs so it can be tested. A file is untrusted: its size is checked
 * before it is read.
 */

export const TOO_BIG =
  'That file is too big to import: it can hold at most about 4 MB of text.';

/** A byte-order mark, so a spreadsheet reads the file as UTF-8. */
const BOM = '\uFEFF';

/**
 * A file's bytes as text: UTF-16 when it starts with its byte-order mark
 * (Excel's Unicode Text), else UTF-8, else Windows-1252 (Excel's own CSV
 * on Windows), so accents survive either way.
 */
export function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8: the older Windows encoding most spreadsheets used.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Reads CSV file `path`; throws when it is too big to send to the host. */
export async function readCsv(
  path: string,
  files: {
    size(path: string): Promise<number>;
    read(path: string): Promise<Uint8Array>;
  },
): Promise<OpenedCsv> {
  // UTF-16 takes twice the bytes of the text it holds.
  if ((await files.size(path)) > 2 * MAX_CSV_BYTES) throw new Error(TOO_BIG);
  const text = decodeCsv(await files.read(path));
  if (Buffer.byteLength(text, 'utf8') > MAX_CSV_BYTES) throw new Error(TOO_BIG);
  return { name: basename(path, extname(path)), text };
}

/** What a renderer asked to save, checked; throws when it isn't one. */
export function savedCsv(raw: unknown): { fileName: string; text: string } {
  const { fileName, text } = (raw ?? {}) as Record<string, unknown>;
  if (
    typeof fileName !== 'string' ||
    fileName.length > 200 ||
    typeof text !== 'string' ||
    text.length > 50 * MAX_CSV_CHARS
  ) {
    throw new Error('Nothing to save');
  }
  return { fileName: basename(fileName), text: BOM + text };
}
