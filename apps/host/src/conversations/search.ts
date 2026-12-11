import {
  MATCH_END,
  MATCH_START,
  type ConversationSearchHit,
  type SearchSpan,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery } from '../search.ts';
import { scopeTerms } from '../search-scope.ts';

/** What a conversation search looks for, and how many it may return. */
export interface ConversationQuery extends SearchSpan {
  query: string;
  limit: number;
}

/**
 * Word search over chat conversations, kept in the `conversation_search`
 * table (FTS5): each conversation's title and the text of its messages,
 * which triggers keep in step as messages are added.
 */
export class ConversationSearch {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /**
   * Conversations last active in the span, with every typed word starting
   * a word of their title or messages, title matches first, then the most
   * recently active. With no words, the most recently active.
   */
  search({ query: input, limit, ...span }: ConversationQuery) {
    const sqlite = this.#db.$client;
    const inSpan = scopeTerms(span, { changed: 'c.updated_at' });
    if (!input.trim()) {
      return sqlite
        .prepare(
          `SELECT c.id, c.title, '' AS snippet, c.updated_at AS updatedAt
           FROM conversations c WHERE 1 = 1 ${inSpan.sql}
           ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?`,
        )
        .all(...inSpan.args, limit) as ConversationSearchHit[];
    }
    const query = matchQuery(input);
    if (!query) return [];
    // `bm25` with only the title weighed is 0 when no title word matched.
    return sqlite
      .prepare(
        `SELECT c.id, c.title, c.updated_at AS updatedAt,
           snippet(conversation_search, 2, ?, ?, '…', 12) AS snippet
         FROM conversation_search s
         JOIN conversations c ON c.id = s.conversation_id
         WHERE conversation_search MATCH ? ${inSpan.sql}
         ORDER BY bm25(conversation_search, 0, 1, 0) = 0,
           c.updated_at DESC, c.rowid DESC
         LIMIT ?`,
      )
      .all(
        MATCH_START,
        MATCH_END,
        query,
        ...inSpan.args,
        limit,
      ) as ConversationSearchHit[];
  }
}
