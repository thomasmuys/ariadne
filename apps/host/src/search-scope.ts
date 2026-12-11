import { storedSpan, type SearchSpan } from '@ariadne/contracts';
import { z } from 'zod';

/** Where a search over pages or tasks looks, and how many it may return. */
export interface SearchScope extends SearchSpan {
  limit: number;
  /** Only this project's items; undefined searches them all. */
  projectId?: string | undefined;
}

/**
 * SQL terms, each starting with `AND`, that keep rows to `scope`'s
 * project (in `project`) and span (on `changed`, stored by `toISOString`),
 * with the values for their `?`s. Without a project, rows of archived
 * projects are left out. Column names come from code, never input.
 */
export function scopeTerms(
  scope: Omit<SearchScope, 'limit'>,
  { project, changed }: { project?: string; changed: string },
): { sql: string; args: string[] } {
  const terms: string[] = [];
  const args: string[] = [];
  if (project !== undefined && scope.projectId !== undefined) {
    terms.push(`AND ${project} = ?`);
    args.push(scope.projectId);
  } else if (project !== undefined) {
    terms.push(
      `AND (${project} IS NULL OR ${project} NOT IN (SELECT id FROM projects WHERE archived_at IS NOT NULL))`,
    );
  }
  const span = storedSpan(scope);
  if (span.after !== undefined) {
    terms.push(`AND ${changed} >= ?`);
    args.push(span.after);
  }
  if (span.before !== undefined) {
    terms.push(`AND ${changed} < ?`);
    args.push(span.before);
  }
  return { sql: terms.join(' '), args };
}

/** The agents' way to give a span: whole days, in the user's time zone. */
export const DaySpanInput = {
  after: z.iso
    .date()
    .optional()
    .describe('Only what last changed on this day (YYYY-MM-DD) or later.'),
  before: z.iso
    .date()
    .optional()
    .describe('Only what last changed before this day (YYYY-MM-DD).'),
};
