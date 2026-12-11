import {
  MAX_FILE_RESULTS,
  MAX_LINES_PER_FILE,
  MIN_TEXT_QUERY,
  type FolderIndexState,
  type TextHit,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import { NO_RULES, type SearchRules } from '../../project-files/left-out.ts';
import { mkdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { IndexedFolder, rmQuietly } from './indexed-folder.ts';
import { findLines } from './lines.ts';
import type {
  FolderIndexStatus,
  TextSearchResult,
  WorkerSettings,
} from './protocol.ts';
import { readText } from './read-text.ts';
import { watchNatively, type WatchFolder } from './watcher.ts';

/** Most candidate files one search reads from disk, per folder. */
const MAX_CANDIDATES = 500;
/** Candidate files read at once. */
const READ_AT_ONCE = 8;
/**
 * Longest one search reads candidates for: pieces that match many files
 * the query is not in must not keep the disk busy for every keystroke.
 */
const SEARCH_BUDGET_MS = 2000;

const NO_FILES_LEFT_OUT = { tooLarge: 0, binary: 0, notText: 0 };

/** The index file's name for a linked folder: one file per folder path. */
export function indexFileName(folder: string): string {
  return `${createHash('sha256').update(folder).digest('hex').slice(0, 32)}.sqlite`;
}

/**
 * Every linked folder's index, in the worker. Folders are read one at a
 * time, so a large first read never makes the disk serve two.
 */
export class FolderIndexes {
  readonly #settings: WorkerSettings;
  readonly #now: () => number;
  readonly #watch: WatchFolder | undefined;
  readonly #folders = new Map<string, IndexedFolder>();
  /** Checks wait for each other here, the first ones for `holdMs` too. */
  #turn: Promise<void>;
  /** The last change to the set of folders, which `settled` waits for. */
  #tracking: Promise<void> = Promise.resolve();
  /** Folders waiting for their turn. */
  readonly #queued = new Set<IndexedFolder>();
  #closed = false;

  constructor(
    settings: WorkerSettings,
    options: { now?: () => number; watch?: WatchFolder } = {},
  ) {
    this.#settings = settings;
    this.#now = options.now ?? Date.now;
    this.#turn =
      settings.holdMs > 0
        ? sleep(settings.holdMs, undefined, { ref: false })
        : Promise.resolve();
    this.#watch = settings.watch ? (options.watch ?? watchNatively) : undefined;
  }

  /**
   * Starts reading new folders, deletes the indexes of unlinked ones, and
   * gives each folder its rules (none when missing).
   */
  track(
    folders: readonly string[],
    rules: ReadonlyMap<string, SearchRules> = new Map(),
  ): Promise<void> {
    const tracked = this.#tracking.then(() => this.#track(folders, rules));
    // A failure must not hold back the changes queued after it.
    this.#tracking = tracked.catch(() => {});
    return tracked;
  }

  async #track(
    folders: readonly string[],
    rules: ReadonlyMap<string, SearchRules>,
  ): Promise<void> {
    if (this.#closed) return;
    const wanted = new Set(folders);
    const dropped = [...this.#folders.values()].filter(
      (indexed) => !wanted.has(indexed.folder),
    );
    for (const indexed of dropped) this.#folders.delete(indexed.folder);
    if (this.#settings.folder && wanted.size > 0)
      mkdirSync(this.#settings.folder, { recursive: true });
    for (const folder of wanted) {
      const own = rules.get(folder) ?? NO_RULES;
      const indexed = this.#folders.get(folder);
      if (indexed) indexed.setRules(own);
      else this.#add(folder, own);
    }
    await Promise.all(
      dropped.map((indexed) => indexed.close({ deleteFile: true })),
    );
    await this.#deleteLeftovers();
  }

  /** Starts keeping the index of `folder`, read in its turn. */
  #add(folder: string, rules: SearchRules): void {
    const indexed = new IndexedFolder({
      folder,
      rules,
      file: this.#settings.folder
        ? join(this.#settings.folder, indexFileName(folder))
        : ':memory:',
      pauseMs: this.#settings.pauseMs,
      now: this.#now,
      watch: this.#watch,
      quietMs: this.#settings.quietMs,
      freshMs: this.#settings.freshMs,
      requestCheck: () => {
        this.#check(indexed);
      },
    });
    this.#folders.set(folder, indexed);
    this.#check(indexed);
  }

  /**
   * Deletes the index of a tracked folder and reads the folder again from
   * the start; a folder not tracked is left alone.
   */
  readAgain(folder: string): Promise<void> {
    const again = this.#tracking.then(async () => {
      const indexed = this.#folders.get(folder);
      if (!indexed || this.#closed) return;
      this.#folders.delete(folder);
      await indexed.close({ deleteFile: true });
      if (!this.#isClosed()) this.#add(folder, indexed.rules);
    });
    // A failure must not hold back the changes queued after it.
    this.#tracking = again.catch(() => {});
    return again;
  }

  /**
   * Read through a call: it changes while a request awaits the disk, which
   * TypeScript's narrowing of the field can't see.
   */
  #isClosed(): boolean {
    return this.#closed;
  }

  /** Each folder's state and the space its index takes, in order. */
  async status(folders: readonly string[]): Promise<FolderIndexStatus[]> {
    await this.#tracking;
    return Promise.all(
      folders.map(async (folder) => ({
        state: this.#stateOf(folder),
        bytes: (await this.#folders.get(folder)?.diskBytes()) ?? 0,
      })),
    );
  }

  /** Index files of folders no project links any more, from an earlier run. */
  async #deleteLeftovers(): Promise<void> {
    const { folder } = this.#settings;
    if (!folder || this.#closed) return;
    if (this.#folders.size === 0) {
      // Nothing linked: no folder left behind either.
      await rm(folder, { recursive: true, force: true }).catch(() => {});
      return;
    }
    const kept = new Set(
      [...this.#folders.keys()].map((linked) => indexFileName(linked)),
    );
    const names = await readdir(folder).catch(() => []);
    const stale = names.filter(
      (name) => !kept.has(name.replace(/-(wal|shm)$/, '')),
    );
    await Promise.all(stale.map((name) => rmQuietly(join(folder, name))));
  }

  /** Queues a check of one folder behind the others. */
  #check(indexed: IndexedFolder): void {
    if (this.#queued.has(indexed)) return;
    this.#queued.add(indexed);
    this.#turn = this.#turn.then(async () => {
      this.#queued.delete(indexed);
      if (this.#folders.get(indexed.folder) === indexed) await indexed.check();
    });
  }

  /** Resolves once no folder is being read. */
  async settled(): Promise<void> {
    await this.#tracking;
    let turn: Promise<void> | undefined;
    while (turn !== this.#turn) {
      turn = this.#turn;
      await turn;
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    const folders = [...this.#folders.values()];
    this.#folders.clear();
    await Promise.all(folders.map((f) => f.close({ deleteFile: false })));
  }

  #stateOf(folder: string): FolderIndexState {
    const indexed = this.#folders.get(folder);
    if (!indexed)
      return {
        folder,
        state: 'reading',
        read: 0,
        total: 0,
        leftOut: NO_FILES_LEFT_OUT,
      };
    return indexed.state();
  }

  /**
   * Lines inside the files of `folders` that hold `query`. Folders that are
   * stale (see `IndexedFolder.isStale`) are checked again meanwhile; the
   * answer never waits for that, and every line is read from disk now, so
   * a stale index can only cost a hit, never show one the file lost.
   */
  async search(
    folders: readonly string[],
    query: string,
  ): Promise<TextSearchResult> {
    const wanted = query.trim();
    const indexed = folders.flatMap((folder) => {
      const found = this.#folders.get(folder);
      return found ? [found] : [];
    });
    for (const each of indexed) {
      if (each.isStale(this.#settings.freshMs)) this.#check(each);
    }
    const states = folders.map((folder) => this.#stateOf(folder));
    if ([...wanted].length < MIN_TEXT_QUERY)
      return { hits: [], truncated: false, folders: states };
    const found = await findHits(indexed, wanted);
    return { ...found, folders: states };
  }
}

/** A file that may hold the query, in one of the searched folders. */
interface Candidate {
  folder: string;
  path: string;
  within: string;
  realFolder: string;
}

/** The lines of one candidate file that really hold the query. */
async function linesIn(
  candidate: Candidate,
  query: string,
): Promise<{ hits: TextHit[]; more: boolean }> {
  const file = await readText(candidate.path, candidate.realFolder);
  if (!file || !('text' in file)) return { hits: [], more: false };
  const { lines, more } = findLines(file.text, query, MAX_LINES_PER_FILE);
  const { folder, within } = candidate;
  const path = join(folder, ...within.split('/'));
  return {
    hits: lines.map((line) => ({ path, folder, within, ...line })),
    more,
  };
}

/** Reads candidate files from disk in order, until enough lines are found. */
async function findHits(
  folders: readonly IndexedFolder[],
  query: string,
): Promise<{ hits: TextHit[]; truncated: boolean }> {
  const candidates: Candidate[] = [];
  let truncated = false;
  for (const indexed of folders) {
    const found = await indexed.candidates(query, MAX_CANDIDATES + 1);
    if (found.length > MAX_CANDIDATES) truncated = true;
    for (const each of found.slice(0, MAX_CANDIDATES))
      candidates.push({ folder: indexed.folder, ...each });
  }
  // Shortest paths first across folders, as within each.
  candidates.sort(
    (a, b) =>
      a.within.length - b.within.length || a.within.localeCompare(b.within),
  );
  const hits: TextHit[] = [];
  const until = performance.now() + SEARCH_BUDGET_MS;
  let at = 0;
  while (
    at < candidates.length &&
    hits.length < MAX_FILE_RESULTS &&
    performance.now() < until
  ) {
    const batch = candidates.slice(at, at + READ_AT_ONCE);
    at += batch.length;
    for (const found of await Promise.all(
      batch.map((candidate) => linesIn(candidate, query)),
    )) {
      hits.push(...found.hits);
      if (found.more) truncated = true;
    }
  }
  return {
    hits: hits.slice(0, MAX_FILE_RESULTS),
    truncated:
      truncated || hits.length > MAX_FILE_RESULTS || at < candidates.length,
  };
}
