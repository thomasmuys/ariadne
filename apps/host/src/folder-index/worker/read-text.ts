import type { LeftOutFiles } from '@ariadne/contracts';
import { lstat, open, realpath } from 'node:fs/promises';
import { timed } from '../../project-files/inside.ts';
import { isInside } from '../../projects.ts';

/** Largest file whose text is kept. */
export const MAX_TEXT_BYTES = 1024 * 1024;
/** How much of a file's start is looked at for a zero byte. */
const BINARY_CHECK_BYTES = 8 * 1024;

/** Why a file's text is not kept. */
export type LeftOutReason = keyof LeftOutFiles;

/** A file's size and modified time, and its text or why it has none. */
export type FileText = { size: number; mtime: number } & (
  { text: string } | { leftOut: LeftOutReason }
);

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Reads the text of a file inside the linked folder `realFolder` (links
 * followed): undefined when it is gone, not a plain file, or really lies
 * outside that folder, as through a folder replaced by a link after Git
 * listed it, or still being written. Reads no more than its size said, so
 * `MAX_TEXT_BYTES` holds even for a growing file. Every disk call is `timed`.
 */
export async function readText(
  path: string,
  realFolder: string,
): Promise<FileText | undefined> {
  const real = await timed(realpath(path), path).catch(() => undefined);
  if (real === undefined || real === realFolder || !isInside(real, realFolder))
    return undefined;
  const info = await timed(lstat(real), path).catch(() => undefined);
  if (!info?.isFile()) return undefined;
  const handle = await timed(open(real, 'r'), path).catch(() => undefined);
  if (!handle) return undefined;
  try {
    // Size and time from the open file, so they match what is read.
    const { size, mtimeMs: mtime } = await timed(handle.stat(), path);
    if (size > MAX_TEXT_BYTES) return { size, mtime, leftOut: 'tooLarge' };
    // One byte more than its size tells a file still being written.
    const buffer = Buffer.alloc(size + 1);
    const { bytesRead } = await timed(
      handle.read(buffer, 0, buffer.length, 0),
      path,
    );
    if (bytesRead > size) return undefined;
    const bytes = buffer.subarray(0, bytesRead);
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
