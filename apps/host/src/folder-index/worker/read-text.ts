import type { LeftOutFiles } from '@ariadne/contracts';
import { lstat, open } from 'node:fs/promises';
import { timed } from '../../project-files/inside.ts';

/** Largest file whose text is kept. */
export const MAX_TEXT_BYTES = 1024 * 1024;
/** How much of a file's start is looked at for a zero byte, as Git does. */
const BINARY_CHECK_BYTES = 8000;

/** Why a file's text is not kept. */
export type LeftOutReason = keyof LeftOutFiles;

/** A file's size and modified time, and its text or why it has none. */
export type FileText = { size: number; mtime: number } & (
  { text: string } | { leftOut: LeftOutReason }
);

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Reads a file's text: undefined when it is gone or not a plain file (a
 * link could lead out of the linked folder). Every disk call is `timed`.
 */
export async function readText(path: string): Promise<FileText | undefined> {
  const info = await timed(lstat(path), path).catch(() => undefined);
  if (!info?.isFile()) return undefined;
  const handle = await timed(open(path, 'r'), path).catch(() => undefined);
  if (!handle) return undefined;
  try {
    // Size and time from the open file, so they match what is read.
    const { size, mtimeMs: mtime } = await timed(handle.stat(), path);
    if (size > MAX_TEXT_BYTES) return { size, mtime, leftOut: 'tooLarge' };
    const bytes = await timed(handle.readFile(), path);
    if (bytes.subarray(0, BINARY_CHECK_BYTES).includes(0))
      return { size, mtime, leftOut: 'binary' };
    try {
      return { size, mtime, text: utf8.decode(bytes) };
    } catch {
      return { size, mtime, leftOut: 'notText' };
    }
  } catch {
    return undefined;
  } finally {
    // A file that hung may never close; nothing waits on it.
    void handle.close().catch(() => {});
  }
}
