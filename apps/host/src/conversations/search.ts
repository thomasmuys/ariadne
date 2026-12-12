import {
  MATCH_END,
  MATCH_START,
  type ConversationSearchHit,
  type SearchSpan,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchWords } from '../search.ts';
import { scopeTerms } from '../search-scope.ts';

/** What a conversation search looks for, and how many it may return. */
export interface ConversationQuery extends SearchSpan {
  query: string;
  limit: number;
  /** Only this project's conversations; undefined searches them all. */
  projectId?: string | undefined;
}

/** Most words a search matches; the rest of a long paste is left out. */
const MAX_WORDS = 12;

/** Ids of conversations whose title holds a word (one `?`). */
const TITLE_MATCH =
  'SELECT conversation_id FROM conversation_search WHERE conversation_search MATCH ?';

/**
 * Ids of conversations with a message that holds a word (one `?`). An
 * answer another one shows in place of is left out, as it is on screen.
 */
const MESSAGE_MATCH = `SELECT s.conversation_id FROM conversation_message_search s
  JOIN conversation_messages m ON m.id = s.rowid
  WHERE conversation_message_search MATCH ? AND m.hidden = 0`;

interface MatchRow {
  conversationId: string;
  messageId: number;
  rank: number;
}

type HitRow = Omit<ConversationSearchHit, 'snippet' | 'messageId'>;

/**
 * Word search over chat conversations, kept in two FTS5 tables that
 * triggers keep in step: `conversation_search` holds titles, and
 * `conversation_message_search` a row for each message under its id. A
 * conversation matches when each word starts a word of its title or of one
 * of its messages, so words from the question and the answer find it
 * together; its hit names the message that matched best.
 */
export class ConversationSearch {
  readonly #db: WorkspaceDb;
  /** Every shown message of the hits that matches, with its rank. */
  readonly #matches;
  /** The snippets of the messages chosen. */
  readonly #snippets;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#matches = db.$client.prepare<[string, string], MatchRow>(
      `SELECT m.conversation_id AS conversationId, s.rowid AS messageId,
         s.rank AS rank
       FROM conversation_message_search s
       JOIN conversation_messages m ON m.id = s.rowid
       WHERE conversation_message_search MATCH ? AND m.hidden = 0
         AND m.conversation_id IN (SELECT value FROM json_each(?))`,
    );
    this.#snippets = db.$client.prepare<
      [string, string, string, string],
      { messageId: number; snippet: string }
    >(
      `SELECT rowid AS messageId,
         snippet(conversation_message_search, 1, ?, ?, '…', 12) AS snippet
       FROM conversation_message_search
       WHERE conversation_message_search MATCH ?
         AND rowid IN (SELECT value FROM json_each(?))`,
    );
  }

  /**
   * Conversations last active in the span, with every typed word starting
   * a word of their title or messages, title matches first, then the most
   * recently active. With no words, the most recently active.
   */
  search({ query: input, limit, ...scope }: ConversationQuery) {
    const sqlite = this.#db.$client;
    // Without a project every conversation is searched, archived projects' too.
    const inScope = scopeTerms(
      scope,
      scope.projectId === undefined
        ? { changed: 'c.updated_at' }
        : { project: 'c.project_id', changed: 'c.updated_at' },
    );
    if (!input.trim()) {
      return (
        sqlite
          .prepare(
            `SELECT c.id, c.title, c.project_id AS projectId, c.updated_at AS updatedAt
             FROM conversations c WHERE 1 = 1 ${inScope.sql}
             ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?`,
          )
          .all(...inScope.args, limit) as HitRow[]
      ).map((row) => ({ ...row, snippet: '', messageId: null }));
    }
    const words = matchWords(input).slice(0, MAX_WORDS);
    if (words.length === 0) return [];
    const terms = words.map(
      () => `AND (c.id IN (${TITLE_MATCH}) OR c.id IN (${MESSAGE_MATCH}))`,
    );
    const any = words.join(' OR ');
    const rows = sqlite
      .prepare(
        `SELECT c.id, c.title, c.project_id AS projectId, c.updated_at AS updatedAt
         FROM conversations c
         WHERE 1 = 1 ${terms.join(' ')} ${inScope.sql}
         ORDER BY c.id IN (${TITLE_MATCH}) DESC,
           c.updated_at DESC, c.rowid DESC
         LIMIT ?`,
      )
      .all(
        ...words.flatMap((word) => [word, word]),
        ...inScope.args,
        any,
        limit,
      ) as HitRow[];
    const best = this.#bestMessages(
      rows.map((row) => row.id),
      any,
    );
    return rows.map((row) => ({
      ...row,
      ...(best.get(row.id) ?? { snippet: '', messageId: null }),
    }));
  }

  /**
   * For each of conversations `ids`, the shown message that matches `query`
   * best, with its snippet: two queries for every hit together.
   */
  #bestMessages(
    ids: string[],
    query: string,
  ): Map<string, { snippet: string; messageId: number }> {
    const best = new Map<string, MatchRow>();
    for (const row of this.#matches.iterate(query, JSON.stringify(ids))) {
      const was = best.get(row.conversationId);
      if (
        !was ||
        row.rank < was.rank ||
        (row.rank === was.rank && row.messageId < was.messageId)
      )
        best.set(row.conversationId, row);
    }
    const snippets = new Map(
      this.#snippets
        .all(
          MATCH_START,
          MATCH_END,
          query,
          JSON.stringify([...best.values()].map((row) => row.messageId)),
        )
        .map((row) => [row.messageId, readable(row.snippet)]),
    );
    return new Map(
      [...best].map(([id, row]) => [
        id,
        {
          messageId: row.messageId,
          snippet: snippets.get(row.messageId) ?? '',
        },
      ]),
    );
  }
}

/**
 * A snippet of a message's Markdown as it reads: on one line, without the
 * marks for bold, italics and code, and links as their words. Its length
 * is FTS5's dozen words, so these passes stay short.
 */
export function readable(snippet: string): string {
  return snippet
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)[*_]|[*_](?=\s|$)/g, '$1')
    .replace(/(^|\n)\s*(?:[-*+] |\d+\. |#+ |> )/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
