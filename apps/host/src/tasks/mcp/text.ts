import {
  blockedTasks,
  progressOf,
  propertyValueText,
  repeatText,
  ROW_AUTHOR_NAMES,
  RowAuthor,
  type DatabaseRow,
  type LinkWords,
  type Property,
  type Task,
  TASK_STATUS_LABELS,
} from '@ariadne/contracts';
import { asRead, valueOf } from '@ariadne/database';
import type { TaskStore } from '../store.ts';

// How tasks show to agents: as plain text.

export const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
export const failure = (message: string) => ({
  ...text(message),
  isError: true,
});
export type ToolResult = ReturnType<typeof text>;

export const STATUS_LABEL = TASK_STATUS_LABELS;

/**
 * What task text needs to name things: labels by id, task properties in
 * order, the shown tasks as rows with their worked-out values (#1166), and
 * the titles and people their values link.
 */
export interface TaskNames {
  labels: ReadonlyMap<string, string>;
  fields: readonly Property[];
  rows: ReadonlyMap<string, DatabaseRow>;
  words: LinkWords;
}

/** The names of every label and task property, and of what `shown` links. */
export function taskNames(tasks: TaskStore, shown: readonly Task[]): TaskNames {
  const rows = tasks.fields.shown(shown.map((task) => task.id));
  return {
    labels: new Map(tasks.labels().map((label) => [label.id, label.name])),
    fields: tasks.fields.properties(),
    rows,
    words: tasks.fields.words([...rows.values()].map((row) => row.values)),
  };
}

/**
 * Priority, due date, labels, custom fields, parent, progress and blocking
 * links as `priority: high, due: 2026-12-11, labels: Bug, UI, Engine: Godot,
 * parent: T-3, subtasks: 2 of 4 done, blocked by: T-2 (to do), blocks: T-7`.
 * Parent, progress and links need `all`.
 */
export function fieldsText(
  task: Task,
  names: TaskNames,
  all: readonly Task[] = [],
): string {
  const parts: string[] = [];
  if (task.priority !== 'none') parts.push(`priority: ${task.priority}`);
  if (task.dueDate) parts.push(`due: ${task.dueDate}`);
  if (task.repeat) parts.push(`repeats: ${repeatText(task.repeat)}`);
  const labels = task.labels.map((id) => names.labels.get(id)).filter(Boolean);
  if (labels.length > 0) parts.push(`labels: ${labels.join(', ')}`);
  parts.push(...propertiesText(task, names));
  const parent = task.parentId && all.find((t) => t.id === task.parentId);
  if (parent) parts.push(`parent: ${parent.key}`);
  const { done, total } = progressOf(all, task.id);
  if (total > 0) {
    parts.push(
      `${task.kind === 'epic' ? 'tasks' : 'subtasks'}: ${done} of ${total} done`,
    );
  }
  const { blockers, blocked } = blockKeys(task, all);
  if (blockers) parts.push(`blocked by: ${blockers}`);
  if (blocked) parts.push(`blocks: ${blocked}`);
  return parts.join(', ');
}

/** Each of `task`'s properties with a value, as `Name: value`. */
function propertiesText(task: Task, names: TaskNames): string[] {
  const row = names.rows.get(task.id);
  if (!row) return [];
  return names.fields.flatMap((field) => {
    if (field.databaseId !== task.projectId) return [];
    const shown = valueText(field, row, names.words);
    return shown ? [`${field.name}: ${shown}`] : [];
  });
}

/** What task `row` holds for `field`, in words: authors by name (#1166). */
function valueText(field: Property, row: DatabaseRow, words: LinkWords) {
  const read = asRead(field);
  const value = valueOf(row, read);
  if (read.type === 'createdBy' || read.type === 'editedBy') {
    const author = RowAuthor.safeParse(value);
    return author.success ? ROW_AUTHOR_NAMES[author.data] : '';
  }
  return propertyValueText(read, value, words);
}

/** The keys on both sides of a task's blocking links, with each blocker's status. */
function blockKeys(task: Task, all: readonly Task[]) {
  const blockers = all
    .filter((t) => task.blockedBy.includes(t.id))
    .map((t) => `${t.key} (${STATUS_LABEL[t.status].toLowerCase()})`);
  const blocked = blockedTasks(all, task.id).map((t) => t.key);
  return { blockers: blockers.join(', '), blocked: blocked.join(', ') };
}

/**
 * A task's blocking links in words, such as `is blocked by T-3 (to do) and
 * blocks T-5`; empty without any.
 */
export function blocksText(task: Task, all: readonly Task[]): string {
  const { blockers, blocked } = blockKeys(task, all);
  return [
    blockers ? `is blocked by ${blockers}` : '',
    blocked ? `blocks ${blocked}` : '',
  ]
    .filter(Boolean)
    .join(' and ');
}

/** One task as a list line, with its fields and id. */
export function line(
  task: Task,
  names: TaskNames,
  all: readonly Task[],
): string {
  const fields = fieldsText(task, names, all);
  return `- ${task.key} [${task.status}${task.kind === 'epic' ? ', epic' : ''}] ${
    task.title || 'Untitled'
  }${fields ? ` {${fields}}` : ''} (id: ${task.id})`;
}

/**
 * Tasks as list lines. `all` must hold the tasks around them (see
 * `TaskStore.around`); it is every task when not given.
 */
export function lines(
  tasks: TaskStore,
  shown: readonly Task[],
  all: readonly Task[] = tasks.list(),
): string {
  const names = taskNames(tasks, shown);
  return shown.map((task) => line(task, names, all)).join('\n');
}
