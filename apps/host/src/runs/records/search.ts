import {
  MATCH_END,
  MATCH_START,
  runPasses,
  type RunFilter,
  type RunSearchHit,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../../db/index.ts';
import type { RunRow } from './records.ts';
import { runConnection } from './records.ts';
import { matchWords } from '../../search.ts';
import { scopeTerms } from '../../search-scope.ts';

/** What a run search looks for, and how many it may return. */
export interface RunQuery extends RunFilter {
  query: string;
  limit: number;
}

/** A snippet without its match markers. */
const plain = (snippet: string) =>
  snippet.replaceAll(MATCH_START, '').replaceAll(MATCH_END, '');

/** Hits that get a snippet: the palette's few, not a whole list's. */
const SNIPPETS = 20;

/** Most words a search matches; the rest of a long paste is left out. */
const MAX_WORDS = 12;

type HitRow = Pick<
  RunRow,
  | 'id'
  | 'title'
  | 'projectId'
  | 'connection'
  | 'harness'
  | 'status'
  | 'review'
  | 'createdAt'
>;

/**
 * Word search over agent runs, kept in the `run_search` table (FTS5): a row
 * for each prompt, reply, message of the agent and summary, which triggers
 * add as the run goes. A run matches when each word starts a word in one of
 * its rows, so words from the prompt and the agent's answer find it
 * together.
 */
export class RunSearch {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /**
   * Runs that hold every word of `query` and pass the filter, newest
   * first; with no words, the newest that pass. Without a project, runs of
   * archived projects are left out.
   */
  search({ query, limit, ...filter }: RunQuery): RunSearchHit[] {
    const words = matchWords(query).slice(0, MAX_WORDS);
    const terms: string[] = [];
    const args: (string | number)[] = [];
    for (const word of words) {
      terms.push(
        'AND r.id IN (SELECT run_id FROM run_search WHERE run_search MATCH ?)',
      );
      args.push(word);
    }
    if (filter.projectId === null) terms.push('AND r.project_id IS NULL');
    const scope = scopeTerms(
      {
        after: filter.after,
        before: filter.before,
        projectId: filter.projectId ?? undefined,
      },
      {
        // No project means none, not every project but archived ones.
        ...(filter.projectId === null ? {} : { project: 'r.project_id' }),
        changed: 'r.created_at',
      },
    );
    terms.push(scope.sql);
    args.push(...scope.args);
    // The agent and state are read the way the app reads them, so they
    // are checked here rather than spelled out again in SQL.
    const checked =
      filter.connection !== undefined || filter.state !== undefined;
    const rows = this.#db.$client
      .prepare(
        `SELECT r.id, r.title, r.project_id AS projectId, r.connection,
           r.harness, r.status, r.review, r.created_at AS createdAt
         FROM agent_runs r WHERE 1 = 1 ${terms.join(' ')}
         ORDER BY r.created_at DESC, r.rowid DESC
         ${checked ? '' : 'LIMIT ?'}`,
      )
      .all(...args, ...(checked ? [] : [limit])) as HitRow[];
    const hits: RunSearchHit[] = [];
    for (const row of rows) {
      const hit = {
        id: row.id,
        title: row.title,
        projectId: row.projectId,
        connection: runConnection(row),
        status: row.status,
        review: row.review,
        createdAt: row.createdAt,
        snippet: '',
      };
      if (!runPasses(hit, filter)) continue;
      hits.push(hit);
      if (hits.length === limit) break;
    }
    if (words.length > 0)
      for (const hit of hits.slice(0, SNIPPETS)) {
        const snippet = this.#snippet(hit.id, words);
        // A one-line prompt that matched says only what the title says.
        if (plain(snippet) !== hit.title) hit.snippet = snippet;
      }
    return hits;
  }

  /** Where in run `id` the words matched, from its best row. */
  #snippet(id: string, words: readonly string[]): string {
    const sqlite = this.#db.$client;
    // The run's events lie between these ids: FTS5 reads only that range.
    const range = sqlite
      .prepare(
        'SELECT min(id) AS first, max(id) AS last FROM agent_run_events WHERE run_id = ?',
      )
      .get(id) as { first: number | null; last: number | null };
    if (range.first === null || range.last === null) return '';
    const row = sqlite
      .prepare(
        `SELECT snippet(run_search, 1, ?, ?, '…', 12) AS snippet
         FROM run_search
         WHERE run_search MATCH ? AND rowid BETWEEN ? AND ? AND run_id = ?
         ORDER BY rank LIMIT 1`,
      )
      .get(
        MATCH_START,
        MATCH_END,
        words.join(' OR '),
        range.first,
        range.last,
        id,
      ) as { snippet: string } | undefined;
    return row?.snippet ?? '';
  }
}
