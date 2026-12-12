import {
  MAX_SCHEDULES,
  type RunSchedule,
  type ScheduleWhen,
} from '@ariadne/contracts';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../../db/index.ts';
import { projects } from '../../db/schema.ts';
import { runSchedules } from '../../db/schedules-schema.ts';
import {
  isInside,
  normalizeFolder,
  type ProjectStore,
} from '../../projects.ts';
import { refuseArchived } from '../folders/folders.ts';
import { runTitle } from '../records/text.ts';
import { RunError } from '../run-error.ts';
import { nextRunAt } from './next-run.ts';

type Row = typeof runSchedules.$inferSelect;

/** A schedule as the user sets it, checked by the contract. */
export interface ScheduleInput {
  projectId: string;
  folder: string | null;
  prompt: string;
  harness: RunSchedule['harness'];
  model: string | null;
  permissionMode: RunSchedule['permissionMode'];
  queue: boolean;
  when: ScheduleWhen;
}

function scheduleOf(
  row: Row,
  archivedProject: string | null = null,
): RunSchedule {
  return {
    id: row.id,
    projectId: row.projectId,
    folder: row.folder,
    prompt: row.prompt,
    title: runTitle(row.prompt),
    harness: row.harness,
    model: row.model,
    permissionMode: row.permissionMode,
    queue: row.queue,
    when: { repeat: row.repeat, weekday: row.weekday, time: row.time },
    archivedProject,
    paused: row.paused || archivedProject !== null,
    nextRunAt: row.nextRunAt,
    lastRunId: row.lastRunId,
    lastRunAt: row.lastRunAt,
    problem: row.problem,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The columns a schedule's fields fill. */
function columnsOf(input: ScheduleInput) {
  const { when, ...run } = input;
  return { ...run, ...when };
}

/**
 * The workspace's schedules, and when each starts its next run. Starting the
 * runs is the `Scheduler`'s; this keeps the times and what came of them.
 */
export class ScheduleStore {
  readonly #db: WorkspaceDb;
  readonly #projects: ProjectStore;
  readonly #now: () => Date;

  #archived = new Map<string, string>();

  constructor(options: {
    db: WorkspaceDb;
    projects: ProjectStore;
    now: () => Date;
  }) {
    this.#db = options.db;
    this.#projects = options.projects;
    this.#now = options.now;
    this.syncProjects();
  }

  /**
   * Keep the user's pause flag intact. An enabled schedule with no next time
   * resumes on restore. Reconcile on startup too, including older workspaces.
   */
  syncProjects(): boolean {
    const archived = new Map<string, string>();
    const rows = this.#db
      .select({
        id: runSchedules.id,
        projectId: runSchedules.projectId,
        paused: runSchedules.paused,
        next: runSchedules.nextRunAt,
        repeat: runSchedules.repeat,
        weekday: runSchedules.weekday,
        time: runSchedules.time,
        name: projects.name,
        archivedAt: projects.archivedAt,
      })
      .from(runSchedules)
      .innerJoin(projects, eq(projects.id, runSchedules.projectId))
      .all();
    const now = this.#now();
    for (const row of rows) {
      const isArchived = row.archivedAt !== null;
      if (isArchived) archived.set(row.projectId, row.name);
      if (row.paused || isArchived === (row.next === null)) continue;
      const next = isArchived ? null : nextRunAt(row, now).toISOString();
      this.#set(row.id, { nextRunAt: next }, { touch: false });
    }
    const before = this.#archived;
    this.#archived = archived;
    return (
      before.size !== archived.size ||
      [...archived].some(([id, name]) => before.get(id) !== name)
    );
  }

  list(): RunSchedule[] {
    return this.#db
      .select()
      .from(runSchedules)
      .orderBy(asc(runSchedules.createdAt), sql`rowid`)
      .all()
      .map((row) => scheduleOf(row, this.#archived.get(row.projectId)));
  }

  get(id: string): RunSchedule {
    const row = this.#row(id);
    return scheduleOf(row, this.#archived.get(row.projectId));
  }

  create(input: ScheduleInput): RunSchedule {
    if (this.list().length >= MAX_SCHEDULES)
      throw new RunError(
        `Ariadne keeps at most ${MAX_SCHEDULES} schedules. Delete one first.`,
      );
    this.#check(input);
    const now = this.#now();
    const id = randomUUID();
    this.#db
      .insert(runSchedules)
      .values({
        id,
        ...columnsOf(input),
        paused: false,
        nextRunAt: nextRunAt(input.when, now).toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })
      .run();
    return this.get(id);
  }

  /** Changes a schedule's fields; a running one moves to its new next time. */
  update(id: string, input: ScheduleInput): RunSchedule {
    const row = this.#row(id);
    this.#check(input);
    const now = this.#now();
    this.#set(id, {
      ...columnsOf(input),
      nextRunAt: row.paused ? null : nextRunAt(input.when, now).toISOString(),
      // The new settings may well fix what stopped the last run.
      problem: null,
    });
    return this.get(id);
  }

  /** Pauses or resumes; a resumed one skips the times it missed. */
  setPaused(id: string, paused: boolean): RunSchedule {
    const row = this.#row(id);
    refuseArchived(this.#projects, row.projectId);
    if (row.paused === paused) return scheduleOf(row);
    const when = scheduleOf(row).when;
    this.#set(id, {
      paused,
      nextRunAt: paused ? null : nextRunAt(when, this.#now()).toISOString(),
    });
    return this.get(id);
  }

  delete(id: string): void {
    this.#row(id);
    this.#db.delete(runSchedules).where(eq(runSchedules.id, id)).run();
  }

  /** Schedules whose next run is due at `now`, soonest first. */
  due(now: Date): RunSchedule[] {
    return this.#db
      .select()
      .from(runSchedules)
      .where(
        and(
          eq(runSchedules.paused, false),
          lte(runSchedules.nextRunAt, now.toISOString()),
        ),
      )
      .orderBy(asc(runSchedules.nextRunAt))
      .all()
      .map((row) => scheduleOf(row));
  }

  /**
   * Moves a schedule that is still due at `now` on to its next time after
   * `now`, before its run starts, so a run is never started twice for one
   * time. Times missed while the computer was off fold into this one.
   * Returns the schedule as it stands now, to start from; undefined when it
   * was deleted, paused or moved to a later time since the check read it.
   */
  advance(id: string, now: Date): RunSchedule | undefined {
    const row = this.#db
      .select()
      .from(runSchedules)
      .where(
        and(
          eq(runSchedules.id, id),
          eq(runSchedules.paused, false),
          lte(runSchedules.nextRunAt, now.toISOString()),
        ),
      )
      .get();
    if (!row) return undefined;
    const schedule = scheduleOf(row);
    this.#set(
      id,
      { nextRunAt: nextRunAt(schedule.when, now).toISOString() },
      { touch: false },
    );
    return schedule;
  }

  /** What came of a run's start: the run, or why it could not start. */
  started(id: string, outcome: { runId: string } | { problem: string }): void {
    this.#set(
      id,
      'runId' in outcome
        ? {
            lastRunId: outcome.runId,
            lastRunAt: this.#now().toISOString(),
            problem: null,
          }
        : { problem: outcome.problem },
      { touch: false },
    );
  }

  /**
   * Refuses a schedule that could never start, as the user sets it. Whether
   * the folder is still there is checked at each start.
   */
  #check({ projectId, folder }: ScheduleInput): void {
    refuseArchived(this.#projects, projectId);
    // A missing project throws an error the user can read, not the foreign key's.
    const linked = this.#projects.get(projectId).folders.map((f) => f.path);
    if (linked.length === 0)
      throw new RunError('Link a folder to this project first');
    if (folder === null) {
      if (linked.length > 1)
        throw new RunError("Pick one of the project's folders");
    } else if (
      !linked.some((path) => isInside(normalizeFolder(folder), path))
    ) {
      throw new RunError('That folder is not linked to this project');
    }
  }

  #set(
    id: string,
    change: Partial<Row>,
    { touch = true }: { touch?: boolean } = {},
  ): void {
    this.#db
      .update(runSchedules)
      .set({
        ...change,
        ...(touch ? { updatedAt: this.#now().toISOString() } : {}),
      })
      .where(eq(runSchedules.id, id))
      .run();
  }

  #row(id: string): Row {
    const row = this.#db
      .select()
      .from(runSchedules)
      .where(eq(runSchedules.id, id))
      .get();
    if (!row) throw new RunError('That schedule no longer exists');
    return row;
  }
}
