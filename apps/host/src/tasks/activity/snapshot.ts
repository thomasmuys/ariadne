import {
  propertyValueText,
  type ActivityRef,
  type ActivityTaskRef,
  type TaskKind,
  type TaskPriority,
  type TaskRepeat,
  type TaskStatus,
} from '@ariadne/contracts';
import { and, inArray } from 'drizzle-orm';
import { properties } from '../../db/databases-schema.ts';
import {
  projects,
  sprints,
  taskBlocks,
  taskLabels,
  tasks,
} from '../../db/schema.ts';
import { linkWords } from '../../databases/link-input.ts';
import { blockersOf } from '../store/blocks.ts';
import { taskFields, valuesOf } from '../store/field-values.ts';
import { labelsOf } from '../store/queries.ts';
import type { Tx } from '../store/rows.ts';

/** A custom field's value as the task shows it. */
interface CustomSnapshot {
  field: ActivityRef;
  text: string;
}

/**
 * The fields of one task the activity follows, with every other thing it
 * points at named as it is now, so an entry still reads after a rename.
 */
export interface TaskSnapshot {
  ref: ActivityTaskRef;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  kind: TaskKind;
  repeat: TaskRepeat | null;
  project: ActivityRef | null;
  sprint: ActivityRef | null;
  parent: ActivityTaskRef | null;
  labels: ActivityRef[];
  blockedBy: ActivityTaskRef[];
  blocks: ActivityTaskRef[];
  /** By field id. */
  custom: Map<string, CustomSnapshot>;
}

/** `task` as a new task would be, with only its name and title kept. */
export function blankSnapshot(task: TaskSnapshot): TaskSnapshot {
  return {
    ref: task.ref,
    title: task.title,
    status: 'todo',
    priority: 'none',
    dueDate: null,
    kind: 'task',
    repeat: null,
    project: null,
    sprint: null,
    parent: null,
    labels: [],
    blockedBy: [],
    blocks: [],
    custom: new Map(),
  };
}

/** Names by id, for the rows of `table` with ids in `ids`. */
function namesOf(
  tx: Tx,
  table: typeof projects | typeof sprints | typeof taskLabels,
  ids: ReadonlySet<string>,
): Map<string, ActivityRef> {
  if (ids.size === 0) return new Map();
  const rows = tx
    .select({ id: table.id, name: table.name })
    .from(table)
    .where(inArray(table.id, [...ids]))
    .all();
  return new Map(rows.map((row) => [row.id, row]));
}

function taskRefsOf(
  tx: Tx,
  ids: ReadonlySet<string>,
): Map<string, ActivityTaskRef> {
  if (ids.size === 0) return new Map();
  const rows = tx
    .select({ id: tasks.id, number: tasks.number, title: tasks.title })
    .from(tasks)
    .where(inArray(tasks.id, [...ids]))
    .all();
  return new Map(
    rows.map((row) => [
      row.id,
      { id: row.id, key: `T-${row.number}`, title: row.title },
    ]),
  );
}

/** The tasks each of `ids` blocks, by blocker. */
function blockedOf(tx: Tx, ids: readonly string[]): Map<string, string[]> {
  const rows = tx
    .select({ blocker: taskBlocks.blockerId, blocked: taskBlocks.blockedId })
    .from(taskBlocks)
    .where(inArray(taskBlocks.blockerId, [...ids]))
    .all();
  const map = new Map<string, string[]>();
  for (const { blocker, blocked } of rows)
    map.set(blocker, [...(map.get(blocker) ?? []), blocked]);
  return map;
}

/** Task property values by task, as text, with their properties' names. */
function customOf(
  tx: Tx,
  ids: readonly string[],
): Map<string, Map<string, CustomSnapshot>> {
  const values = valuesOf(tx, ids);
  const fieldIds = new Set([...values.values()].flatMap(Object.keys));
  const fields =
    fieldIds.size === 0
      ? []
      : tx
          .select()
          .from(properties)
          .where(and(inArray(properties.id, [...fieldIds]), taskFields))
          .all();
  const byId = new Map(fields.map((field) => [field.id, field]));
  // Linked tasks and pages read by their titles, people by their names.
  const words =
    fieldIds.size === 0
      ? {}
      : linkWords(
          tx,
          [...values.values()].map((taskValues) => ({ values: taskValues })),
        );
  const result = new Map<string, Map<string, CustomSnapshot>>();
  for (const [taskId, taskValues] of values) {
    const shown = new Map<string, CustomSnapshot>();
    for (const [fieldId, value] of Object.entries(taskValues)) {
      const field = byId.get(fieldId);
      if (!field) continue;
      const text = propertyValueText(field, value, words);
      shown.set(fieldId, { field: { id: field.id, name: field.name }, text });
    }
    result.set(taskId, shown);
  }
  return result;
}

/** Every id in `lists`, once. */
const idsIn = (lists: Iterable<readonly string[]>) =>
  new Set([...lists].flat());

/** The values of `ids` in `map`, in the order of `ids`. */
const pick = <T>(map: ReadonlyMap<string, T>, ids: readonly string[]) =>
  ids.flatMap((id) => {
    const found = map.get(id);
    return found ? [found] : [];
  });

const lookup = <T>(map: ReadonlyMap<string, T>, id: string | null) =>
  (id === null ? undefined : map.get(id)) ?? null;

/** Snapshots of the tasks `ids` that exist, by id. */
export function snapshotTasks(
  tx: Tx,
  ids: Iterable<string>,
): Map<string, TaskSnapshot> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const rows = tx.select().from(tasks).where(inArray(tasks.id, wanted)).all();
  const found = rows.map((row) => row.id);
  const labels = labelsOf(tx, found);
  const blockers = blockersOf(tx, found);
  const blocked = blockedOf(tx, found);
  const custom = customOf(tx, found);
  const labelNames = namesOf(tx, taskLabels, idsIn(labels.values()));
  const projectNames = namesOf(
    tx,
    projects,
    new Set(rows.flatMap((row) => row.projectId ?? [])),
  );
  const sprintNames = namesOf(
    tx,
    sprints,
    new Set(rows.flatMap((row) => row.sprintId ?? [])),
  );
  const refs = taskRefsOf(
    tx,
    new Set([
      ...found,
      ...rows.flatMap((row) => row.parentId ?? []),
      ...idsIn(blockers.values()),
      ...idsIn(blocked.values()),
    ]),
  );
  const result = new Map<string, TaskSnapshot>();
  for (const row of rows) {
    result.set(row.id, {
      ref: { id: row.id, key: `T-${row.number}`, title: row.title },
      title: row.title,
      status: row.status,
      priority: row.priority,
      dueDate: row.dueDate,
      kind: row.kind,
      repeat: row.repeat,
      project: lookup(projectNames, row.projectId),
      sprint: lookup(sprintNames, row.sprintId),
      parent: lookup(refs, row.parentId),
      labels: pick(labelNames, labels.get(row.id) ?? []),
      blockedBy: pick(refs, blockers.get(row.id) ?? []),
      blocks: pick(refs, blocked.get(row.id) ?? []),
      custom: custom.get(row.id) ?? new Map<string, CustomSnapshot>(),
    });
  }
  return result;
}
