import {
  isAddedConnection,
  MAX_RUN_EVENTS_PAGE,
  type AgentRun,
  type ConnectionId,
  type RunEvent,
  type RunFile,
  type RunPermissionRequest,
} from '@ariadne/contracts';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { WorkspaceDb } from '../../db/index.ts';
import {
  agentRunEvents,
  agentRunFiles,
  agentRuns,
  tasks,
} from '../../db/schema.ts';
import { readGitAs, shownGit } from '../../identities/git-as.ts';
import { RunError } from '../run-error.ts';
import { readTold } from '../../project-context/told-json.ts';

export type RunRow = typeof agentRuns.$inferSelect;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
/** An event as a run reports it, before it is stored. */
export type NewEvent = DistributiveOmit<RunEvent, 'id' | 'runId' | 'at'>;
/** A file a run changed, before it is stored. */
export type NewFile = Omit<RunFile, 'at'>;

/**
 * The connection a stored run works on: the one the user added, or the
 * harness's own (also for rows from before connections).
 */
export function runConnection(
  row: Pick<RunRow, 'connection' | 'harness'>,
): ConnectionId {
  return row.connection !== null && isAddedConnection(row.connection)
    ? row.connection
    : row.harness;
}

/** `time` as stored times are written: `…:00Z` would sort after `…:00.5Z`. */
function storedTime(time: string): string {
  return new Date(time).toISOString();
}

/** Something about runs changed, for the server to tell clients. */
export type RunChange =
  | { kind: 'run'; run: AgentRun }
  | { kind: 'events'; runId: string; events: RunEvent[]; files: RunFile[] };

/** Most recent tool events a review looks through for the last tests. */
const REVIEW_EVENTS = 2_000;

function toEvent(row: typeof agentRunEvents.$inferSelect): RunEvent {
  const data = JSON.parse(row.data) as NewEvent;
  return { ...data, id: row.id, runId: row.runId, at: row.at };
}

/**
 * The stored side of runs: their rows, events and changed files. Every write
 * that clients should hear about goes out to listeners from here.
 */
export class RunRecords {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;
  readonly #pendingOf: (id: string) => RunPermissionRequest[];
  readonly #listeners = new Set<(change: RunChange) => void>();

  constructor({
    db,
    now,
    pendingOf,
  }: {
    db: WorkspaceDb;
    now: () => Date;
    /** Permission requests a working run is waiting on. */
    pendingOf: (id: string) => RunPermissionRequest[];
  }) {
    this.#db = db;
    this.#now = now;
    this.#pendingOf = pendingOf;
  }

