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

/** Keeps a source to the window; `at` and `id` are its expressions. */
const inWindow = (at: string, id: string) => `
  (@since IS NULL OR ${at} >= @since)
  AND (@beforeAt IS NULL OR ${at} < @beforeAt
    OR (${at} = @beforeAt AND ${id} < @beforeId))`;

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
      name: RUN_HARNESSES[row.harness].name,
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
        since: w.since,
        beforeAt: w.before?.at ?? null,
        beforeId: w.before?.id ?? null,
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

  constructor(db: WorkspaceDb) {
    const sqlite = db.$client;
    const pages = new PageChanges(db);
    this.#sources = [
      (w) => pages.read(w),
      sqlSource(sqlite.prepare(TASKS_SQL), taskEntry),
      sqlSource(sqlite.prepare(RUNS_SQL), runEntry),
    ];
    this.#pageProject = sqlite
      .prepare('SELECT project_id FROM live_pages WHERE id = ?')
      .pluck();
  }

  /** The project page `id` is in, if any. */
  projectOfPage(id: string): string | undefined {
    const found = this.#pageProject.get(id) as string | null | undefined;
    return found ?? undefined;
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
    const more =
      this.#read({ projectId, since: null, before: older, offset, limit: 1 })
        .length > 0;
    return { entries, more };
  }
}
