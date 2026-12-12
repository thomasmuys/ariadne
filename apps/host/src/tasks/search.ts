import {
  MATCH_END,
  MATCH_START,
  type TaskSearchHit,
  type TaskStatus,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery, stateText } from '../search.ts';
import { scopeTerms, type SearchScope } from '../search-scope.ts';
import { rankedAfter, widerQuery } from '../search-terms/near-words.ts';
import { TermList } from '../search-terms/term-list.ts';

/** Where a task search looks: a project, a span, and how many to return. */
export type TaskSearchScope = SearchScope;

interface HitRow {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  /** The title with its matches marked, for hits found by words. */
  marked?: string;
}

const toHit = ({
  id,
  number,
  title,
  status,
  marked,
}: HitRow): TaskSearchHit => ({
  id,
  key: `T-${number}`,
  title,
  status,
  ...(marked?.includes(MATCH_START) ? { titleMatch: marked } : {}),
});

/**
 * Stores what search reads of a task. Its row has the task's number as
 * rowid (0071), found at once; by `task_id`, which FTS5 can't index, every
 * row would be read.
 */
export const WRITE_BODY = `UPDATE task_search SET body = ?
  WHERE rowid = (SELECT number FROM tasks WHERE id = ?)`;

/**
 * Changed descriptions a search reads into the index before it looks:
 * enough for the ones just edited. A larger backlog (every description
 * after migration 0053, or a workspace filled by an import) is read by
 * `catchUp` in the background, so no search holds the host for seconds.
 */
const SEARCH_READS = 10;

/** Descriptions `catchUp` reads per step, a few milliseconds' work. */
const CATCH_UP_STEP = 10;

/** Waits a moment between `catchUp`'s steps, letting other calls run. */
const pauseBriefly = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 5));

/**
 * Word search over task titles, descriptions and comments, kept in the
 * `task_search` table, so a search reads a few rows instead of every task.
 * Triggers keep titles in step; a description and the comments are read
 * into the index before the next search after either changes (the triggers
 * list the task in `task_search_stale`).
 */
export class TaskSearch {
  #db: WorkspaceDb;
  #terms: TermList;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#terms = new TermList(db, 'task_search');
  }

  /**
   * Up to `limit` tasks: the one whose key `input` is (`T-3`, `t3`), then
   * those with every typed word starting a word of their title or
   * description, open ones before done ones, title matches before matches
   * in the description alone, most recently changed (then made) first;
   * then, when those are fewer than `limit`, tasks with the words inside
   * other words or with one typo (`nearTerms`), in the same order. All
   * kept to `scope`'s project and span; with no words, the most recently
   * changed tasks in scope, open ones first. Writes first: it
   * reads the descriptions changed last into the index.
   */
  search(input: string, scope: SearchScope): TaskSearchHit[] {
    const { limit } = scope;
    const sqlite = this.#db.$client;
    const terms = scopeTerms(scope, {
      project: 'project_id',
      changed: 'updated_at',
    });
    if (!input.trim()) {
      const recent = sqlite
        .prepare(
          `SELECT id, number, title, status FROM tasks WHERE 1 = 1 ${terms.sql}
           ORDER BY status = 'done', updated_at DESC, number DESC LIMIT ?`,
        )
        .all(...terms.args, limit) as HitRow[];
      return recent.map(toHit);
    }
    this.#readStale(SEARCH_READS);
    const keyed = /^t-?(\d{1,15})$/i.exec(input.trim());
    const byKey = keyed
      ? (sqlite
          .prepare(
            `SELECT id, number, title, status FROM tasks
             WHERE number = ? ${terms.sql}`,
          )
          .get(Number(keyed[1]), ...terms.args) as HitRow | undefined)
      : undefined;
    // A typed key finds tasks that mention it (`Fix T-3`), not any task
    // with words starting with `t` and `3`.
    const query = keyed ? `"t ${Number(keyed[1])}"` : matchQuery(input);
    const rest = byKey ? limit - 1 : limit;
    const matching = (words: string, most: number) =>
      this.#matching(words, byKey?.id ?? null, scope, most);
    const exact = query && rest > 0 ? matching(query, rest) : [];
    const wider =
      keyed || exact.length >= rest
        ? undefined
        : widerQuery(input, this.#terms.current());
    // The wider query finds the exact hits too, wherever they rank.
    const byWords = wider
      ? rankedAfter(exact, matching(wider, rest + exact.length), rest)
      : exact;
    return [...(byKey ? [byKey] : []), ...byWords].map(toHit);
  }

  /**
   * Up to `limit` tasks but `skip` matching the FTS5 `query`, open ones
   * first, title matches before the rest, most recently changed first.
   */
  #matching(
    query: string,
    skip: string | null,
    scope: SearchScope,
    limit: number,
  ): HitRow[] {
    const inScope = scopeTerms(scope, {
      project: 't.project_id',
      changed: 't.updated_at',
    });
    // Title matches are the rows the query's words find in the title, read
    // once as a set: `bm25` with only the title weighed tells the same but
    // reads each match's word counts, which made a broad search (`spoo`
    // among 10,000 tasks) a fifth slower.
    return this.#db.$client
      .prepare(
        `SELECT t.id, t.number, t.title, t.status,
           highlight(task_search, 1, ?, ?) AS marked
         FROM task_search s JOIN tasks t ON t.number = s.rowid
         WHERE task_search MATCH ? AND t.id IS NOT ? ${inScope.sql}
         ORDER BY t.status = 'done',
           s.rowid NOT IN (SELECT rowid FROM task_search WHERE task_search MATCH ?),
           t.updated_at DESC, t.number DESC
         LIMIT ?`,
      )
      .all(
        MATCH_START,
        MATCH_END,
        query,
        skip,
        ...inScope.args,
        inTitle(query),
        limit,
      ) as HitRow[];
  }

  /**
   * Reads every changed description into the index a few at a time,
   * waiting between steps so calls from the app run meanwhile, until none
   * is left or `stopped` says so.
   */
  async catchUp(
    stopped: () => boolean,
    pause: () => Promise<void> = pauseBriefly,
  ): Promise<void> {
    while (!stopped() && this.#readStale(CATCH_UP_STEP) === CATCH_UP_STEP) {
      await pause();
    }
  }

  /**
   * Reads up to `most` descriptions changed since they were last read into
   * the index, the last changed first, in one transaction. Returns how many
   * it read.
   */
  #readStale(most: number): number {
    const sqlite = this.#db.$client;
    const ids = sqlite
      .prepare(
        'SELECT task_id AS id FROM task_search_stale ORDER BY rowid DESC LIMIT ?',
      )
      .all(most) as { id: string }[];
    if (ids.length === 0) return 0;
    const read = sqlite.prepare(
      'SELECT state FROM task_docs WHERE task_id = ?',
    );
    const comments = sqlite.prepare<[string], { state: Buffer }>(
      `SELECT state FROM task_comments
       WHERE task_id = ? AND state IS NOT NULL ORDER BY entry_id`,
    );
    const write = sqlite.prepare(WRITE_BODY);
    const done = sqlite.prepare(
      'DELETE FROM task_search_stale WHERE task_id = ?',
    );
    sqlite.transaction(() => {
      // One task's description and comments in memory at a time.
      for (const { id } of ids) {
        const row = read.get(id) as { state: Buffer } | undefined;
        // A deleted task has no description and no row to update.
        if (row) write.run(bodyText(row.state, comments.all(id)), id);
        done.run(id);
      }
    })();
    return ids.length;
  }
}

