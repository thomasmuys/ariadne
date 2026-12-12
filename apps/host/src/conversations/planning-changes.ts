import {
  CustomField,
  PropertyChoice,
  SavedView,
  Sprint,
  TaskId,
  TaskLabel,
  TimeEntry,
} from '@ariadne/contracts';
import { isDeepStrictEqual as same } from 'node:util';
import { z } from 'zod';
import { USER_ORIGIN } from '../origins.ts';
import { TaskError, type TaskStore } from '../tasks/store.ts';
import type { NewChange } from './changes.ts';
import { field } from './tools.ts';

// The task view's narrower FieldChoice shape would strip the colour on reload.
const StoredField = CustomField.extend({ choices: z.array(PropertyChoice) });
const Assignment = z.object({
  id: TaskId,
  before: z.uuid().nullable(),
  after: z.uuid().nullable(),
});
const Change = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('label'),
    before: TaskLabel.nullable(),
    after: TaskLabel,
  }),
  z.object({
    type: z.literal('field'),
    before: StoredField.nullable(),
    after: StoredField,
    lost: z.array(z.object({ taskId: TaskId, value: z.uuid() })),
  }),
  z.object({ type: z.literal('view'), after: SavedView }),
  z.object({
    type: z.literal('sprint'),
    before: Sprint.nullable(),
    after: Sprint,
    moved: z.array(Assignment),
  }),
  z.object({
    type: z.literal('time'),
    added: TimeEntry.nullable(),
    stopped: TimeEntry.nullable(),
  }),
]);
type Change = z.infer<typeof Change>;
export const PlanningUndo = z.object({
  kind: z.literal('task-planned'),
  change: Change,
});

type Watcher = (
  stores: { tasks: TaskStore },
  args: unknown,
) => () => NewChange | undefined;

/** The one item added or edited by a call, if anything changed. */
function watch<T extends { id: string; name: string }>(
  list: () => T[],
  noun: string,
  change: (before: T | null, after: T) => Change,
  target?: string,
) {
  const before = new Map(list().map((row) => [row.id, row]));
  return (): NewChange | undefined => {
    const after = list().find((row) =>
      target ? row.id === target : !before.has(row.id),
    );
    if (!after) return undefined;
    const was = before.get(after.id) ?? null;
    const result = change(was, after);
    if (same(was, after) && !(result.type === 'sprint' && result.moved.length))
      return undefined;
    return {
      ref: { kind: 'tasks', id: after.id, title: after.name },
      summary: `${was ? 'Changed' : 'Created'} ${noun}`,
      undo: { kind: 'task-planned', change: result },
    };
  };
}

const label: Watcher = ({ tasks }, args) =>
  watch(
    () => tasks.labels(),
    'label',
    (before, after) => ({ type: 'label', before, after }),
    field(args, 'id'),
  );
const customField: Watcher = ({ tasks }, args) => {
  const id = field(args, 'id');
  const picks = id ? tasks.fields.picks(id) : new Map<string, string>();
  return watch(
    () => tasks.fields.list(),
    'task field',
    (before, after) => {
      const kept = new Set(after.choices.map((c) => c.id));
      const lost =
        after.type === 'choice'
          ? [...picks]
              .filter(([, value]) => !kept.has(value))
              .map(([taskId, value]) => ({ taskId, value }))
          : [];
      return { type: 'field', before, after, lost };
    },
    id,
  );
};

const sprint: Watcher = ({ tasks }, args) => {
  const was = tasks.sprints.assignments();
  return watch(
    () => tasks.sprints.list(),
    'sprint',
    (before, after) => {
      const moved = [];
      for (const [id, now] of tasks.sprints.assignments()) {
        const old = was.get(id);
        if (old !== undefined && old !== now)
          moved.push({ id, before: old, after: now });
      }
      return { type: 'sprint', before, after, moved };
    },
    field(args, 'id'),
  );
};

/** A timer switch both adds an entry and stops another task's timer. */
const time: Watcher = ({ tasks }, args) => {
  const { time } = tasks;
  const running = time.running()?.entry;
  const ref = field(args, 'task');
  let task;
  try {
    task = ref ? tasks.find(ref) : running && tasks.get(running.taskId);
  } catch (error) {
    if (error instanceof TaskError) return () => undefined;
    throw error;
  }
  if (!task) return () => undefined;
  const before = new Set(time.list(task.id).map((entry) => entry.id));
  return () => {
    const added =
      time.list(task.id).find((entry) => !before.has(entry.id)) ?? null;
    const stopped =
      running && time.running()?.entry.id !== running.id
        ? (time.list(running.taskId).find((entry) => entry.id === running.id) ??
          null)
        : null;
    if (!added && !stopped) return undefined;
    return {
      ref: { kind: 'task', id: task.id, title: `${task.key} ${task.title}` },
      summary: !added
        ? 'Stopped timer on'
        : added.endedAt
          ? 'Logged time on'
          : 'Started timer on',
      undo: { kind: 'task-planned', change: { type: 'time', added, stopped } },
    };
  };
};

export const PLANNING_WATCHERS: Record<string, Watcher | undefined> = {
  create_label: label,
  update_label: label,
  create_task_field: customField,
  update_task_field: customField,
  create_sprint: sprint,
  update_sprint: sprint,
  close_sprint: sprint,
  create_saved_view: ({ tasks }) =>
    watch(
      () => tasks.views.list(),
      'task view',
      (_, after) => ({ type: 'view', after }),
    ),
  log_time: time,
  start_timer: time,
  stop_timer: time,
};

/** Refuse to remove something that another edit now relies on. */
function unchanged(current: unknown, expected: unknown): void {
  if (!same(current, expected))
    throw new TaskError('That item has changed since.');
}

export function undoPlanning(tasks: TaskStore, change: Change): void {
  switch (change.type) {
    case 'time':
      tasks.time.undo(change.added, change.stopped);
      return;
    case 'sprint':
      tasks.sprints.undo(
        change.before,
        change.after,
        change.moved,
        USER_ORIGIN,
      );
      return;
    case 'view': {
      const { after } = change;
      unchanged(
        tasks.views.list().find((v) => v.id === after.id),
        after,
      );
      tasks.views.delete(after.id, USER_ORIGIN);
      return;
    }
    case 'label': {
      const { before, after } = change;
      unchanged(
        tasks.labels().find((l) => l.id === after.id),
        after,
      );
      if (before)
        tasks.updateLabel(
          after.id,
          { name: before.name, color: before.color },
          USER_ORIGIN,
        );
      else {
        if (
          tasks.list().some((task) => task.labels.includes(after.id)) ||
          tasks.views.list().some((v) => v.settings.filters.label === after.id)
        )
          throw new TaskError('That label is now in use.');
        tasks.deleteLabel(after.id, USER_ORIGIN);
      }
      return;
    }
    case 'field':
      tasks.fields.undo(change.before, change.after, change.lost, USER_ORIGIN);
      return;
  }
}
