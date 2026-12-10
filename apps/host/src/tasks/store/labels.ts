import type { LabelColor, TaskLabel } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { taskLabels } from '../../db/schema.ts';
import {
  foldName,
  leastUsed,
  now,
  TaskError,
  toLabel,
  type LabelRow,
  type Tx,
} from './rows.ts';

/** Most labels a workspace can have; agents can make them too. */
export const MAX_LABELS = 200;

/**
 * The label called `name`, ignoring case, if there is one. Compared here
 * rather than in SQL, whose `lower()` folds only ASCII letters.
 */
export function findLabel(tx: Tx, name: string): TaskLabel | undefined {
  const wanted = foldName(name);
  const row = tx
    .select()
    .from(taskLabels)
    .all()
    .find((label) => foldName(label.name) === wanted);
  return row && toLabel(row);
}

/**
 * Adds a label, or finds the one already called `name` (ignoring case).
 * Without a colour, takes the least used one.
 */
export function insertLabel(
  tx: Tx,
  name: string,
  color: LabelColor | undefined,
): { label: TaskLabel; created: boolean } {
  const existing = findLabel(tx, name);
  if (existing) return { label: existing, created: false };
  const rows = tx.select().from(taskLabels).all();
  if (rows.length >= MAX_LABELS) {
    throw new TaskError(
      `There are already ${MAX_LABELS} labels. Delete some first.`,
    );
  }
  const row: LabelRow = {
    id: randomUUID(),
    name: name.trim(),
    color: color ?? leastUsed(rows.map((r) => r.color)),
    createdAt: now(),
  };
  tx.insert(taskLabels).values(row).run();
  return { label: toLabel(row), created: true };
}

/** Renames or recolours label `id`. A name another label has is refused. */
export function changeLabel(
  tx: Tx,
  id: string,
  fields: { name?: string | undefined; color?: LabelColor | undefined },
): TaskLabel {
  const row = tx.select().from(taskLabels).where(eq(taskLabels.id, id)).get();
  if (!row) throw new TaskError('Label not found');
  const name = fields.name?.trim() ?? row.name;
  const clash = findLabel(tx, name);
  if (clash && clash.id !== id)
    throw new TaskError(`There is already a label called ${clash.name}`);
  const next = { ...row, name, color: fields.color ?? row.color };
  tx.update(taskLabels)
    .set({ name: next.name, color: next.color })
    .where(eq(taskLabels.id, id))
    .run();
  return toLabel(next);
}
