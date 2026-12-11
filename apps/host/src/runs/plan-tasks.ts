import type { Task } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import type { TaskStore } from '../tasks/store.ts';
import type { AgentRuns } from './runs.ts';

/** What Make tasks asks for: a task per title, maybe inside a new epic. */
export interface PlanTasks {
  id: string;
  titles: readonly string[];
  epic: string | null;
}

/**
 * Makes the tasks of a run's plan in the run's project, each linked back to
 * the run, all or nothing, and tells clients once. The epic, when asked
 * for, comes first.
 */
export function makePlanTasks(
  services: {
    db: WorkspaceDb;
    runs: Pick<AgentRuns, 'get'>;
    tasks: TaskStore;
  },
  { id, titles, epic }: PlanTasks,
  origin?: unknown,
): Task[] {
  const { db, runs, tasks } = services;
  const run = runs.get(id);
  return tasks.hold(() =>
    db.transaction(() => {
      const placement = { projectId: run.projectId, fromRun: run.id };
      const parent =
        epic === null
          ? undefined
          : tasks.create(epic, 'todo', origin, { ...placement, kind: 'epic' });
      const inside = parent
        ? { parentId: parent.id, fromRun: run.id }
        : placement;
      const made = titles.map((title) =>
        tasks.create(title, 'todo', origin, inside),
      );
      return parent ? [parent, ...made] : made;
    }),
  );
}
