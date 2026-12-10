import { progressOf, type Task, type TaskStatus } from '@ariadne/contracts';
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

/** Label names by id. */
export const labelNames = (tasks: TaskStore): ReadonlyMap<string, string> =>
  new Map(tasks.labels().map((label) => [label.id, label.name]));

/**
 * Priority, due date, labels, parent and progress as `priority: high, due:
 * 2026-12-11, labels: Bug, UI, parent: T-3, subtasks: 2 of 4 done`.
 */
export function fieldsText(
  task: Task,
  names: ReadonlyMap<string, string>,
  all: readonly Task[] = [],
): string {
  const parts: string[] = [];
  if (task.priority !== 'none') parts.push(`priority: ${task.priority}`);
  if (task.dueDate) parts.push(`due: ${task.dueDate}`);
  const labels = task.labels.map((id) => names.get(id)).filter(Boolean);
  if (labels.length > 0) parts.push(`labels: ${labels.join(', ')}`);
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
  names: ReadonlyMap<string, string>,
  all: readonly Task[],
): string {
  const fields = fieldsText(task, names, all);
  return `- ${task.key} [${task.status}${task.kind === 'epic' ? ', epic' : ''}] ${
    task.title || 'Untitled'
  }${fields ? ` {${fields}}` : ''} (id: ${task.id})`;
}

/** Tasks as list lines. */
export function lines(tasks: TaskStore, shown: readonly Task[]): string {
  const names = labelNames(tasks);
  const all = tasks.list();
  return shown.map((task) => line(task, names, all)).join('\n');
}
