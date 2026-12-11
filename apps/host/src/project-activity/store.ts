import {
  newerThan,
  PROJECT_ACTIVITY_PAGE,
  RUN_HARNESSES,
  TaskActor,
  type ActivityCursor,
  type ProjectActivityEntry,
  type RunHarness,
} from '@ariadne/contracts';
import type { Statement } from 'better-sqlite3';
import type { WorkspaceDb } from '../db/index.ts';
import { byNewest, PageChanges, type Window } from './page-changes.ts';

/** What one call asks for; see `projects.activity` in contracts. */
export interface ActivityQuery {
  projectId: string;
  since?: string | undefined;
  before?: ActivityCursor | undefined;
  limit?: number | undefined;
  utcOffsetMinutes?: number | undefined;
}

/**
 * Keeps a source to the window; `at` and `id` are its expressions. Written
 * as plain bounds on `at` (an empty `since` and a `~` cursor mean none) so
 * SQLite reads only that range of its index.
 */
const inWindow = (at: string, id: string) => `
  ${at} >= @since AND ${at} <= @beforeAt
  AND (${at} < @beforeAt OR ${id} < @beforeId)`;

/**
 * Tasks finished: entries of a task's activity that set its status to
 * Done, for tasks in the project now and not in the trash. Ids are padded
 * so that they sort as text the way they sort as numbers.
 */
const TASK_ID = `'task:' || printf('%012d', a.id)`;
const TASKS_SQL = `
  SELECT ${TASK_ID} AS id, a.at AS at, a.actor AS actor,
    t.id AS taskId, t.number AS number, t.title AS title
  FROM task_activity a INDEXED BY task_activity_at
  JOIN tasks t ON t.id = a.task_id
  WHERE t.project_id = @projectId AND a.kind IN ('created', 'changed')
    AND ${inWindow('a.at', TASK_ID)}
    AND EXISTS (
      SELECT 1 FROM json_each(a.changes) c
      WHERE json_extract(c.value, '$.field') = 'status'
        AND json_extract(c.value, '$.to') = 'done'
    )
  ORDER BY a.at DESC, a.id DESC LIMIT @limit`;

/** Runs that ended: finished, failed, stopped or cut off. */
const RUN_ID = `'run:' || r.id`;
const RUNS_SQL = `
  SELECT ${RUN_ID} AS id, r.ended_at AS at, r.id AS runId,
    r.title AS title, r.status AS status, r.harness AS harness
  FROM agent_runs r
  WHERE r.project_id = @projectId AND r.ended_at IS NOT NULL
    AND r.status IN ('done', 'failed', 'stopped', 'interrupted')
    AND ${inWindow('r.ended_at', RUN_ID)}
  ORDER BY r.ended_at DESC, ${RUN_ID} DESC LIMIT @limit`;

/**
 * Whether a project has an entry older than `@at`, starting from its own
 * pages, tasks and runs. A page version counts at its own time, which can
 * only say yes where its day's entry is older too or straddles `@at`.
 */
const OLDER_SQL = `
  SELECT 1 WHERE EXISTS (
    SELECT 1 FROM live_pages p
    JOIN page_versions v INDEXED BY page_versions_page ON v.page_id = p.id
    WHERE p.project_id = @projectId AND v.created_at < @at
  ) OR EXISTS (
    SELECT 1 FROM tasks t
    JOIN task_activity a INDEXED BY task_activity_task ON a.task_id = t.id
    WHERE t.project_id = @projectId AND a.at < @at
      AND a.kind IN ('created', 'changed')
      AND EXISTS (
        SELECT 1 FROM json_each(a.changes) c
        WHERE json_extract(c.value, '$.field') = 'status'
          AND json_extract(c.value, '$.to') = 'done'
      )
  ) OR EXISTS (
    SELECT 1 FROM agent_runs r
    WHERE r.project_id = @projectId AND r.ended_at < @at
      AND r.status IN ('done', 'failed', 'stopped', 'interrupted')
  )`;

interface TaskRow {
  id: string;
  at: string;
  actor: string;
  taskId: string;
  number: number;
  title: string;
}
interface RunRow {
  id: string;
  at: string;
  runId: string;
  title: string;
  status: 'done' | 'failed' | 'stopped' | 'interrupted';
  harness: RunHarness;
}

/** Reads a stored actor; one this build can't read counts as an agent. */
function readActor(json: string): TaskActor {
  try {
    const parsed = TaskActor.safeParse(JSON.parse(json));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: fall through to the unnamed agent.
  }
  return { kind: 'agent', name: null, runId: null };
}

