import {
  LABEL_COLORS,
  type LabelColor,
  type Task,
  type TaskLabel,
  type TaskStatus,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../../db/index.ts';
import type { taskLabels, tasks } from '../../db/schema.ts';
import { RpcError } from '../../rpc.ts';

/** A request the client got wrong, such as a missing task. */
export class TaskError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

export type TaskRow = typeof tasks.$inferSelect;
export type LabelRow = typeof taskLabels.$inferSelect;

/** The database, or a transaction on it. */
export type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

const STATUS_ORDER: Record<TaskStatus, number> = { todo: 0, doing: 1, done: 2 };

export const now = () => new Date().toISOString();

/** Board order: by status (todo, doing, done), then position. */
export const boardOrder = (
  a: { status: TaskStatus; position: number },
  b: { status: TaskStatus; position: number },
) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.position - b.position;

export function toTask(row: TaskRow, labels: readonly string[] = []): Task {
  return {
    id: row.id,
    key: `T-${row.number}`,
    title: row.title,
    status: row.status,
    position: row.position,
    priority: row.priority,
    dueDate: row.dueDate,
    labels: [...labels],
    kind: row.kind,
    parentId: row.parentId,
    doneAt: row.doneAt,
    projectId: row.projectId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const toLabel = ({ id, name, color }: LabelRow): TaskLabel => ({
  id,
  name,
  color,
});

/** A label name as compared: spaces collapsed, any case. */
export const foldName = (name: string) =>
  name.replace(/\s+/g, ' ').trim().toLowerCase();

export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
  a.name.localeCompare(b.name);

/** The colour fewest labels have, first in palette order on a tie. */
export function leastUsed(colors: readonly LabelColor[]): LabelColor {
  const counts = new Map<LabelColor, number>();
  for (const color of colors) counts.set(color, (counts.get(color) ?? 0) + 1);
  // Gray is the quiet fallback, so it comes last.
  const order = [...LABEL_COLORS.filter((c) => c !== 'gray'), 'gray' as const];
  let best: LabelColor = order[0] ?? 'gray';
  for (const color of order) {
    if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color;
  }
  return best;
}
