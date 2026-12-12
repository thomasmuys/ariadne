import { z } from 'zod';
import { CustomFieldId, MAX_PROJECT_FIELDS } from './custom-fields.ts';
import { Property, PropertyValue, RowValues } from './databases.ts';
import { LabelColor } from './colors.ts';
import { listChange } from './list-changes.ts';
import { NoParams } from './no-params.ts';
import { ProjectId } from './projects.ts';
import { PageRef, YjsState, YjsUpdate } from './pages.ts';
import { SprintId } from './sprints.ts';
import { MAX_BLOCKERS } from './task-blocks.ts';
import { TaskRepeat } from './task-repeat.ts';

export const TaskId = z.uuid();
export type TaskId = z.infer<typeof TaskId>;

/** Where a task stands. The board shows one column per status, in this order. */
export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** Longest task title. */
export const MAX_TASK_TITLE_CHARS = 500;
export const TaskTitle = z.string().max(MAX_TASK_TITLE_CHARS);

/** How urgent a task is, from least to most. */
export const TASK_PRIORITIES = [
  'none',
  'low',
  'medium',
  'high',
  'urgent',
] as const;
export const TaskPriority = z.enum(TASK_PRIORITIES);
export type TaskPriority = z.infer<typeof TaskPriority>;

/** A due date as a calendar day (`2026-12-31`), without a time or zone. */
export const TaskDueDate = z.iso.date();

/** A reminder's moment, in UTC (`2026-12-10T08:00:00.000Z`). */
export const TaskRemindAt = z.iso.datetime();

export const TaskLabelId = z.uuid();
export type TaskLabelId = z.infer<typeof TaskLabelId>;

/** Where code links come from: local Git history, or GitHub. */
export const CodeLinkSource = z.enum(['commits', 'pullRequests']);
export type CodeLinkSource = z.infer<typeof CodeLinkSource>;

/**
 * A code link: a commit whose message, or a pull request whose title,
 * mentions a task's key.
 */
export const CodeLink = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('commit'),
    sha: z.string().regex(/^[0-9a-f]{40,64}$/),
    title: z.string(),
    author: z.string(),
    at: z.iso.datetime(),
    /** The commit on GitHub, when the repository's `origin` is there. */
    url: z.url().nullable(),
  }),
  z.object({
    kind: z.literal('pullRequest'),
    number: z.number().int().positive(),
    title: z.string(),
    url: z.url(),
    state: z.enum(['open', 'closed', 'merged']),
  }),
]);
export type CodeLink = z.infer<typeof CodeLink>;

/** A label's name: one line, no surrounding spaces. */
export const TaskLabelName = z
  .string()
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the label a name.').max(40));

/** A label tasks can carry. Names are unique, ignoring case. */
export const TaskLabel = z.object({
  id: TaskLabelId,
  name: z.string(),
  color: LabelColor,
});
export type TaskLabel = z.infer<typeof TaskLabel>;

/** Most labels one task can carry. */
export const MAX_TASK_LABELS = 20;

/**
 * What a task is. An epic groups other tasks; a task can have subtasks. The
 * deepest chain is epic, task, subtask.
 */
export const TASK_KINDS = ['task', 'epic'] as const;
export const TaskKind = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof TaskKind>;

/**
 * What happens to a task's open subtasks when it moves to Done: `done`
 * finishes them too, `open` leaves them as they are.
 */
export const SubtasksOnDone = z.enum(['done', 'open']);
export type SubtasksOnDone = z.infer<typeof SubtasksOnDone>;

/** A task's short handle, such as `T-12`. */
export const TaskKey = z.string().regex(/^T-\d+$/);

/**
 * Where a task chip points, in Markdown for agents:
 * `[T-12 Title](ariadne:task/<id>)`.
 */
export const TASK_LINK_PREFIX = 'ariadne:task/';

/**
 * A task chosen for Today: the day it was chosen for, and its place among
 * the others chosen (see `task-today.ts`).
 */
