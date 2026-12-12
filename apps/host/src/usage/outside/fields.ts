import type { LogTurn } from './protocol.ts';

/*
 * What the readers of both tools' logs share: what a line can come to, and
 * how its time and ids are checked. Every log is untrusted text.
 */

/**
 * What one line of a log comes to: a turn, `'skip'` for a line that
 * should have said something and could not be read, or undefined for a
 * line with nothing to count.
 */
export type LineResult = LogTurn | 'skip' | undefined;

/** Longest id believed: tools' ids are UUIDs and short codes. */
const MAX_ID_CHARS = 200;

/** An id from a log, or null when it isn't one. */
export function idText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id === '' || id.length > MAX_ID_CHARS) return null;
  // eslint-disable-next-line no-control-regex -- ids never hold control characters
  return /[\u0000-\u001f\u007f]/.test(id) ? null : id;
}

/** Earliest time believed: before any of these tools existed. */
const EARLIEST = Date.UTC(2024, 0, 1);
/** How far ahead of now a time is believed: a clock a little off. */
const AHEAD_MS = 86_400_000;

/**
 * A line's time as `toISOString` writes it, which the usage sums cut into
 * quarters of an hour; undefined when it isn't a time.
 */
export function logTime(value: unknown, now = Date.now()): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms < EARLIEST || ms > now + AHEAD_MS)
    return undefined;
  return new Date(ms).toISOString();
}
