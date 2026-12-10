import {
  DiagnosticEntry,
  describeLogCall,
  matchesDiagnostic,
  MAX_DIAGNOSTIC_MESSAGE,
  redactDetails,
  redactText,
  splitSourceTag,
  type DiagnosticFilter,
  type DiagnosticKind,
  type DiagnosticLevel,
  type DiagnosticSource,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/** The log's folder inside the data folder. */
export const LOGS_FOLDER = 'logs';
/** The file entries go to; the one before it is `diagnostics.1.jsonl`. */
const FILE = 'diagnostics.jsonl';
const OLDER_FILE = 'diagnostics.1.jsonl';

const DAY_MS = 24 * 60 * 60_000;
/** How long entries are kept. */
export const KEEP_MS = 7 * DAY_MS;
/** How large the file grows before it becomes the older one. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Most entries kept in memory; the two files hold about this many. */
const MAX_ENTRIES = 10_000;
/** A line longer than this in the file is not read. */
const MAX_LINE = 64 * 1024;
/** Most entries one source may add a minute; a loop must not fill the log. */
const MAX_PER_MINUTE = 60;
/**
 * Most slow entries one source may add a minute, counted apart from its
 * other entries, so a busy minute never crowds out an error.
 */
const MAX_SLOW_PER_MINUTE = 20;
/** How long after a failed write the log tries the disk again. */
const RETRY_MS = 60_000;

/** An entry's kind, which may be left out or undefined. */
interface RawKind {
  kind?: DiagnosticKind | undefined;
}

/** An entry as a caller gives it, before redaction. */
export interface RawDiagnostic extends RawKind {
  level: DiagnosticLevel;
  source: DiagnosticSource;
  message: string;
  details?: Readonly<Record<string, string>> | undefined;
}

export interface DiagnosticsLogOptions {
  /** Ariadne's data folder; the log stays in memory without one. */
  folder?: string | undefined;
  now?: () => Date;
  maxFileBytes?: number;
}

/**
 * What went wrong, kept for a week: in memory for quick lists, and in
 * `<data folder>/logs/` so it survives a restart and a crash. Every entry is
 * redacted before it is kept or written. Writes are synchronous, so the
 * last entry before a crash is on disk.
 */
export class DiagnosticsLog {
  /** Oldest first. */
  #entries: DiagnosticEntry[] = [];
  readonly #folder: string | undefined;
  readonly #now: () => Date;
  readonly #maxFileBytes: number;
  #fileBytes = 0;
  /** When writing last failed (a full disk, a locked file); retried later. */
  #writeFailedAt: number | undefined;
  /** When entries older than a week last left the files. */
  #prunedAt: number;
  #minute = 0;
  #perSource = new Map<string, number>();

  constructor({ folder, now, maxFileBytes }: DiagnosticsLogOptions = {}) {
    this.#now = now ?? (() => new Date());
    this.#maxFileBytes = maxFileBytes ?? MAX_FILE_BYTES;
    this.#folder = folder && join(folder, LOGS_FOLDER);
    this.#prunedAt = this.#now().getTime();
    if (this.#folder) this.#load(this.#folder);
  }

  /** Keeps an entry from a client or a feature, redacted. */
  record(raw: RawDiagnostic): void {
    this.#add({
      level: raw.level,
      source: raw.source,
      message: redactText(raw.message, MAX_DIAGNOSTIC_MESSAGE),
      details: raw.details && redactDetails(raw.details),
      kind: raw.kind,
    });
  }

  /**
   * Keeps a log call (`console.warn('[backups] backup failed', error)`):
   * its tag is the source, or `source` when it has none.
   */
  logCall(
    level: DiagnosticLevel,
    values: readonly unknown[],
    source: DiagnosticSource,
  ): void {
    const { message, details } = describeLogCall(values);
    const { tag, rest } = splitSourceTag(message);
    this.#add({ level, source: tag ?? source, message: rest, details });
  }

  /** The entries that match, newest first, a page at a time. */
  list(
    filter: DiagnosticFilter & { after?: string | undefined; limit: number },
  ): { entries: DiagnosticEntry[]; more: boolean; sources: string[] } {
    const oldest = this.#now().getTime() - KEEP_MS;
    const entries: DiagnosticEntry[] = [];
    let skipping = filter.after !== undefined;
    let more = false;
    for (let index = this.#entries.length - 1; index >= 0; index--) {
      const entry = this.#entries[index];
      if (!entry || Date.parse(entry.at) < oldest) break;
      if (skipping) {
        skipping = entry.id !== filter.after;
        continue;
      }
      if (!matchesDiagnostic(entry, filter)) continue;
      if (entries.length === filter.limit) {
        more = true;
        break;
      }
      entries.push(entry);
    }
    const sources = [...new Set(this.#entries.map((e) => e.source))].sort();
    return { entries, more, sources };
  }

  #add(fields: Omit<DiagnosticEntry, 'id' | 'at' | 'kind'> & RawKind): void {
    const now = this.#now();
    if (!this.#allow(fields.source, fields.kind, now)) return;
    const entry: DiagnosticEntry = {
      id: randomUUID(),
      at: now.toISOString(),
      level: fields.level,
      source: fields.source,
      message: fields.message,
      ...(fields.details && Object.keys(fields.details).length > 0
        ? { details: fields.details }
        : {}),
      ...(fields.kind ? { kind: fields.kind } : {}),
    };
    this.#entries.push(entry);
    if (this.#entries.length > MAX_ENTRIES)
      this.#entries = this.#entries.slice(-MAX_ENTRIES);
    this.#write(entry);
  }

  /** Whether `source` may add another entry of `kind` this minute. */
  #allow(source: string, kind: DiagnosticKind | undefined, now: Date): boolean {
    const minute = Math.floor(now.getTime() / 60_000);
    if (minute !== this.#minute) {
      this.#minute = minute;
      this.#perSource.clear();
    }
    const key = kind ? `${source} ${kind}` : source;
    const count = (this.#perSource.get(key) ?? 0) + 1;
    this.#perSource.set(key, count);
    return count <= (kind === 'slow' ? MAX_SLOW_PER_MINUTE : MAX_PER_MINUTE);
  }

  #write(entry: DiagnosticEntry): void {
    const folder = this.#folder;
    const now = this.#now().getTime();
    if (!folder) return;
    if (this.#writeFailedAt !== undefined) {
      if (now - this.#writeFailedAt < RETRY_MS) return;
      // The entries kept meanwhile go to disk with the rewrite.
      this.#prunedAt = 0;
    }
    const line = `${JSON.stringify(entry)}\n`;
    const bytes = Buffer.byteLength(line);
    try {
      if (now - this.#prunedAt >= DAY_MS) {
        this.#rewrite(folder, now);
        this.#writeFailedAt = undefined;
        return;
      }
      if (this.#fileBytes + bytes > this.#maxFileBytes) {
        renameSync(join(folder, FILE), join(folder, OLDER_FILE));
        this.#fileBytes = 0;
      }
      appendFileSync(join(folder, FILE), line, { mode: 0o600 });
      this.#fileBytes += bytes;
    } catch {
      // Logging must never take the host down: a full disk or a locked file
      // leaves the log in memory for a while, and says so once.
      const first = this.#writeFailedAt === undefined;
      this.#writeFailedAt = now;
      if (!first) return;
      this.#entries.push({
        id: randomUUID(),
        at: this.#now().toISOString(),
        level: 'warning',
        source: 'host',
        message:
          'Could not write the diagnostics log to disk; new entries are kept in memory until it works again.',
      });
    }
  }

  /**
   * Once a day: drops entries older than a week from memory and writes the
   * rest as the one file, so a host that runs for weeks keeps no more.
   */
  #rewrite(folder: string, now: number): void {
    const oldest = now - KEEP_MS;
    this.#entries = this.#entries.filter((e) => Date.parse(e.at) >= oldest);
    const text = this.#entries.map((e) => `${JSON.stringify(e)}\n`).join('');
    const scratch = join(folder, `${FILE}.tmp`);
    writeFileSync(scratch, text, { mode: 0o600 });
    renameSync(scratch, join(folder, FILE));
    rmSync(join(folder, OLDER_FILE), { force: true });
    this.#fileBytes = Buffer.byteLength(text);
    this.#prunedAt = now;
  }

  /** Reads what the files hold, and removes files older than a week. */
  #load(folder: string): void {
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const oldest = this.#now().getTime() - KEEP_MS;
      for (const name of [OLDER_FILE, FILE]) {
        const path = join(folder, name);
        if (!existsSync(path)) continue;
        const stats = statSync(path);
        if (stats.mtimeMs < oldest) {
          unlinkSync(path);
          continue;
        }
        if (name === FILE) this.#fileBytes = stats.size;
        this.#entries.push(...readEntries(path, oldest));
      }
      this.#entries = this.#entries.slice(-MAX_ENTRIES);
    } catch {
      // An unreadable log starts empty; new entries still get written.
      this.#entries = [];
    }
  }
}