export const TaskToday = z.object({
  day: TaskDueDate,
  position: z.number().int(),
});
export type TaskToday = z.infer<typeof TaskToday>;

/** One task. Its description lives in a separate Yjs document, like a page's content. */
export const Task = z.object({
  id: TaskId,
  /** Short handle people and agents type, such as `T-12`. Never reused. */
  key: TaskKey,
  title: TaskTitle,
  status: TaskStatus,
  /**
   * Its place within its status: tasks sort by it, with room between them
   * (see `positionBetween`). It may be negative; only the order counts.
   */
  position: z.number().int(),
  priority: TaskPriority,
  /** The day it is due, or null. */
  dueDate: TaskDueDate.nullable(),
  /** Its labels' ids, ordered by label name. */
  labels: z.array(TaskLabelId),
  kind: TaskKind,
  /** The epic or task it belongs to, or null. */
  parentId: TaskId.nullable(),
  /** When it last moved to Done, or null while it is not done. */
  doneAt: z.iso.datetime().nullable(),
  /** The project it belongs to, or null. Subtasks share their parent's. */
  projectId: ProjectId.nullable(),
  /** The sprint it is pulled into, or null while it waits in the backlog. */
  sprintId: SprintId.nullable(),
  /**
   * Its values for its project's task properties, by property id, in the
   * shapes a database row's take (#1162): a date is `{ start }`.
   */
  fieldValues: RowValues,
  /** Its blockers' ids, in key order. It is blocked while one is not done. */
  blockedBy: z.array(TaskId).max(MAX_BLOCKERS),
  /** How it repeats once done, or null when it doesn't. */
  repeat: TaskRepeat.nullable(),
  /** When to remind the user about it, or null. Cleared once it fires. */
  remindAt: TaskRemindAt.nullable(),
  /** Its place in Today, or null when it was not chosen for it. */
  today: TaskToday.nullable(),
  /** The agent run whose plan it was made from, or null. */
  fromRun: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Task = z.infer<typeof Task>;

export const TaskMethods = {
  /** Every task, ordered by status then position. */
  'tasks.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Task),
  },
  /**
   * Adds a task at the end of its status, inside `parentId` if given, with
   * the priority, due date and reminder given.
   */
  'tasks.create': {
    params: z
      .object({
        title: TaskTitle.default(''),
        status: TaskStatus.default('todo'),
        kind: TaskKind.default('task'),
        parentId: TaskId.nullable().default(null),
        /** Without a parent; a task inside another takes its parent's. */
        projectId: ProjectId.nullable().default(null),
        priority: TaskPriority.optional(),
        dueDate: TaskDueDate.optional(),
        remindAt: TaskRemindAt.optional(),
      })
      .prefault({}),
    result: Task,
  },
  'tasks.rename': {
    params: z.object({ id: TaskId, title: TaskTitle }),
    result: Task,
  },
  /**
   * Moves a task to `status` at `index`. Moving it to Done with `subtasks:
   * 'done'` also moves every open task inside it to the end of Done. A task
   * that repeats and moves to Done leaves its next copy at the end of To do,
   * and passes its repeat on to it. Returns every task that changed, and
   * the copies made.
   */
  'tasks.move': {
    params: z.object({
      id: TaskId,
      status: TaskStatus,
      index: z.number().int().nonnegative(),
      subtasks: SubtasksOnDone.optional(),
    }),
    result: z.array(Task),
  },
  /**
   * Sets a task's priority, due date (null clears it), labels (the whole
   * set), kind, parent (null takes it out), project or sprint (null puts it
   * back in the backlog). Fields left out stay as they are. Making a task an
   * epic without naming a parent takes it out of its parent. A kind or parent
   * that breaks the epic, task, subtask chain is refused. Tasks inside it
   * move to its project too; a new parent brings its own project and sprint,
   * and a new project takes the task out of a parent in another one. Only an
   * open sprint takes tasks, and never an epic; the open tasks inside a task
   * follow it into a sprint, and an epic leaves its sprint. `fieldValues`
   * sets the custom fields named (null clears one); each must be a field of
   * the task's project. A task that changes project loses the values of its
   * old project's fields. `repeat` sets how it repeats (null stops it).
   * `remindAt` sets when to remind the user (null clears it).
   */
  'tasks.setFields': {
    params: z.object({
      id: TaskId,
      priority: TaskPriority.optional(),
      dueDate: TaskDueDate.nullable().optional(),
      labels: z.array(TaskLabelId).max(MAX_TASK_LABELS).optional(),
      kind: TaskKind.optional(),
      parentId: TaskId.nullable().optional(),
      projectId: ProjectId.nullable().optional(),
      sprintId: SprintId.nullable().optional(),
      fieldValues: z
        .record(CustomFieldId, PropertyValue.nullable())
        .refine((values) => Object.keys(values).length <= MAX_PROJECT_FIELDS, {
          error: `Set at most ${MAX_PROJECT_FIELDS} fields at once.`,
        })
        .optional(),
      repeat: TaskRepeat.nullable().optional(),
      remindAt: TaskRemindAt.nullable().optional(),
    }),
    result: Task,
  },
  /**
   * Takes every reminder that is due: clears it and returns the tasks that
   * are not done, for the desktop app to notify about. A reminder fires
   * once, so a second call returns nothing for it. Reminders due while no
   * app was there to take them wait for the next call.
   */
  'tasks.takeReminders': {
    params: NoParams,
    result: z.array(Task),
  },
  /** The next reminder on a task not done (ISO), or null: for the tray. */
  'tasks.nextReminder': { params: NoParams, result: z.string().nullable() },
  /**
   * Makes `blockerId` block `blockedId`, or stops it with `blocks: false`.
   * A task cannot block itself, nor a task that blocks it. Returns the
   * blocked task.
   */
  'tasks.setBlock': {
    params: z.object({
      blockerId: TaskId,
      blockedId: TaskId,
      blocks: z.boolean(),
    }),
    result: Task,
  },
  /** Every label, by name. */
  'taskLabels.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(TaskLabel),
  },
  /** Adds a label, or returns the one so named (any case). Colour optional. */
  'taskLabels.create': {
    params: z.object({ name: TaskLabelName, color: LabelColor.optional() }),
    result: TaskLabel,
  },
  /** Renames or recolours a label. */
  'taskLabels.update': {
    params: z.object({
      id: TaskLabelId,
      name: TaskLabelName.optional(),
      color: LabelColor.optional(),
    }),
    result: TaskLabel,
  },
  /** Deletes a label and takes it off every task. */
  'taskLabels.delete': {
    params: z.object({ id: TaskLabelId }),
    result: z.object({ deleted: TaskLabelId }),
  },
  /**
   * Moves a task and every task inside it to the trash, where
   * `tasks.untrash` brings them back. `deleted` lists the ids that left the
   * list, the task's own first.
   */
  'tasks.delete': {
    params: z.object({ id: TaskId }),
    result: z.object({ deleted: z.array(TaskId) }),
  },
  /** Every project's task properties, as database properties (#1172). */
  'tasks.properties': { params: NoParams, result: z.array(Property) },
  /** The description's full Yjs state. */
  'tasks.load': {
    params: z.object({ id: TaskId }),
    result: z.object({ state: YjsState }),
  },
  /** Applies a Yjs update to the description and stores the result. */
  'tasks.update': {
    params: z.object({ id: TaskId, update: YjsUpdate }),
    result: z.object({ updatedAt: z.iso.datetime() }),
  },
  /**
   * The description as Markdown, as agents read it, to start a Claude Code
   * run from the task. Empty when there is none.
   */
  'tasks.markdown': {
    params: z.object({ id: TaskId }),
    result: z.object({ markdown: z.string() }),
  },
  /** The pages that mention the task with a chip, by title. */
  'tasks.mentions': {
    params: z.object({ id: TaskId }),
    result: z.array(PageRef),
  },
  /**
   * Commits and pull requests that mention the task's key, from the linked
   * folders of its project (every project's, when it has none). Commits come
   * from Git on this computer; pull requests from GitHub, through the GitHub
   * CLI when it is signed in. Asked for separately, since GitHub is slower.
   */
  'tasks.codeLinks': {
    params: z.object({ id: TaskId, source: CodeLinkSource }),
    result: z.array(CodeLink),
  },
} as const;

