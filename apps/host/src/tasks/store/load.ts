import type { Task } from '@ariadne/contracts';
import { blockersOf } from './blocks.ts';
import { valuesOf } from './field-values.ts';
import { labelsOf } from './queries.ts';
import { toTask, type TaskRow, type Tx } from './rows.ts';

/**
 * Tasks from their rows, with their labels, custom field values and
 * blockers. Reads those for every task at once when `rows` is all of them.
 */
export function loadTasks(
  tx: Tx,
  rows: readonly TaskRow[],
  every = false,
): Task[] {
  const ids = every ? undefined : rows.map((row) => row.id);
  const labels = labelsOf(tx, ids);
  const values = valuesOf(tx, ids);
  const blockers = blockersOf(tx, ids);
  return rows.map((row) =>
    toTask(row, {
      labels: labels.get(row.id),
      fieldValues: values.get(row.id),
      blockedBy: blockers.get(row.id),
    }),
  );
}
