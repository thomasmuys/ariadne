import {
  type FieldValues,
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

type PlainField = 'priority' | 'dueDate' | 'repeat' | 'remindAt';

/**
 * The priority, due date, repeat and reminder in `fields` that differ from
 * `before`. A reminder is stored as `toISOString` writes it, so reminders
 * compare as text.
 */
export function plainChanges(
  before: TaskRow,
  fields: { [K in PlainField]?: TaskRow[K] | undefined },
): Partial<Pick<TaskRow, PlainField>> {
  const set: Partial<Pick<TaskRow, PlainField>> = {};
  if (fields.priority !== undefined && fields.priority !== before.priority)
    set.priority = fields.priority;
  if (fields.dueDate !== undefined && fields.dueDate !== before.dueDate)
    set.dueDate = fields.dueDate;
  if (
    fields.repeat !== undefined &&
    JSON.stringify(fields.repeat) !== JSON.stringify(before.repeat)
  )
    set.repeat = fields.repeat;
  if (fields.remindAt !== undefined) {
    const remindAt = fields.remindAt && new Date(fields.remindAt).toISOString();
    if (remindAt !== before.remindAt) set.remindAt = remindAt;
  }
  return set;
}

/** What a task carries beyond its own row. */
export interface TaskExtras {
  labels?: readonly string[] | undefined;
  fieldValues?: FieldValues | undefined;
  blockedBy?: readonly string[] | undefined;
}

export function toTask(
  row: TaskRow,
  { labels = [], fieldValues = {}, blockedBy = [] }: TaskExtras = {},
): Task {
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
    sprintId: row.sprintId,
    fieldValues: { ...fieldValues },
    blockedBy: [...blockedBy],
    repeat: row.repeat,
    remindAt: row.remindAt,
    today:
      row.todayOn === null
        ? null
        : { day: row.todayOn, position: row.todayPosition ?? 0 },
    fromRun: row.fromRun,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const toLabel = ({ id, name, color }: LabelRow): TaskLabel => ({
  id,
  name,
  color,
});

/**
 * Collators made once: `localeCompare` with options makes one per call,
 * which made sorting the label links of 10,000 tasks take 300 ms (#706).
 */
const sameLetters = new Intl.Collator(undefined, { sensitivity: 'base' });
const exactly = new Intl.Collator();

/** By name, case and accents aside, then exactly (as `localeCompare`). */
export const byName = (a: { name: string }, b: { name: string }) =>
  sameLetters.compare(a.name, b.name) || exactly.compare(a.name, b.name);
