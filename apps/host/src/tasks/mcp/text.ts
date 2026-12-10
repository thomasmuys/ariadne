import {
  fieldValueText,
  progressOf,
  type CustomField,
  type Task,
  type TaskStatus,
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

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/** What task text needs to name things: labels by id, custom fields in order. */
export interface TaskNames {
  labels: ReadonlyMap<string, string>;
  fields: readonly CustomField[];
}

/** The names of every label and custom field. */
export const taskNames = (tasks: TaskStore): TaskNames => ({
  labels: new Map(tasks.labels().map((label) => [label.id, label.name])),
  fields: tasks.fields.list(),
});

/**
 * Priority, due date, labels, custom fields, parent and progress as
 * `priority: high, due: 2026-12-11, labels: Bug, UI, Engine: Godot, parent:
 * T-3, subtasks: 2 of 4 done`.
 */
export function fieldsText(
  task: Task,
  names: TaskNames,
  all: readonly Task[] = [],
): string {
  const parts: string[] = [];
  if (task.priority !== 'none') parts.push(`priority: ${task.priority}`);
  if (task.dueDate) parts.push(`due: ${task.dueDate}`);
  const labels = task.labels.map((id) => names.labels.get(id)).filter(Boolean);
  if (labels.length > 0) parts.push(`labels: ${labels.join(', ')}`);
  for (const field of names.fields) {
    const value = task.fieldValues[field.id];
    if (value !== undefined) {
      parts.push(`${field.name}: ${fieldValueText(field, value)}`);
    }
  }
  const parent = task.parentId && all.find((t) => t.id === task.parentId);
  if (parent) parts.push(`parent: ${parent.key}`);
  const { done, total } = progressOf(all, task.id);
  if (total > 0) {
    parts.push(
      `${task.kind === 'epic' ? 'tasks' : 'subtasks'}: ${done} of ${total} done`,
    );
  }
  return parts.join(', ');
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

/** Tasks as list lines. */
export function lines(tasks: TaskStore, shown: readonly Task[]): string {
  const names = taskNames(tasks);
  const all = tasks.list();
  return shown.map((task) => line(task, names, all)).join('\n');
}