  onChange(listener: (change: RunChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Runs, newest first, of one project or task when given: a task's runs
   * are those started for it and the one whose plan made it.
   */
  list(
    filter: {
      projectId?: string | undefined;
      taskId?: string | undefined;
    } = {},
  ): AgentRun[] {
    const conditions = [
      filter.projectId === undefined
        ? undefined
        : eq(agentRuns.projectId, filter.projectId),
      filter.taskId === undefined
        ? undefined
        : or(
            eq(agentRuns.taskId, filter.taskId),
            // The run whose plan the task was made from.
            inArray(
              agentRuns.id,
              this.#db
                .select({ id: tasks.fromRun })
                .from(tasks)
                .where(eq(tasks.id, filter.taskId)),
            ),
          ),
    ].filter((condition) => condition !== undefined);
    return this.#db
      .select()
      .from(agentRuns)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
      .all()
      .map((row) => this.#toRun(row));
  }

  /**
   * The runs that wait on the user, as `runNeedsYou` in contracts spells it
   * out: asking for permission, work to review, or failed after
   * `failedAfter` (an ISO time). The database picks them, so a workspace
   * with thousands of runs reads only these.
   */
  needingUser(failedAfter: string): AgentRun[] {
    return this.#db
      .select()
      .from(agentRuns)
      .where(
        or(
          eq(agentRuns.status, 'waiting'),
          and(
            eq(agentRuns.review, 'pending'),
            notInArray(agentRuns.status, ['queued', 'running', 'waiting']),
          ),
          and(
            eq(agentRuns.status, 'failed'),
            gt(agentRuns.endedAt, storedTime(failedAfter)),
          ),
        ),
      )
      .all()
      .map((row) => this.#toRun(row));
  }

  /**
   * Up to `limit` runs that stopped working after `since` (an ISO time),
   * latest first, ties by id: the second part of `attentionRuns`.
   */
  endedSince(since: string, limit: number): AgentRun[] {
    return this.#db
      .select()
      .from(agentRuns)
      .where(
        and(
          gt(agentRuns.endedAt, storedTime(since)),
          notInArray(agentRuns.status, ['running', 'waiting']),
        ),
      )
      .orderBy(desc(agentRuns.endedAt), desc(agentRuns.id))
      .limit(limit)
      .all()
      .map((row) => this.#toRun(row));
  }

  get(id: string): AgentRun {
    return this.#toRun(this.require(id));
  }

  /**
   * A run's events after `after`, a page at a time, and its files. With
   * `before`, the newest page of those before it, still oldest first, and
   * `more` tells of older ones.
   */
  read(
    id: string,
    after = 0,
    before?: number,
  ): { run: AgentRun; events: RunEvent[]; more: boolean; files: RunFile[] } {
    const run = this.get(id);
    const query = this.#db
      .select()
      .from(agentRunEvents)
      .where(
        and(
          eq(agentRunEvents.runId, id),
          gt(agentRunEvents.id, after),
          before === undefined ? undefined : lt(agentRunEvents.id, before),
        ),
      )
      .orderBy(
        before === undefined ? asc(agentRunEvents.id) : desc(agentRunEvents.id),
      )
      .limit(MAX_RUN_EVENTS_PAGE + 1)
      .all();
    const more = query.length > MAX_RUN_EVENTS_PAGE;
    const page = query.slice(0, MAX_RUN_EVENTS_PAGE);
    if (before !== undefined) page.reverse();
    const files = this.#db
      .select()
      .from(agentRunFiles)
      .where(eq(agentRunFiles.runId, id))
      .orderBy(asc(agentRunFiles.path))
      .all()
      .map(({ path, change, at }) => ({ path, change, at }));
    return {
      run,
      events: page.map(toEvent),
      more,
      files,
    };
  }

  /** The latest tool calls, their results and turn ends, oldest first. */
  reviewEvents(id: string): RunEvent[] {
    return (
      this.#db
        .select()
        .from(agentRunEvents)
        .where(
          and(
            eq(agentRunEvents.runId, id),
            inArray(agentRunEvents.kind, ['tool', 'toolResult', 'result']),
          ),
        )
        // The latest are enough for the summary and the last tests.
        .orderBy(desc(agentRunEvents.id))
        .limit(REVIEW_EVENTS)
        .all()
        .reverse()
        .map(toEvent)
    );
  }

  /** Runs stored as working or waiting for the user. */
  working(): Pick<RunRow, 'id' | 'branch' | 'worktree' | 'review'>[] {
    return this.#db
      .select({
        id: agentRuns.id,
        branch: agentRuns.branch,
        worktree: agentRuns.worktree,
        review: agentRuns.review,
      })
      .from(agentRuns)
      .where(inArray(agentRuns.status, ['running', 'waiting']))
      .all();
  }

  /** Ids of runs waiting in the queue, longest waiting first. */
  queued(): string[] {
    return (
      this.#db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(eq(agentRuns.status, 'queued'))
        // Then in the order they were stored: the first run of a pair first.
        .orderBy(asc(agentRuns.queuedAt), asc(agentRuns.createdAt), sql`rowid`)
        .all()
        .map(({ id }) => id)
    );
  }

  insert(row: typeof agentRuns.$inferInsert): void {
    this.#db.insert(agentRuns).values(row).run();
  }

  exists(id: string): boolean {
    return (
      this.#db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(eq(agentRuns.id, id))
        .get() !== undefined
    );
  }

  require(id: string): RunRow {
    const row = this.#db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, id))
      .get();
    if (!row) throw new RunError('That run does not exist');
    return row;
  }

  update(id: string, fields: Partial<RunRow>): void {
    this.#db
      .update(agentRuns)
      .set({ updatedAt: this.#now().toISOString(), ...fields })
      .where(eq(agentRuns.id, id))
      .run();
  }

  /** Stores events and files, then tells listeners. */
  append(id: string, events: NewEvent[], files: NewFile[] = []): void {
    if (events.length === 0 && files.length === 0) return;
    const at = this.#now().toISOString();
    const stored = this.#db.transaction((tx) => {
      const rows = events.map((event) =>
        tx
          .insert(agentRunEvents)
          .values({
            runId: id,
            at,
            kind: event.kind,
            data: JSON.stringify(event),
          })
          .returning()
          .get(),
      );
      for (const file of files)
        tx.insert(agentRunFiles)
          .values({ runId: id, ...file, at })
          .onConflictDoUpdate({
            target: [agentRunFiles.runId, agentRunFiles.path],
            // A file the run wrote stays written, whatever it did next.
            set: {
              at,
              change: sql`CASE WHEN ${agentRunFiles.change} = 'written' THEN 'written' ELSE excluded.change END`,
            },
          })
          .run();
      return rows;
    });
    const changed = files.map((file) => ({ ...file, at }));
    this.#emit({
      kind: 'events',
      runId: id,
      events: stored.map(toEvent),
      files: changed,
    });
  }

  /** Stores a note for the user about what happened to the run. */
  note(id: string, text: string): void {
    this.append(id, [{ kind: 'note', text }]);
  }

  /** Tells listeners about the run as it is now, and returns it. */
  announce(id: string): AgentRun {
    const run = this.get(id);
    this.#emit({ kind: 'run', run });
    return run;
  }

  #emit(change: RunChange): void {
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] run listener failed', error);
      }
    }
  }

  #toRun(row: RunRow): AgentRun {
    return {
      id: row.id,
      projectId: row.projectId,
      taskId: row.taskId,
      folder: row.folder,
      title: row.title,
      harness: row.harness,
      connection: runConnection(row),
      identity:
        row.identityId === null
          ? null
          : { id: row.identityId, name: row.identityName ?? '' },
      git: shownGit(readGitAs(row.gitAs)),
      model: row.model,
      permissionMode: row.permissionMode,
      where: row.where,
      cloudUrl: row.cloudUrl,
      status: row.status,
      sessionId: row.sessionId,
      error: row.error,
      costUsd: row.costUsd,
      branch: row.branch,
      review: row.review,
      pullRequestUrl: row.pullRequestUrl,
      pairedWith: row.pairedWith,
      told: readTold(row.told),
      toldDismissed: row.toldDismissed,
      pending: this.#pendingOf(row.id),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      endedAt: row.endedAt,
    };
  }
}
