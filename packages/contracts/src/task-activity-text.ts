import type {
  ActivityTaskRef,
  TaskActivityChange,
  TaskActivityEntry,
  TaskActor,
} from './task-activity.ts';
import { repeatText } from './task-repeat.ts';
import type { TaskPriority, TaskStatus } from './tasks.ts';

/** A status as the app names it. */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

const PRIORITY_WORDS: Record<TaskPriority, string> = {
  none: 'no priority',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

/** How a reader shows a day (`2026-12-31`); ISO by default. */
export type DayText = (day: string) => string;

/** A task as an entry names it: its key and title. */
export const taskRefText = ({ key, title }: ActivityTaskRef): string =>
  title ? `${key} “${title}”` : key;

/** `a`, `a and b`, `a, b and c`. */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}

/** What joined and left a set, such as `added Bug and removed UI`. */
function setText(
  { added, removed }: { added: string[]; removed: string[] },
  words: { add: string; remove: string },
): string {
  return listText([
    ...(added.length > 0 ? [`${words.add} ${listText(added)}`] : []),
    ...(removed.length > 0 ? [`${words.remove} ${listText(removed)}`] : []),
  ]);
}

const labelNoun = (count: number) => (count === 1 ? 'label' : 'labels');

type Change<F extends TaskActivityChange['field']> = Extract<
  TaskActivityChange,
  { field: F }
>;

/** Each field's change in words; see `activityChangeText`. */
const PHRASES: {
  [F in TaskActivityChange['field']]: (
    change: Change<F>,
    day: DayText,
  ) => string;
} = {
  title: ({ from, to }) =>
    from ? `renamed it from “${from}” to “${to}”` : `named it “${to}”`,
  status: ({ from, to }) =>
    `moved it from ${TASK_STATUS_LABELS[from]} to ${TASK_STATUS_LABELS[to]}`,
  priority: ({ from, to }) =>
    to === 'none'
      ? `removed the priority (was ${PRIORITY_WORDS[from]})`
      : `set the priority to ${PRIORITY_WORDS[to]}`,
  dueDate: ({ from, to }, day) =>
    to === null
      ? `removed the due date (was ${day(from ?? '')})`
      : `set the due date to ${day(to)}`,
  kind: ({ to }) => (to === 'epic' ? 'made it an epic' : 'made it a task'),
  repeat: ({ to }) =>
    to === null ? 'stopped it repeating' : `set it to repeat ${repeatText(to)}`,
  project: ({ from, to }) =>
    to === null
      ? `took it out of ${from?.name ?? 'its project'}`
      : `moved it to ${to.name}`,
  sprint: ({ from, to }) =>
    to === null
      ? `moved it to the backlog from ${from?.name ?? 'its sprint'}`
      : `put it in ${to.name}`,
  parent: ({ from, to }) =>
    to === null
      ? `took it out of ${from ? taskRefText(from) : 'its parent'}`
      : `put it inside ${taskRefText(to)}`,
  labels: ({ added, removed }) =>
    setText(
      { added: added.map((l) => l.name), removed: removed.map((l) => l.name) },
      {
        add: `added the ${labelNoun(added.length)}`,
        remove: `removed the ${labelNoun(removed.length)}`,
      },
    ),
  blockedBy: ({ added, removed }) =>
    setText(
      { added: added.map(taskRefText), removed: removed.map(taskRefText) },
      { add: 'marked it blocked by', remove: 'unblocked it from' },
    ),
  blocks: ({ added, removed }) =>
    setText(
      { added: added.map(taskRefText), removed: removed.map(taskRefText) },
      { add: 'marked it blocking', remove: 'stopped it blocking' },
    ),
  custom: ({ custom, to }) =>
    to === null ? `cleared ${custom.name}` : `set ${custom.name} to ${to}`,
  repeatedAs: ({ task }) =>
    `finished this repeat; the next one is ${taskRefText(task)}`,
};

/**
 * One change in words, as the rest of a sentence that starts with who made
 * it: `moved it from To do to Doing`.
 */
export function activityChangeText(
  change: TaskActivityChange,
  day: DayText = (value) => value,
): string {
  // TypeScript cannot pair the field with its phrase; the table's type does.
  const phrase = PHRASES[change.field] as (
    change: TaskActivityChange,
    day: DayText,
  ) => string;
  return phrase(change, day);
}

/** Who made a change, as a sentence starts: `You`, `The assistant`. */
export function actorText(actor: TaskActor): string {
  switch (actor.kind) {
    case 'user':
      return 'You';
    case 'assistant':
      return 'The assistant';
    case 'agent':
      return actor.name ?? 'An agent';
  }
}

/** What an entry says beyond its changes: `created the task`. */
export function activityKindText(entry: TaskActivityEntry): string {
  switch (entry.kind) {
    case 'created':
      return entry.repeatOf
        ? `made it as the next repeat of ${taskRefText(entry.repeatOf)}`
        : 'created the task';
    case 'trashed':
      return 'moved it to the trash';
    case 'restored':
      return 'restored it from the trash';
    case 'commented':
      return entry.comment?.deletedAt
        ? 'wrote a comment, since deleted'
        : 'commented';
    case 'changed':
      return '';
  }
}

/** An entry as one plain line, for agents: who, what, then each change. */
export function activityEntryText(
  entry: TaskActivityEntry,
  day?: DayText,
): string {
  const parts = [
    activityKindText(entry),
    ...entry.changes.map((change) => activityChangeText(change, day)),
  ].filter(Boolean);
  return `${actorText(entry.actor)} ${listText(parts)}.`;
}