function taskEntry(row: TaskRow): ProjectActivityEntry {
  return {
    id: row.id,
    at: row.at,
    actor: readActor(row.actor),
    item: {
      kind: 'task',
      taskId: row.taskId,
      key: `T-${row.number}`,
      title: row.title,
    },
  };
}

function runEntry(row: RunRow): ProjectActivityEntry {
  return {
    id: row.id,
    at: row.at,
    actor: {
      kind: 'agent',
      // A harness this build doesn't know (a newer build's row) has no name.
      name:
        (RUN_HARNESSES as Partial<typeof RUN_HARNESSES>)[row.harness]?.name ??
        null,
      runId: row.runId,
    },
    item: {
      kind: 'run',
      runId: row.runId,
      title: row.title,
      status: row.status,
    },
  };
}

/** `minutes` east of UTC as an SQLite date modifier, such as `+60 minutes`. */
function offsetModifier(minutes: number): string {
  return `${minutes >= 0 ? '+' : '-'}${Math.abs(minutes)} minutes`;
}

/** One SQL source of entries, read through its window. */
function sqlSource<Row>(
  statement: Statement<[Record<string, unknown>]>,
  entry: (row: Row) => ProjectActivityEntry,
): (w: Window) => ProjectActivityEntry[] {
  return (w) =>
    (
      statement.all({
        projectId: w.projectId,
        since: w.since ?? '',
        // `~` sorts after every time and id.
        beforeAt: w.before?.at ?? '~',
        beforeId: w.before?.id ?? '~',
        limit: w.limit,
      }) as Row[]
    ).map(entry);
}

/**
 * A project's activity, read from where each kind of change is already
 * kept (page versions, task activity, runs), so it needs no table of its
 * own and every change shows whoever made it.
 */
export class ProjectActivity {
  readonly #sources: readonly ((w: Window) => ProjectActivityEntry[])[];
  readonly #pageProject: Statement<[string]>;
  readonly #older: Statement<[Record<string, unknown>]>;

  constructor(db: WorkspaceDb) {
    const sqlite = db.$client;
    const pages = new PageChanges(db);
    this.#sources = [
      (w) => pages.read(w),
      sqlSource(sqlite.prepare(TASKS_SQL), taskEntry),
      sqlSource(sqlite.prepare(RUNS_SQL), runEntry),
    ];
    this.#older = sqlite.prepare(OLDER_SQL);
    this.#pageProject = sqlite
      .prepare('SELECT project_id FROM live_pages WHERE id = ?')
      .pluck();
  }

  /** The project page `id` is in, if any. */
  projectOfPage(id: string): string | undefined {
    const found = this.#pageProject.get(id) as string | null | undefined;
    return found ?? undefined;
  }

  /**
   * Whether the project has anything from before `at`. Asked through the
   * project's own pages, tasks and runs, so a quiet project in a busy
   * workspace doesn't walk everyone's history.
   */
  #olderThan(projectId: string, at: string): boolean {
    return this.#older.get({ projectId, at }) !== undefined;
  }

  /** The newest `w.limit` entries of every source in the window. */
  #read(w: Window): ProjectActivityEntry[] {
    return this.#sources
      .flatMap((source) => source(w))
      .sort(byNewest)
      .slice(0, w.limit);
  }

  /** The entries asked for, newest first, and whether older ones are left. */
  list({
    projectId,
    since,
    before,
    limit = PROJECT_ACTIVITY_PAGE,
    utcOffsetMinutes = 0,
  }: ActivityQuery): { entries: ProjectActivityEntry[]; more: boolean } {
    const offset = offsetModifier(utcOffsetMinutes);
    // Stored times are all `toISOString`; text compares only match those.
    const canon = (at: string) => new Date(at).toISOString();
    since = since === undefined ? undefined : canon(since);
    before = before && { at: canon(before.at), id: before.id };
    // One more than asked says whether more are left inside the window.
    const read = this.#read({
      projectId,
      since: since ?? null,
      before: before ?? null,
      offset,
      limit: limit + 1,
    });
    const entries = read.slice(0, limit);
    if (read.length > limit || since === undefined)
      return { entries, more: read.length > limit };
    // The window stopped at `since`: is anything older than it left?
    const floor = { at: since, id: '' };
    const older = before && newerThan(floor, before) ? before : floor;
    return { entries, more: this.#olderThan(projectId, older.at) };
  }
}
