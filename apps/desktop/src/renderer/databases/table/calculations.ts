import { Calculation } from '@ariadne/contracts';
import { calculationsFor, type Field } from '@ariadne/database';

/*
 * Which calculation each column's footer shows (#996), per database: kept
 * in the window's storage until views keep it (#997). Read entry by entry,
 * so one this build doesn't know drops only itself.
 */

const KEY = 'ariadne.databaseCalculations';

/** Most databases whose choices are kept; the oldest go first. */
const MAX_DATABASES = 200;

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

/** Keeps database `id`'s footer choices, newest last. */
export function writeCalculations(
  storage: Storage,
  id: string,
  choices: ColumnCalculations,
): void {
  const all = readAll(storage);
  delete all[id];
  if (choices.size > 0) all[id] = Object.fromEntries(choices);
  const ids = Object.keys(all);
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_DATABASES))) {
    delete all[old];
  }
  try {
    storage.setItem(KEY, JSON.stringify(all));
  } catch (error) {
    // A full storage keeps the choice for this session only.
    console.warn('[databases] could not keep the calculations', error);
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
