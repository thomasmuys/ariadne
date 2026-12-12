import { sprintDatesProblem, type Sprint } from '@ariadne/contracts';
import { and, asc, eq, ne } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { sprints, tasks } from '../db/schema.ts';
import type { TaskActivityLog } from './activity/log.ts';
import { inSprint } from './activity/reach.ts';
import { requireOpenSprint, requireSprint, toSprint } from './store/sprint.ts';
import { requireTask } from './store/queries.ts';
import { now, TaskError } from './store/rows.ts';

/** A sprint's name and dates, as `create` takes them. */
export interface SprintFields {
  name: string;
  startDate: string;
  endDate: string;
}

/**
 * Sprints: time boxes tasks are pulled into, and closed when they end.
 * Changes reach clients as task changes, through `changed`.
 */
export class SprintStore {
  #db: WorkspaceDb;
  #changed: (origin: unknown) => void;

  #activity: TaskActivityLog;

  constructor(
    db: WorkspaceDb,
    changed: (origin: unknown) => void,
    activity: TaskActivityLog,
  ) {
    this.#db = db;
    this.#changed = changed;
    this.#activity = activity;
  }

  /** Every sprint, open and closed, by first day. */
  list(): Sprint[] {
    return this.#db
      .select()
      .from(sprints)
      .orderBy(asc(sprints.startDate), asc(sprints.createdAt))
      .all()
      .map(toSprint);
  }

  create(fields: SprintFields, origin?: unknown): Sprint {
    checkDates(fields);
    const row = {
      id: randomUUID(),
      ...fields,
      closedAt: null,
      createdAt: now(),
    };
    this.#db.insert(sprints).values(row).run();
    this.#changed(origin);
    return toSprint(row);
  }

  /** Renames an open sprint or changes its dates. */
  update(
    id: string,
    fields: { [K in keyof SprintFields]?: string | undefined },
    origin?: unknown,
  ): Sprint {
    const sprint = this.#db.transaction((tx) => {
      const before = requireOpenSprint(tx, id);
      const next = {
        name: fields.name ?? before.name,
        startDate: fields.startDate ?? before.startDate,
        endDate: fields.endDate ?? before.endDate,
      };
      checkDates(next);
      tx.update(sprints).set(next).where(eq(sprints.id, id)).run();
      return { ...before, ...next };
    });
    this.#changed(origin);
    return toSprint(sprint);
  }

  /**
   * Closes an open sprint. Its tasks that are not done move to sprint
   * `carryTo`, or to the backlog when it is null; done ones stay.
   */
  close(
    id: string,
    carryTo: string | null,
    origin?: unknown,
  ): { sprint: Sprint; carried: number } {
    const result = this.#db.transaction((tx) => {
      const before = requireOpenSprint(tx, id);
      if (carryTo === id) {
        throw new TaskError('Pick another sprint for the tasks left over.');
      }
      if (carryTo !== null) requireOpenSprint(tx, carryTo);
      const at = now();
      const carried = this.#activity.around(tx, inSprint(tx, id), origin, () =>
        tx
          .update(tasks)
          .set({ sprintId: carryTo, updatedAt: at })
          .where(and(eq(tasks.sprintId, id), ne(tasks.status, 'done')))
          .returning({ id: tasks.id })
          .all(),
      ).length;
      tx.update(sprints).set({ closedAt: at }).where(eq(sprints.id, id)).run();
      return { sprint: toSprint({ ...before, closedAt: at }), carried };
    });
    this.#changed(origin);
    return result;
  }

  /** The assignments a sprint change can move, including subtasks. */
  assignments(): Map<string, string | null> {
    const rows = this.#db
      .select({ id: tasks.id, sprint: tasks.sprintId })
      .from(tasks)
      .all();
    return new Map(rows.map((row) => [row.id, row.sprint]));
  }

  /** Restore just the tasks moved by the reply. Moving a parent through
   * setFields would also move new or reassigned subtasks. */
  undo(
    before: Sprint | null,
    after: Sprint,
    moved: readonly {
      id: string;
      before: string | null;
      after: string | null;
    }[],
    origin: unknown,
  ): void {
    this.#db.transaction((tx) => {
      const current = toSprint(requireSprint(tx, after.id));
      if (!isDeepStrictEqual(current, after))
        throw new TaskError('That sprint has changed since.');
      if (before) {
        const { id, ...fields } = before;
        tx.update(sprints).set(fields).where(eq(sprints.id, id)).run();
      }
      const assigned = this.assignments();
      const restore = moved.filter((row) => assigned.get(row.id) === row.after);
      this.#activity.around(
        tx,
        restore.map((row) => row.id),
        origin,
        () => {
          for (const row of restore) {
            if (row.before) {
              const previous = requireSprint(tx, row.before);
              const task = requireTask(tx, row.id);
              if (
                task.kind === 'epic' ||
                (previous.closedAt && task.status !== 'done')
              )
                throw new TaskError(
                  'A task can no longer go back to that sprint.',
                );
            }
            tx.update(tasks)
              .set({ sprintId: row.before, updatedAt: now() })
              .where(eq(tasks.id, row.id))
              .run();
          }
        },
      );
      if (!before) {
        if (inSprint(tx, after.id).length)
          throw new TaskError('Other tasks have joined that sprint since.');
        tx.delete(sprints).where(eq(sprints.id, after.id)).run();
      }
    });
    this.#changed(origin);
  }

  /** Deletes a sprint, open or closed; its tasks go back to the backlog. */
  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      requireSprint(tx, id);
      this.#activity.around(tx, inSprint(tx, id), origin, () => {
        tx.update(tasks)
          .set({ sprintId: null, updatedAt: now() })
          .where(eq(tasks.sprintId, id))
          .run();
        tx.delete(sprints).where(eq(sprints.id, id)).run();
      });
    });
    this.#changed(origin);
    return id;
  }
}

function checkDates(dates: Pick<SprintFields, 'startDate' | 'endDate'>): void {
  const problem = sprintDatesProblem(dates);
  if (problem) throw new TaskError(problem);
}
