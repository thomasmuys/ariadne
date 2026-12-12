import type { WorkspaceDb } from '../db/index.ts';
import { termsOf, type Terms } from './near-words.ts';

/** The word indexes whose terms near-matching reads. */
export type SearchTable = 'page_search' | 'task_search';

/** Terms one step reads: a few milliseconds in a big workspace. */
const STEP_TERMS = 1000;

/**
 * How long, as a multiple of the last read, a list is kept after the
 * index changed before it is read again: a read that took 250 ms (150,000
 * terms) waits 5 s; one that took 1 ms, 20 ms. Searching while typing
 * then costs at most a twentieth of the host's time.
 */
const KEEP_FACTOR = 20;

/**
 * Reads shorter than this are done again after every change, so a word
 * just written is found with a typo in the next search.
 */
const CHEAP_READ_MS = 5;

/** How long after a failed read the next one waits. */
const RETRY_MS = 10_000;

/** Terms of digits alone: a number never matches near another. */
const NUMBER = /^\d+$/;

interface Read {
  terms: string[];
  docs: number[];
  /** The last term read; the next step reads the ones after it. */
  after: string;
  started: number;
}

/**
 * The terms of one word index, kept in memory for near-matching
 * (`nearTerms`). FTS5 lists them through an `fts5vocab` table, but reading
 * all of them takes about 250 ms at 150,000 terms, too slow for each
 * keystroke: the list is read in steps of `STEP_TERMS`, one inside the
 * search that asks (all of it in a small workspace), the rest in the
 * background, and read again once the workspace has changed and
 * `KEEP_FACTOR` times the last read has passed (at once after a read under
 * `CHEAP_READ_MS`). Until the first read is done there is no list;
 * during later reads the last one is used. A failed read is tried again
 * only after `RETRY_MS`, so it is logged once, not on every keystroke.
 */
export class TermList {
  #db: WorkspaceDb;
  #vocab: string;
  #table: SearchTable;
  #now: () => number;
  #list: Terms | undefined;
  #read: Read | undefined;
  /** `total_changes()` when the current list's read started. */
  #changes = -1;
  #readMs = 0;
  #readAt = -Infinity;
  #failedAt = -Infinity;

  constructor(
    db: WorkspaceDb,
    table: SearchTable,
    now: () => number = () => performance.now(),
  ) {
    this.#db = db;
    this.#table = table;
    this.#vocab = `${table}_terms`;
    this.#now = now;
  }

  /**
   * The list as last read in full, after starting a new read when the
   * workspace changed since; undefined until the first read is done.
   */
  current(): Terms | undefined {
    if (this.#read || !this.#stale()) return this.#list;
    try {
      this.#start();
      this.#step();
    } catch (error) {
      this.#failed(error);
    }
    return this.#list;
  }

  /** Search still works without near words; a search tries again later. */
  #failed(error: unknown): void {
    this.#read = undefined;
    this.#failedAt = this.#now();
    console.error('[search] reading the words of the index failed', error);
  }

  #stale(): boolean {
    if (this.#now() - this.#failedAt < RETRY_MS) return false;
    if (!this.#list) return true;
    const keepMs =
      this.#readMs < CHEAP_READ_MS ? 0 : this.#readMs * KEEP_FACTOR;
    if (this.#now() - this.#readAt < keepMs) return false;
    return this.#totalChanges() !== this.#changes;
  }

  #totalChanges(): number {
    const row = this.#db.$client
      .prepare('SELECT total_changes() AS n')
      .get() as { n: number };
    return row.n;
  }

  #start(): void {
    // A temporary table: it holds nothing and lives as long as the
    // connection, so it needs no migration.
    this.#db.$client.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS temp.${this.#vocab}
       USING fts5vocab(main, ${this.#table}, row)`,
    );
    this.#changes = this.#totalChanges();
    this.#read = { terms: [], docs: [], after: '', started: this.#now() };
  }

  /** Reads the next terms; finishes the read or schedules the next step. */
  #step(): void {
    const read = this.#read;
    if (!read) return;
    const rows = this.#db.$client
      .prepare(
        `SELECT term, doc FROM temp.${this.#vocab}
         WHERE term > ? ORDER BY term LIMIT ?`,
      )
      .raw()
      .all(read.after, STEP_TERMS) as [string, number][];
    for (const [term, doc] of rows) {
      if (NUMBER.test(term)) continue;
      read.terms.push(term);
      read.docs.push(doc);
    }
    const last = rows.at(-1);
    if (last && rows.length === STEP_TERMS) {
      read.after = last[0];
      setTimeout(() => this.#background(read), 0).unref();
      return;
    }
    this.#list = termsOf(read.terms, Uint32Array.from(read.docs));
    this.#read = undefined;
    this.#readAt = this.#now();
    this.#readMs = this.#readAt - read.started;
  }

  /** A step from the timer, unless the read was replaced or the database closed. */
  #background(read: Read): void {
    if (this.#read !== read || !this.#db.$client.open) return;
    try {
      this.#step();
    } catch (error) {
      this.#failed(error);
    }
  }
}
