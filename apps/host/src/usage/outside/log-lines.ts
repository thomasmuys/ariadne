import { closeSync, openSync, readSync } from 'node:fs';

/*
 * Reads a log file's whole lines from where the last read ended, a part
 * at a time. A line still being written (no newline yet) waits for the
 * next read; a line longer than the cap is skipped and counted, never
 * held in memory whole.
 */

/** Longest line read: a model turn's line, even with a large tool call. */
const MAX_LINE_BYTES = 4 * 1024 * 1024;

const CHUNK_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;

export interface LogPart {
  /** Each whole line read, with its offset in the file. */
  lines: { text: string; at: number }[];
  /** Where the next read starts: the end of the last whole line. */
  end: number;
  /** Lines too long to read. */
  tooLong: number;
}

/**
 * The whole lines of `path` from `from`, stopping after about `budget`
 * bytes (at a line's end) or at the end of the file.
 */
export function readLogPart(
  path: string,
  {
    from,
    budget,
    maxLine = MAX_LINE_BYTES,
  }: { from: number; budget: number; maxLine?: number },
): LogPart {
  const fd = openSync(path, 'r');
  try {
    return readLines(fd, from, budget, maxLine);
  } finally {
    closeSync(fd);
  }
}

function readLines(
  fd: number,
  from: number,
  budget: number,
  maxLine: number,
): LogPart {
  const part: LogPart = { lines: [], end: from, tooLong: 0 };
  const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
  /** The start of the line being read, and its bytes so far. */
  let lineStart = from;
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  /** True while passing over a line that is too long. */
  let skipping = false;
  let position = from;
  while (position - from < budget || pendingBytes > 0 || skipping) {
    const read = readSync(fd, chunk, 0, CHUNK_BYTES, position);
    if (read === 0) break;
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(NEWLINE, start);
      if (newline === -1 || newline >= read) break;
      if (skipping || pendingBytes + newline - start > maxLine) {
        // Counted once it ends: one still being written is read again.
        part.tooLong += 1;
        skipping = false;
      } else {
        pending.push(chunk.subarray(start, newline));
        const text = Buffer.concat(pending).toString('utf8');
        part.lines.push({ text, at: lineStart });
      }
      pending = [];
      pendingBytes = 0;
      start = newline + 1;
      lineStart = position + start;
      part.end = lineStart;
    }
    if (!skipping && start < read) {
      // Copied: the chunk is read into again.
      pending.push(Buffer.from(chunk.subarray(start, read)));
      pendingBytes += read - start;
      if (pendingBytes > maxLine) {
        skipping = true;
        pending = [];
        pendingBytes = 0;
      }
    }
    position += read;
  }
  return part;
}