/** Events the host pushes about tasks. */
export const TaskEvents = [
  /** Tasks, labels, sprints or custom fields were created, changed, moved or deleted. */
  z.object({
    type: z.literal('event'),
    event: z.literal('tasks.changed'),
    data: listChange(Task, TaskId),
  }),
  /** A reminder is due: the desktop app takes it with `tasks.takeReminders`. */
  z.object({
    type: z.literal('event'),
    event: z.literal('tasks.remindersDue'),
    data: z.object({}),
  }),
  /** A Yjs update to a task's description, made by someone else. */
  z.object({
    type: z.literal('event'),
    event: z.literal('task.updated'),
    data: z.object({
      id: TaskId,
      update: z.string(),
      by: z.literal('ai').optional(),
    }),
  }),
  /**
   * Pages started or stopped mentioning these tasks. Sent to every client,
   * including the one that made the change.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('taskMentions.changed'),
    data: z.object({ ids: z.array(TaskId) }),
  }),
] as const;

/** Shows tasks of a priority or higher; `none` shows those without one. */
export const PRIORITY_FILTERS = ['any', ...TASK_PRIORITIES] as const;
export type PriorityFilter = (typeof PRIORITY_FILTERS)[number];

/**
 * Shows tasks by due date: past due and not done, due today, due this week
 * (Monday to Sunday), due after this week, or without a date.
 */
export const DUE_FILTERS = [
  'any',
  'overdue',
  'today',
  'week',
  'later',
  'none',
] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/** A day as `YYYY-MM-DD` in local time. */
export function localDay(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The Monday and Sunday of the week that holds `today` (`YYYY-MM-DD`). */
export function weekOf(today: string): { start: string; end: string } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  // Noon UTC keeps the arithmetic clear of daylight saving changes.
  const day = new Date(Date.UTC(y, m - 1, d, 12));
  const fromMonday = (day.getUTCDay() + 6) % 7;
  const shift = (days: number) =>
    new Date(day.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  return { start: shift(-fromMonday), end: shift(6 - fromMonday) };
}

export function matchesPriority(
  priority: TaskPriority,
  filter: PriorityFilter,
): boolean {
  if (filter === 'any') return true;
  if (filter === 'none') return priority === 'none';
  return TASK_PRIORITIES.indexOf(priority) >= TASK_PRIORITIES.indexOf(filter);
}

export function matchesDue(
  task: Pick<Task, 'dueDate' | 'status'>,
  filter: DueFilter,
  today: string,
): boolean {
  const due = task.dueDate;
  switch (filter) {
    case 'any':
      return true;
    case 'none':
      return due === null;
    case 'overdue':
      return due !== null && due < today && task.status !== 'done';
    case 'today':
      return due === today;
    case 'week': {
      const { start, end } = weekOf(today);
      return due !== null && due >= start && due <= end;
    }
    case 'later':
      return due !== null && due > weekOf(today).end;
  }
}

/** What the hierarchy rules need to know about a task. */
export interface TaskNode {
  id: string;
  key: string;
  kind: TaskKind;
  parentId: string | null;
}

/** The tasks directly inside `id`, in the order given. */
export function childrenOf<T extends TaskNode>(
  tasks: readonly T[],
  id: string,
): T[] {
  return tasks.filter((task) => task.parentId === id);
}

/** Every task inside `id`, at any depth. */
export function descendantsOf<T extends TaskNode>(
  tasks: readonly T[],
  id: string,
): T[] {
  const found: T[] = [];
  const seen = new Set([id]);
  for (let i = -1; i < found.length; i += 1) {
    const parent = i < 0 ? id : (found[i] as T).id;
    for (const task of tasks) {
      if (task.parentId === parent && !seen.has(task.id)) {
        seen.add(task.id);
        found.push(task);
      }
    }
  }
  return found;
}

/** Whether one of task `id`'s parents, at any depth, is in `named`. */
export function insideAny(
  tasks: readonly { id: string; parentId: string | null }[],
  id: string,
  named: ReadonlySet<string>,
): boolean {
  const parentOf = new Map(tasks.map((task) => [task.id, task.parentId]));
  const seen = new Set<string>();
  for (let at = parentOf.get(id) ?? null; at !== null && !seen.has(at);) {
    if (named.has(at)) return true;
    seen.add(at);
    at = parentOf.get(at) ?? null;
  }
  return false;
}

/** How many of the tasks directly inside `id` are done, of how many. */
export function progressOf(
  tasks: readonly (TaskNode & { status: TaskStatus })[],
  id: string,
): { done: number; total: number } {
  const children = childrenOf(tasks, id);
  return {
    done: children.filter((task) => task.status === 'done').length,
    total: children.length,
  };
}

/** The epic a task sits in, at any depth, if any. An epic is not in itself. */
export function epicOf<T extends TaskNode>(
  tasks: readonly T[],
  task: TaskNode,
): T | undefined {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  let parent = task.parentId ? byId.get(task.parentId) : undefined;
  while (parent && !seen.has(parent.id)) {
    if (parent.kind === 'epic') return parent;
    seen.add(parent.id);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return undefined;
}

/**
 * Why `id` cannot become `kind` inside `parentId`, or undefined if it can.
 * The chain is at most epic, task, subtask: an epic sits at the top, and a
 * subtask (a task inside a task) has no tasks of its own.
 */
export function placementProblem(
  tasks: readonly TaskNode[],
  id: string,
  next: { kind: TaskKind; parentId: string | null },
): string | undefined {
  // Asked for every row of a long table: answer an epic without reading
  // the whole tree (#706).
  if (next.kind === 'epic') {
    if (!next.parentId) return undefined;
    return tasks.some((task) => task.id === next.parentId)
      ? 'An epic cannot sit inside another task.'
      : 'Parent task not found';
  }
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = childrenOf(tasks, id);
  const hasChildren = (task: TaskNode) =>
    tasks.some((t) => t.parentId === task.id);
  const parent = next.parentId ? byId.get(next.parentId) : undefined;
  if (next.parentId && !parent) return 'Parent task not found';
  if (parent) {
    if (parent.id === id) return 'A task cannot sit inside itself.';
    const seen = new Set<string>();
    for (
      let up: TaskNode | undefined = parent;
      up && !seen.has(up.id);
      up = up.parentId ? byId.get(up.parentId) : undefined
    ) {
      if (up.id === id) return `${parent.key} is inside this task already.`;
      seen.add(up.id);
    }
    if (parent.kind === 'task') {
      const grand = parent.parentId ? byId.get(parent.parentId) : undefined;
      if (grand?.kind === 'task') {
        return `${parent.key} is a subtask, and subtasks cannot have subtasks.`;
      }
      if (children.length > 0) {
        return 'A task with subtasks cannot become a subtask.';
      }
    }
  }
  // At the top or in an epic: its own tasks become subtasks.
  if (children.some(hasChildren)) {
    return 'Its tasks have subtasks of their own; only an epic can hold those.';
  }
  return undefined;
}

/** The tasks `id` could move inside, in the order given. */
export function parentOptions<T extends TaskNode>(
  tasks: readonly T[],
  id: string,
  kind: TaskKind,
): T[] {
  if (kind === 'epic') return [];
  return tasks.filter(
    (task) =>
      task.id !== id &&
      placementProblem(tasks, id, { kind, parentId: task.id }) === undefined,
  );
}
