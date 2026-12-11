import { descendantsOf, weekOf, type Task } from '@ariadne/contracts';

/** How many of some tasks are done, of how many. */
export interface Tally {
  done: number;
  total: number;
}

/** An epic of the project and how far along the tasks inside it are. */
export interface EpicProgress extends Tally {
  epic: Task;
}

/** How a project is going, as its home shows it. */
export interface ProjectProgress extends Tally {
  /** Open epics in board order, then finished ones. */
  epics: EpicProgress[];
  /**
   * Open tasks due by the end of this week (Monday to Sunday), overdue
   * ones too, soonest first.
   */
  due: Task[];
}

function tally(tasks: readonly Task[]): Tally {
  return {
    done: tasks.filter((task) => task.status === 'done').length,
    total: tasks.length,
  };
}

/**
 * A project's progress from its tasks: open against done (epics aside,
 * since their tasks count), each epic's share of tasks done, and what is
 * due this week. `today` is the user's day, `YYYY-MM-DD`.
 */
export function projectProgress(
  tasks: readonly Task[],
  projectId: string,
  today: string,
): ProjectProgress {
  const own = tasks.filter((task) => task.projectId === projectId);
  const epics = own
    .filter((task) => task.kind === 'epic')
    .map((epic) => ({ epic, ...tally(descendantsOf(own, epic.id)) }))
    .sort(
      (a, b) =>
        Number(a.epic.status === 'done') - Number(b.epic.status === 'done') ||
        a.epic.position - b.epic.position,
    );
  const { end } = weekOf(today);
  const due = own
    .filter(
      (task) =>
        task.status !== 'done' && task.dueDate !== null && task.dueDate <= end,
    )
    .sort(
      (a, b) =>
        (a.dueDate ?? '').localeCompare(b.dueDate ?? '') ||
        a.position - b.position,
    );
  return {
    ...tally(own.filter((task) => task.kind !== 'epic')),
    epics,
    due,
  };
}
