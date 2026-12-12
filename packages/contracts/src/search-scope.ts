import { z } from 'zod';

/**
 * What a search can be narrowed to in the search palette (Ctrl+K):
 * pages, tasks, mail, calendar events, chat conversations, agent runs, lines in linked
 * files, tabs open in the browser, and sites from the browser's bookmarks
 * and history.
 */
export const SEARCH_KINDS = [
  'page',
  'task',
  'mail',
  'event',
  'chat',
  'run',
  'file',
  'tab',
  'web',
] as const;
export const SearchKind = z.enum(SEARCH_KINDS);
export type SearchKind = z.infer<typeof SearchKind>;

/** Most rows a search narrowed to one kind lists. */
export const MAX_NARROWED_HITS = 50;

/**
 * A time span a search keeps to: what last changed (a page, a task, a
 * conversation), arrived (mail), was visited or bookmarked (a site) at
 * `after` or later, and before `before`. Either end may be left open.
 */
export const SearchSpan = z.object({
  after: z.iso.datetime().optional(),
  before: z.iso.datetime().optional(),
});
export type SearchSpan = z.infer<typeof SearchSpan>;

/** Whether `span` narrows anything. */
export const hasSpan = (span: SearchSpan): boolean =>
  span.after !== undefined || span.before !== undefined;

/**
 * Whether the ISO time `at` falls in `span`. Times are compared as
 * instants, never as text: `…:00Z` sorts after `…:00.500Z` as text.
 */
export function inSpan(at: string, span: SearchSpan): boolean {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return !hasSpan(span);
  if (span.after !== undefined && time < Date.parse(span.after)) return false;
  return span.before === undefined || time < Date.parse(span.before);
}

/**
 * `span` with each end written the way the host stores times
 * (`toISOString`, milliseconds and `Z`), so SQL can compare stored times
 * with it as text.
 */
export function storedSpan(span: SearchSpan): SearchSpan {
  const stored = (at: string) => new Date(at).toISOString();
  return {
    ...(span.after === undefined ? {} : { after: stored(span.after) }),
    ...(span.before === undefined ? {} : { before: stored(span.before) }),
  };
}

/** Local midnight at the start of `day` (YYYY-MM-DD), as an ISO time. */
function dayStart(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toISOString();
}

/**
 * A span of whole local days (YYYY-MM-DD) as the instants a search
 * compares: from the start of `after`, up to the start of `before`.
 */
export function daySpan({
  after,
  before,
}: {
  after?: string | undefined;
  before?: string | undefined;
}): SearchSpan {
  return {
    ...(after === undefined ? {} : { after: dayStart(after) }),
    ...(before === undefined ? {} : { before: dayStart(before) }),
  };
}
