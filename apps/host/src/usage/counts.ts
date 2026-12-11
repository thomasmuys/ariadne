/*
 * Numbers and names other programs write about their own usage, read
 * into what Ariadne keeps: checked and capped, since they are untrusted.
 * Light on imports, since the log reader's worker thread loads it too.
 */

/** More than any turn could take: a number past it is not believed. */
export const MAX_COUNT = 1e12;
const MAX_MODEL_CHARS = 100;

/** A count from another program: a whole number from 0, or 0. */
export function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    return 0;
  return Math.min(Math.round(value), MAX_COUNT);
}

/** A model name from another program, one short line; null when none. */
export function modelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex -- control characters are what it strips
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return name ? name.slice(0, MAX_MODEL_CHARS) : null;
}