/** The entries of one file that can be read and are recent enough. */
function readEntries(path: string, oldest: number): DiagnosticEntry[] {
  const entries: DiagnosticEntry[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line || line.length > MAX_LINE) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue; // A line cut short by a crash.
    }
    const parsed = DiagnosticEntry.safeParse(value);
    if (parsed.success && Date.parse(parsed.data.at) >= oldest)
      entries.push(parsed.data);
  }
  return entries;
}

/**
 * Sends the process's console warnings and errors (and plain logs, as
 * info) to `log` as well, and an uncaught error before the process ends.
 * Lines keep going to the console. Returns what undoes it.
 */
export function captureConsole(
  log: DiagnosticsLog,
  source: DiagnosticSource,
  target: Pick<Console, 'error' | 'warn' | 'log'> = console,
): () => void {
  const levels = { error: 'error', warn: 'warning', log: 'info' } as const;
  const originals = { error: target.error, warn: target.warn, log: target.log };
  for (const method of ['error', 'warn', 'log'] as const) {
    target[method] = (...values: unknown[]) => {
      originals[method].apply(target, values);
      try {
        log.logCall(levels[method], values, source);
      } catch {
        // A value that throws when read stays on the console only.
      }
    };
  }
  const crashed = (error: unknown) =>
    log.logCall(
      'error',
      ['Ariadne stopped on an error it did not expect', error],
      source,
    );
  process.on('uncaughtExceptionMonitor', crashed);
  return () => {
    Object.assign(target, originals);
    process.off('uncaughtExceptionMonitor', crashed);
  };
}