/**
 * An FTS5 query for the rows where any word of `query` is in the title: its
 * phrases (`"word"*`, `"near"`) joined by OR under a title filter. It reads
 * the queries `matchQuery` and `widerQuery` build, quoted phrases joined by
 * AND, OR and brackets; a query with NEAR or a column filter of its own
 * would need its phrases passed in instead.
 */
export function inTitle(query: string): string {
  const phrases = query.match(/"(?:[^"]|"")*"\*?/g) ?? [];
  return `{title} : (${phrases.join(' OR ')})`;
}

/** What search reads of a task: its description, then each comment. */
function bodyText(description: Buffer, comments: { state: Buffer }[]): string {
  return [description, ...comments.map((row) => row.state)]
    .map(stateText)
    .filter(Boolean)
    .join('\n');
}

/** How long after the host starts the background catch-up begins. */
const CATCH_UP_AFTER_MS = 3000;

/** How often the background catch-up looks again for a new backlog. */
const CATCH_UP_EVERY_MS = 10_000;

/**
 * Reads changed descriptions into the index in the background (`catchUp`),
 * starting a moment after the host does so the app's start comes first,
 * then again every few seconds: an agent or an import that changes many
 * descriptions between two searches leaves more than a search reads.
 * Returns what stops it; that waits for the step under way, so the
 * database can close after.
 */
export function catchUpInBackground(
  db: WorkspaceDb,
  { afterMs = CATCH_UP_AFTER_MS, everyMs = CATCH_UP_EVERY_MS } = {},
): () => Promise<void> {
  const search = new TaskSearch(db);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake = () => {};
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, ms);
      timer.unref();
    });
  // Read through a call: `stop` changes it while this awaits.
  const isStopped = () => stopped;
  const running = (async () => {
    await wait(afterMs);
    let failing = false;
    while (!isStopped()) {
      try {
        await search.catchUp(isStopped);
        failing = false;
      } catch (error) {
        // The next round tries again; searches still read their own. Said
        // once until a round works, not every round.
        if (!failing)
          console.error(
            '[tasks] reading descriptions for search failed',
            error,
          );
        failing = true;
      }
      if (!isStopped()) await wait(everyMs);
    }
  })();
  return () => {
    stopped = true;
    clearTimeout(timer);
    wake();
    return running;
  };
}
