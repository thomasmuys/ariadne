import {
  descendantsOf,
  placeAt,
  TASK_STATUSES,
  type SubtasksOnDone,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/** Board order, as the host lists tasks: by status, then position. */
export function boardOrder(a: Task, b: Task): number {
  return (
    TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status) ||
    a.position - b.position
  );
}

/** Tasks per status, each in position order. */
export function groupByStatus(
  tasks: readonly Task[],
): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = { todo: [], doing: [], done: [] };
  for (const task of tasks) columns[task.status].push(task);
  for (const status of TASK_STATUSES) {
    columns[status].sort((a, b) => a.position - b.position);
  }
  return columns;
}

/**
 * The tasks after moving `id` to `index` within `status`, placed the way the
 * host places them: the index counts the other tasks in that status, and
 * the task takes a position between its new neighbours (`placeAt`).
 */
export function planMove(
  tasks: readonly Task[],
  id: string,
  status: TaskStatus,
  index: number,
): Task[] {
  const moved = tasks.find((task) => task.id === id);
  if (!moved) return [...tasks];
  const others = groupByStatus(tasks.filter((task) => task.id !== id))[status];
  const at = Math.min(index, others.length);
  const stays =
    moved.status === status &&
    (others[at - 1]?.position ?? -Infinity) < moved.position &&
    moved.position < (others[at]?.position ?? Infinity);
  if (stays) return [...tasks];
  const { position, shifted } = placeAt(others, at);
  return tasks.map((task) => {
    if (task.id === id) return { ...task, status, position };
    const next = shifted.get(task.id);
    return next === undefined ? task : { ...task, position: next };
  });
}

/**
 * Like `planMove`, and with `subtasks: 'done'` also moves every open task
 * inside `id` to the end of Done in board order, as the host does.
 */
export function planMoveWithSubtasks(
  tasks: readonly Task[],
  id: string,
  status: TaskStatus,
  index: number,
  subtasks: SubtasksOnDone | undefined,
): Task[] {
  let planned = planMove(tasks, id, status, index);
  if (status !== 'done' || subtasks !== 'done') return planned;
  const order = (task: Task) => TASK_STATUSES.indexOf(task.status);
  const open = descendantsOf(tasks, id)
    .filter((task) => task.status !== 'done')
    .sort((a, b) => order(a) - order(b) || a.position - b.position);
  for (const task of open) {
    planned = planMove(planned, task.id, 'done', Number.MAX_SAFE_INTEGER);
  }
  return planned;
}

/** Open tasks inside `id`, at any depth. */
export function openInside(tasks: readonly Task[], id: string): Task[] {
  return descendantsOf(tasks, id).filter((task) => task.status !== 'done');
}

/**
 * Where a card dropped at height `y` lands, given the vertical middles of the
 * other cards in that column, top to bottom.
 */
export function dropIndex(middles: readonly number[], y: number): number {
  let index = 0;
  while (index < middles.length && (middles[index] ?? 0) < y) index += 1;
  return index;
}

/**
 * `tasks` with each task in `changed` put in its place, and the ones the
 * host made along (the next copy of a repeating task) added at the end.
 */
export function withChanged(
  tasks: readonly Task[],
  changed: readonly Task[],
): Task[] {
  const byId = new Map(changed.map((task) => [task.id, task]));
  return [
    ...tasks.map((task) => byId.get(task.id) ?? task),
    ...addedTasks(tasks, changed),
  ];
}

/**
 * What a move's answer still brings when a later move is already on
 * screen: the copies it made, and the repeat each finished task handed on.
 */
export function copiesAndRepeats(
  tasks: readonly Task[],
  changed: readonly Task[],
): Task[] {
  const byId = new Map(changed.map((task) => [task.id, task]));
  return [
    ...tasks.flatMap((task) => {
      const answer = byId.get(task.id);
      return answer &&
        JSON.stringify(answer.repeat) !== JSON.stringify(task.repeat)
        ? [{ ...task, repeat: answer.repeat }]
        : [];
    }),
    ...addedTasks(tasks, changed),
  ];
}

/** The tasks in `changed` that `tasks` does not hold yet. */
function addedTasks(tasks: readonly Task[], changed: readonly Task[]): Task[] {
  const known = new Set(tasks.map((task) => task.id));
  return changed.filter((task) => !known.has(task.id));
}

/**
 * `task` with the fields a change of fields set on the host (`changed`):
 * priority, due date, labels, kind, parent, sprint, custom fields,
 * blockers, repeat and reminder, and only those. Its status may have moved
 * since, in a call still on its way.
 */
export function withFields(task: Task, changed: Task): Task {
  return {
    ...task,
    priority: changed.priority,
    dueDate: changed.dueDate,
    labels: changed.labels,
    kind: changed.kind,
    parentId: changed.parentId,
    sprintId: changed.sprintId,
    fieldValues: changed.fieldValues,
    blockedBy: changed.blockedBy,
    repeat: changed.repeat,
    remindAt: changed.remindAt,
  };
}
