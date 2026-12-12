import { Calculation } from '@ariadne/contracts';
import { calculationsFor, type Field } from '@ariadne/database';

/*
 * Which calculation each column's footer shows (#996). Views keep them now
 * (#997); before, each window kept them per database in its storage, which
 * the database's first view takes over once. Read entry by entry, so one
 * this build doesn't know drops only itself.
 */

const KEY = 'ariadne.databaseCalculations';

/** Calculations by column (a property id, or `title`). */
export type ColumnCalculations = ReadonlyMap<string, Calculation>;

type Stored = Record<string, Record<string, string>>;

function readAll(storage: Storage): Stored {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Stored)
      : {};
  } catch {
    // Damaged storage: start over rather than fail the table.
    return {};
  }
}

/** Database `id`'s footer choices, those this build knows. */
export function readCalculations(
  storage: Storage,
  id: string,
): ColumnCalculations {
  const entry = readAll(storage)[id];
  const choices = new Map<string, Calculation>();
  if (!entry || typeof entry !== 'object') return choices;
  for (const [column, value] of Object.entries(entry)) {
    const parsed = Calculation.safeParse(value);
    if (parsed.success) choices.set(column, parsed.data);
  }
  return choices;
}

/** Forgets database `id`'s footer choices once a view has taken them. */
export function forgetCalculations(storage: Storage, id: string): void {
  const all = readAll(storage);
  if (!(id in all)) return;
  delete all[id];
  try {
    storage.setItem(KEY, JSON.stringify(all));
  } catch (error) {
    // A full storage: the view has them now, so a copy left is harmless.
    console.warn('[databases] could not forget the calculations', error);
  }
}

/** The calculation `field`'s footer shows, if one this type has is chosen. */
export function chosenFor(
  choices: ColumnCalculations,
  field: Field,
): Calculation | undefined {
  const chosen = choices.get(field.id);
  return chosen && calculationsFor(field.type).includes(chosen)
    ? chosen
    : undefined;
}
