import {
  MAX_RUN_DRAFT_COMMENTS,
  type RunComment,
  type RunCommentLine,
} from '@ariadne/contracts';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../../db/index.ts';
import { agentRunComments } from '../../db/run-comments-schema.ts';
import { RunError } from '../run-error.ts';

type Row = typeof agentRunComments.$inferSelect;

/** A new comment, placed and quoted from the run's diff. */
export interface NewRunComment {
  runId: string;
  path: string;
  from: RunCommentLine;
  to: RunCommentLine;
  diffIndex: number;
  quote: string;
  text: string;
}

function toComment(row: Row): RunComment {
  return {
    id: row.id,
    runId: row.runId,
    path: row.path,
    from: { side: row.fromSide, line: row.fromLine },
    to: { side: row.toSide, line: row.toLine },
    quote: row.quote,
    text: row.text,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
  };
}

/** Review comments on runs' changes, kept until the run is deleted. */
export class RunCommentStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;

  constructor(options: { db: WorkspaceDb; now: () => Date }) {
    this.#db = options.db;
    this.#now = options.now;
  }

  /**
   * A run's comments in the order the diff shows them: by file as Git sorts
   * paths (byte order, SQLite's own), then by line, then oldest first.
   */
  list(runId: string): RunComment[] {
    return this.#db
      .select()
      .from(agentRunComments)
      .where(eq(agentRunComments.runId, runId))
      .orderBy(
        agentRunComments.path,
        agentRunComments.diffIndex,
        agentRunComments.createdAt,
        sql`rowid`,
      )
      .all()
      .map(toComment);
  }

  /** A run's comments not sent yet, in diff order. */
  drafts(runId: string): RunComment[] {
    return this.list(runId).filter((comment) => comment.sentAt === null);
  }

  require(id: string): RunComment {
    const [row] = this.#db
      .select()
      .from(agentRunComments)
      .where(eq(agentRunComments.id, id))
      .all();
    if (!row) throw new RunError('That comment no longer exists.');
    return toComment(row);
  }

  add(input: NewRunComment): RunComment {
    return this.#db.transaction((tx) => {
      const [{ count } = { count: 0 }] = tx
        .select({ count: sql<number>`count(*)` })
        .from(agentRunComments)
        .where(
          and(
            eq(agentRunComments.runId, input.runId),
            isNull(agentRunComments.sentAt),
          ),
        )
        .all();
      if (count >= MAX_RUN_DRAFT_COMMENTS)
        throw new RunError(
          `A review holds at most ${MAX_RUN_DRAFT_COMMENTS} comments. Send it first.`,
        );
      const row: Row = {
        id: randomUUID(),
        runId: input.runId,
        path: input.path,
        fromSide: input.from.side,
        fromLine: input.from.line,
        toSide: input.to.side,
        toLine: input.to.line,
        diffIndex: input.diffIndex,
        quote: input.quote,
        text: input.text,
        createdAt: this.#now().toISOString(),
        sentAt: null,
      };
      tx.insert(agentRunComments).values(row).run();
      return toComment(row);
    });
  }

  /** Changes a draft's text; a sent comment is part of what the agent read. */
  edit(id: string, text: string): RunComment {
    const comment = this.require(id);
    if (comment.sentAt !== null)
      throw new RunError('That comment was already sent.');
    this.#db
      .update(agentRunComments)
      .set({ text })
      .where(eq(agentRunComments.id, id))
      .run();
    return { ...comment, text };
  }

  delete(id: string): RunComment {
    const comment = this.require(id);
    this.#db.delete(agentRunComments).where(eq(agentRunComments.id, id)).run();
    return comment;
  }

  /** Marks the comments a review sent; ones deleted meanwhile are skipped. */
  markSent(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.#db
      .update(agentRunComments)
      .set({ sentAt: this.#now().toISOString() })
      .where(
        and(
          inArray(agentRunComments.id, [...ids]),
          isNull(agentRunComments.sentAt),
        ),
      )
      .run();
  }
}
