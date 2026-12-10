import { z } from 'zod';

/**
 * Diagnostics: what went wrong (and a few things that went right) in the
 * host, the app and its windows, kept for a week so the user and agents can
 * look back after something fails. Every entry is redacted before it is
 * stored (`redactDiagnostic`): secrets and personal text never reach it.
 */

/** How serious an entry is, most serious first. */
export const DIAGNOSTIC_LEVELS = ['error', 'warning', 'info'] as const;
export const DiagnosticLevel = z.enum(DIAGNOSTIC_LEVELS);
export type DiagnosticLevel = z.infer<typeof DiagnosticLevel>;

/**
 * Where an entry comes from: `host` and the host's own areas (`backups`,
 * `runs`, `mail`…), `app` for the desktop app's main process and `window`
 * for its windows.
 */
export const DiagnosticSource = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export type DiagnosticSource = z.infer<typeof DiagnosticSource>;

/**
 * What kind of entry it is, besides its level: `slow` marks something that
 * took longer than its budget (a host call, opening a view, a long frame).
 */
export const DIAGNOSTIC_KINDS = ['slow'] as const;
export const DiagnosticKind = z.enum(DIAGNOSTIC_KINDS);
export type DiagnosticKind = z.infer<typeof DiagnosticKind>;

/** The sources a client may write as: the app and its windows. */
export const CLIENT_DIAGNOSTIC_SOURCES = ['app', 'window'] as const;

/** Longest message an entry keeps, in characters. */
export const MAX_DIAGNOSTIC_MESSAGE = 1000;
/** Longest value of one detail, in characters (a stack trace fits). */
export const MAX_DIAGNOSTIC_VALUE = 2000;
/** Most details one entry keeps. */
export const MAX_DIAGNOSTIC_DETAILS = 30;
/** Most entries one list call returns. */
export const MAX_DIAGNOSTIC_PAGE = 200;
/** Longest text a diagnostics search looks for. */
export const MAX_DIAGNOSTIC_SEARCH = 200;

/** An entry's details: flat names (`error.message`) to text. */
export const DiagnosticDetails = z
  .record(z.string().min(1).max(80), z.string().max(MAX_DIAGNOSTIC_VALUE))
  .refine((details) => Object.keys(details).length <= MAX_DIAGNOSTIC_DETAILS, {
    error: `At most ${MAX_DIAGNOSTIC_DETAILS} details`,
  });
export type DiagnosticDetails = z.infer<typeof DiagnosticDetails>;

/** One thing that happened. */
export const DiagnosticEntry = z.object({
  id: z.string().min(1).max(64),
  at: z.iso.datetime(),
  level: DiagnosticLevel,
  source: DiagnosticSource,
  message: z.string().max(MAX_DIAGNOSTIC_MESSAGE),
  details: DiagnosticDetails.optional(),
  kind: DiagnosticKind.optional(),
});
export type DiagnosticEntry = z.infer<typeof DiagnosticEntry>;

/** Which entries a list asks for; every field narrows it. */
export const DiagnosticFilter = z.object({
  /** The least serious level to include: `warning` means warnings and errors. */
  level: DiagnosticLevel.optional(),
  source: DiagnosticSource.optional(),
  /** Only entries of this kind, such as `slow`. */
  kind: DiagnosticKind.optional(),
  /** Text the message, source or a detail contains, in any case. */
  search: z.string().max(MAX_DIAGNOSTIC_SEARCH).optional(),
  /** Only entries at or after this time. */
  since: z.iso.datetime().optional(),
});
export type DiagnosticFilter = z.infer<typeof DiagnosticFilter>;

/** Whether `level` is at least as serious as `least`. */
export function atLeast(level: DiagnosticLevel, least: DiagnosticLevel) {
  return DIAGNOSTIC_LEVELS.indexOf(level) <= DIAGNOSTIC_LEVELS.indexOf(least);
}

/** Whether an entry passes every field of `filter`. */
export function matchesDiagnostic(
  entry: DiagnosticEntry,
  filter: DiagnosticFilter,
): boolean {
  if (filter.level && !atLeast(entry.level, filter.level)) return false;
  if (filter.source && entry.source !== filter.source) return false;
  if (filter.kind && entry.kind !== filter.kind) return false;
  if (filter.since && Date.parse(entry.at) < Date.parse(filter.since))
    return false;
  const search = filter.search?.trim().toLowerCase();
  if (!search) return true;
  return [entry.message, entry.source, ...Object.values(entry.details ?? {})]
    .join('\n')
    .toLowerCase()
    .includes(search);
}

/**
 * One entry as plain text, for agents, copying and exporting: a line, then
 * each detail indented under it.
 */
export function diagnosticText(entry: DiagnosticEntry): string {
  const kind = entry.kind ? ` ${entry.kind}` : '';
  const head = `- ${entry.at} ${entry.level}${kind} [${entry.source}] ${entry.message}`;
  const details = Object.entries(entry.details ?? {}).map(
    ([name, value]) => `    ${name}: ${value.replaceAll('\n', '\n      ')}`,
  );
  return [head, ...details].join('\n');
}

export const DiagnosticMethods = {
  /** The entries that match, newest first, a page at a time. */
  'diagnostics.list': {
    params: DiagnosticFilter.extend({
      /** The last entry of the page before; the next page follows it. */
      after: z.string().min(1).max(64).optional(),
      limit: z.number().int().min(1).max(MAX_DIAGNOSTIC_PAGE).default(100),
    }).default({ limit: 100 }),
    result: z.object({
      entries: z.array(DiagnosticEntry),
      /** Whether older entries match too. */
      more: z.boolean(),
      /** Every source in the log, for the filter. */
      sources: z.array(DiagnosticSource),
    }),
  },
  /** Something the app or a window saw. The host redacts it before storing. */
  'diagnostics.record': {
    params: z.object({
      level: DiagnosticLevel,
      source: z.enum(CLIENT_DIAGNOSTIC_SOURCES),
      message: z.string().max(MAX_DIAGNOSTIC_MESSAGE * 4),
      details: z
        .record(z.string().min(1).max(80), z.string().max(8000))
        .refine((d) => Object.keys(d).length <= MAX_DIAGNOSTIC_DETAILS)
        .optional(),
      kind: DiagnosticKind.optional(),
    }),
    result: z.object({}),
  },
} as const;
