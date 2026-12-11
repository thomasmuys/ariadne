import {
  TASK_PRIORITIES,
  weekOf,
  TASK_STATUSES,
  type CustomField,
  type Project,
  type Sprint,
  type Task,
  type TaskLabel,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import { fieldIdOf, fieldsInScope } from '../custom-fields/field-filters.ts';
import { foldedGroups } from './folded-groups.ts';
import {
  PRIORITY_LABELS,
  sortTasks,
  type ListGrouping,
  type TaskSort,
} from './task-fields.ts';
import { boardOrder, STATUS_LABELS } from './task-moves.ts';
import {
  scoped,
  visible,
  type TaskFieldChange,
  type TasksContext,
} from './tasks-context.ts';

/*
 * How the list groups its tasks (#820), as Linear's display options do: by
 * status, priority, project, label, epic, sprint, due date or a custom
 * choice field, or not at all. Pure, so the list, the keys that step
 * through it and the selection agree on what shows where.
 */

/** What moving a task into a group changes: its status, or some fields. */
export type GroupMove = { status: TaskStatus } | { fields: TaskFieldChange };

export interface ListGroup {
  /** Unique within its grouping: a status, a priority, an id or `none`. */
  key: string;
  name: string;
  /** The group's tasks, in the order chosen. */
  tasks: Task[];
  /** Draws the status's icon in the head. */
  status?: TaskStatus;
  /** Draws the priority's bars in the head. */
  priority?: TaskPriority;
  /**
   * What moving `task` here from the group keyed `from` changes, or
   * undefined when it can't go here (a closed sprint, a due date group that
   * names no one day, another project's field).
   */
  moveIn(task: Task, from?: string): GroupMove | undefined;
  /** Whether its + can start a new task in it. */
  adds: boolean;
}

/** What grouping reads besides the tasks. */
export interface GroupSource {
  /** The tasks to group, already filtered. */
  tasks: readonly Task[];
  /** Every task, for the epic each task falls under. */
  all: readonly Task[];
  /** The tasks of the project shown, whose epics are groups. */
  inScope: readonly Task[];
  labels: readonly TaskLabel[];
  sprints: readonly Sprint[];
  /** The custom fields of the project shown. */
  fields: readonly CustomField[];
  projects: readonly Project[];
  /** The project shown, which new tasks go to; undefined for all. */
  project: string | undefined;
  sort: TaskSort;
  today: string;
}

/**
 * `tasks` in the order `sort` gives. Manual order is the board's: by
 * status, then each task's place in it, since places are per status.
 */
export function inOrder(
  tasks: readonly Task[],
  sort: TaskSort,
  fields: readonly CustomField[],
): Task[] {
  const byBoard = [...tasks].sort(boardOrder);
  return sort === 'manual' ? byBoard : sortTasks(byBoard, sort, fields);
}

/** A group before its tasks are known. */
type Head = Omit<ListGroup, 'tasks' | 'adds'> & {
  /** False when a new task can't go in it; true when left out. */
  adds?: boolean;
};

/**
 * A way of grouping: its groups in order, and the keys of the groups each
 * task goes in (one, or one per label), each a key of `heads`. Each task
 * is placed once, so grouping stays linear in the number of tasks.
 */
interface Grouping {
  heads: Head[];
  keysOf(task: Task): readonly string[];
}

const setFields = (change: TaskFieldChange): GroupMove => ({ fields: change });

function byStatus(): Grouping {
  return {
    heads: TASK_STATUSES.map((status) => ({
      key: status,
      name: STATUS_LABELS[status],
      status,
      moveIn: () => ({ status }),
    })),
    keysOf: (task) => [task.status],
  };
}

function byPriority(): Grouping {
  return {
    // Urgent first, as Linear lists them; No priority last.
    heads: [...TASK_PRIORITIES].reverse().map((priority) => ({
      key: priority,
      name: PRIORITY_LABELS[priority],
      priority,
      moveIn: () => setFields({ priority }),
    })),
    keysOf: (task) => [task.priority],
  };
}

function byProject(source: GroupSource): Grouping {
  const known = new Set(source.projects.map((p) => p.id));
  // A project the window doesn't know yet still gets its group.
  const unknown = [
    ...new Set(
      source.tasks.flatMap((t) =>
        t.projectId && !known.has(t.projectId) ? [t.projectId] : [],
      ),
    ),
  ].map((id) => ({ id, name: 'Project' }));
  // A subtask goes where its parent goes, so it can't move alone.
  const moveTo = (projectId: string | null) => (task: Task) =>
    task.parentId === null ? setFields({ projectId }) : undefined;
  return {
    heads: [
      ...[...source.projects, ...unknown].map(({ id, name }) => ({
        key: id,
        name,
        moveIn: moveTo(id),
      })),
      { key: 'none', name: 'No project', moveIn: moveTo(null) },
    ],
    keysOf: (task) => [task.projectId ?? 'none'],
  };
}

/**
 * A group per label and one for tasks with none. A task with several
 * labels shows in each of their groups; moving it from one to another
 * swaps that label for the other.
 */
function byLabel(source: GroupSource): Grouping {
  const known = new Set(source.labels.map((label) => label.id));
  const into = (label: string) => (task: Task, from?: string) =>
    setFields({
      labels: [
        ...task.labels.filter((id) => id !== from && id !== label),
        label,
      ],
    });
  return {
    heads: [
      ...source.labels.map(({ id, name }) => ({
        key: id,
        name,
        moveIn: into(id),
      })),
      {
        key: 'none',
        name: 'No labels',
        moveIn: () => setFields({ labels: [] }),
      },
    ],
    keysOf: (task) => {
      const shown = task.labels.filter((id) => known.has(id));
      return shown.length > 0 ? shown : ['none'];
    },
  };
}

/**
 * Each task's epic, by id, or `none`: `laneOf` for every task at once, as
 * it reads the whole list on each call.
 */
function lanesOf(all: readonly Task[]): Map<string, string> {
  const byId = new Map(all.map((task) => [task.id, task]));
  const lanes = new Map<string, string>();
  const laneFor = (task: Task, depth = 0): string => {
    const known = lanes.get(task.id);
    if (known !== undefined) return known;
    const parent = task.parentId ? byId.get(task.parentId) : undefined;
    // Chains are at most three deep; the cap only guards a loop.
    const lane =
      task.kind === 'epic'
        ? task.id
        : parent && depth < 8
          ? parent.kind === 'epic'
            ? parent.id
            : laneFor(parent, depth + 1)
          : 'none';
    lanes.set(task.id, lane);
    return lane;
  };
  for (const task of all) laneFor(task);
  return lanes;
}

function byEpic(source: GroupSource): Grouping {
  const lanes = lanesOf(source.all);
  const byId = new Map(source.all.map((task) => [task.id, task]));
  const epics = source.inScope
    .filter((task) => task.kind === 'epic')
    .sort(boardOrder);
  const shown = new Set(epics.map((epic) => epic.id));
  // An epic heads its own group and can't go into another; a subtask goes
  // with its parent task, so only tasks at the top or right under an epic move.
  const into = (parentId: string | null) => (task: Task) => {
    const parent = task.parentId ? byId.get(task.parentId) : undefined;
    return task.kind === 'epic' || (parent && parent.kind !== 'epic')
      ? undefined
      : setFields({ parentId });
  };
  return {
    heads: [
      ...epics.map((epic) => ({
        key: epic.id,
        name: `${epic.key} ${epic.title || 'Untitled'}`,
        moveIn: into(epic.id),
      })),
      { key: 'none', name: 'No epic', moveIn: into(null) },
    ],
    keysOf: (task) => {
      const lane = lanes.get(task.id) ?? 'none';
      return [shown.has(lane) ? lane : 'none'];
    },
  };
}

/** Open sprints, and closed ones only while tasks are still in them. */
function bySprint(source: GroupSource): Grouping {
  const used = new Set(source.tasks.map((task) => task.sprintId));
  const sprints = source.sprints.filter(
    (sprint) => sprint.closedAt === null || used.has(sprint.id),
  );
  const shown = new Set(sprints.map((sprint) => sprint.id));
  return {
    heads: [
      ...sprints.map((sprint) => {
        const open = sprint.closedAt === null;
        return {
          key: sprint.id,
          name: sprint.name,
          moveIn: () => (open ? setFields({ sprintId: sprint.id }) : undefined),
          adds: open,
        };
      }),
      {
        key: 'none',
        name: 'Backlog',
        moveIn: () => setFields({ sprintId: null }),
      },
    ],
    keysOf: (task) => [
      task.sprintId && shown.has(task.sprintId) ? task.sprintId : 'none',
    ],
  };
}

/**
 * Due dates by how soon: overdue, today, the rest of this week, later,
 * past ones on finished tasks, and none. Only Today and No due date name
 * one date a moved task can take.
 */
function byDue({ today }: GroupSource): Grouping {
  const fixed = { moveIn: () => undefined, adds: false };
  const weekEnd = weekOf(today).end;
  return {
    heads: [
      { key: 'overdue', name: 'Overdue', ...fixed },
      {
        key: 'today',
        name: 'Today',
        moveIn: () => setFields({ dueDate: today }),
      },
      { key: 'week', name: 'This week', ...fixed },
      { key: 'later', name: 'Later', ...fixed },
      { key: 'past', name: 'Past', ...fixed },
      {
        key: 'none',
        name: 'No due date',
        moveIn: () => setFields({ dueDate: null }),
      },
    ],
    keysOf: ({ dueDate, status }) => {
      if (dueDate === null) return ['none'];
      if (dueDate < today) return [status === 'done' ? 'past' : 'overdue'];
      if (dueDate === today) return ['today'];
      return [dueDate <= weekEnd ? 'week' : 'later'];
    },
  };
}

/** A group per choice of a choice field, then tasks without one. */
function byChoice(field: CustomField, project: string | undefined): Grouping {
  // A new task goes to the project shown, which must be the field's.
  const adds = project === field.projectId;
  const choices = new Set(field.choices.map((choice) => choice.id));
  // Only tasks of the field's project can hold its values.
  const into = (choice: string | null) => (task: Task) =>
    task.projectId === field.projectId
      ? setFields({ fieldValues: { [field.id]: choice } })
      : undefined;
  return {
    heads: [
      ...field.choices.map((choice) => ({
        key: choice.id,
        name: choice.name,
        moveIn: into(choice.id),
        adds,
      })),
      { key: 'none', name: `No ${field.name}`, moveIn: into(null), adds },
    ],
    keysOf: (task) => {
      const held = task.fieldValues[field.id];
      return [typeof held === 'string' && choices.has(held) ? held : 'none'];
    },
  };
}

/** The choice fields the list can group by: those of the project shown. */
export function groupingFields(fields: readonly CustomField[]): CustomField[] {
  return fields.filter(
    (field) => field.type === 'choice' && field.choices.length > 0,
  );
}

const NO_GROUPING: Grouping = {
  heads: [
    { key: 'all', name: 'All tasks', moveIn: () => undefined, adds: false },
  ],
  keysOf: () => ['all'],
};

function groupingOf(grouping: ListGrouping, source: GroupSource): Grouping {
  const fieldId = fieldIdOf(grouping);
  if (fieldId !== undefined) {
    const field = source.fields.find((f) => f.id === fieldId);
    return field ? byChoice(field, source.project) : byStatus();
  }
  switch (grouping) {
    case 'status':
      return byStatus();
    case 'priority':
      return byPriority();
    case 'project':
      return byProject(source);
    case 'label':
      return byLabel(source);
    case 'epic':
      return byEpic(source);
    case 'sprint':
      return bySprint(source);
    case 'due':
      return byDue(source);
    case 'none':
      return NO_GROUPING;
  }
  return byStatus();
}

/**
 * The list's groups for `grouping`, every one of them (empty ones too), in
 * order, each with its tasks in the order `source.sort` gives. A grouping
 * by a field that is gone groups by status.
 */
export function groupTasks(
  grouping: ListGrouping,
  source: GroupSource,
): ListGroup[] {
  const { heads, keysOf } = groupingOf(grouping, source);
  const tasks = new Map<string, Task[]>(heads.map((head) => [head.key, []]));
  for (const task of inOrder(source.tasks, source.sort, source.fields)) {
    for (const key of keysOf(task)) tasks.get(key)?.push(task);
  }
  return heads.map(({ adds, ...head }) => ({
    ...head,
    tasks: tasks.get(head.key) ?? [],
    adds: adds ?? true,
  }));
}

/**
 * The list's groups for the view shown, every one, empty ones too, of the
 * tasks the filters let through, or of `tasks`.
 */
export function listGroups(
  context: TasksContext,
  tasks?: readonly Task[],
): ListGroup[] {
  if (tasks) return groupsOf(context, tasks);
  // Rendering, J and K, and the selection all ask: group once per change.
  const inputs = cacheInputs(context);
  const cached = cache.get(context);
  if (cached && inputs.every((input, at) => input === cached.inputs[at])) {
    return cached.groups;
  }
  const groups = groupsOf(context, visible(context));
  cache.set(context, { inputs, groups });
  return groups;
}

const cache = new WeakMap<
  TasksContext,
  { inputs: readonly unknown[]; groups: ListGroup[] }
>();

/** Everything the list's groups are made from; a new value means regroup. */
function cacheInputs(context: TasksContext): readonly unknown[] {
  return [
    context.tasks,
    context.filters,
    context.project,
    context.labels,
    context.sprints,
    context.fields,
    context.today(),
    context.projects(),
    context.archivedProjects(),
    // Pinned tasks stay in view; the set changes in place.
    [...context.pinned].join(),
  ];
}

function groupsOf(context: TasksContext, tasks: readonly Task[]): ListGroup[] {
  const inScope = scoped(context);
  return groupTasks(context.filters.listGroup, {
    tasks,
    all: context.tasks,
    inScope,
    labels: context.labels,
    sprints: context.sprints,
    fields: fieldsInScope(context.fields, context.project),
    projects:
      context.project === undefined
        ? context.projects()
        : context.projects().filter((p) => p.id === context.project),
    project: context.project,
    sort: context.filters.sort,
    today: context.today(),
  });
}

/** The groups the list shows: empty ones only when asked for. */
export function shownGroups(
  context: TasksContext,
  groups: readonly ListGroup[] = listGroups(context),
): ListGroup[] {
  return context.filters.emptyGroups || context.filters.listGroup === 'none'
    ? [...groups]
    : groups.filter((group) => group.tasks.length > 0);
}

/**
 * The tasks the list shows, top to bottom: none of a folded group's, and
 * a task in several groups (labels) only where it shows first.
 */
export function listOrder(context: TasksContext): string[] {
  const folded = foldedGroups(context);
  const ids = shownGroups(context)
    .filter((group) => !folded.has(group.key))
    .flatMap((group) => group.tasks.map((task) => task.id));
  return [...new Set(ids)];
}
