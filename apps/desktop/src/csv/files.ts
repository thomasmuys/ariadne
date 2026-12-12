import { MAX_CSV_CHARS } from '@ariadne/contracts';
import { basename, extname } from 'node:path';
import type { OpenedCsv } from './channels.ts';

/*
 * Reading and writing CSV files for databases (#914), apart from the
 * dialogs so it can be tested. A file is untrusted: its size is checked
 * before it is read.
 */

/** Most bytes read: the most characters an import takes, as UTF-8 at worst. */
export const MAX_CSV_BYTES = MAX_CSV_CHARS * 4;

export const TOO_BIG =
  'That file is too big to import: it can hold at most about 5 MB of text.';

/** A byte-order mark, so a spreadsheet reads the file as UTF-8. */
const BOM = '﻿';

/** Reads CSV file `path`; throws when it is too big. */
export async function readCsv(
  path: string,
  files: {
    size(path: string): Promise<number>;
    read(path: string): Promise<string>;
  },
): Promise<OpenedCsv> {
  if ((await files.size(path)) > MAX_CSV_BYTES) throw new Error(TOO_BIG);
  const text = await files.read(path);
  if (text.length > MAX_CSV_CHARS) throw new Error(TOO_BIG);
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
