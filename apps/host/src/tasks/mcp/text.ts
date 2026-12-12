import {
  blockedTasks,
  progressOf,
  propertyValueText,
  repeatText,
  type LinkWords,
  type Property,
  type Task,
  TASK_STATUS_LABELS,
} from '@ariadne/contracts';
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
 * order, and the titles and people their values link.
 */
export interface TaskNames {
  labels: ReadonlyMap<string, string>;
  fields: readonly Property[];
  words: LinkWords;
}

/** The names of every label and task property, and of what `shown` links. */
export const taskNames = (
  tasks: TaskStore,
  shown: readonly Task[],
): TaskNames => ({
  labels: new Map(tasks.labels().map((label) => [label.id, label.name])),
  fields: tasks.fields.properties(),
  words: tasks.fields.words(shown.map((task) => task.fieldValues)),
});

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
  for (const field of names.fields) {
    const value = task.fieldValues[field.id];
    const shown = propertyValueText(field, value, names.words);
    if (shown) parts.push(`${field.name}: ${shown}`);
  }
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
