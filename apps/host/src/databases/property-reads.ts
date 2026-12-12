import { linkedDatabase, rollupSetUp, type Property } from '@ariadne/contracts';
import {
  canBeRolledUp,
  canRollUp,
  fieldOf,
  formulaResults,
  rollupResult,
} from '@ariadne/database';
import { asc, eq, or } from 'drizzle-orm';
import { properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { PageError } from '../page-rows.ts';

/*
 * Reading a database's properties as stored (#933), each rollup with what
 * its values come to (#1140), which follows the property it reads, and
 * each formula with what it comes to or why it can't be worked out (#913).
 */

type PropertyRow = typeof properties.$inferSelect;
type Reader = Pick<WorkspaceDb, 'select'>;

/**
 * A stored property as views read it. A project's task property (#1162)
 * belongs to the database of the project's tasks, whose id is the
 * project's own.
 */
function toProperty(row: PropertyRow): Property {
  const owner = row.databaseId ?? row.projectId;
  if (owner === null) {
    // The schema's check gives every property one owner.
    throw new Error(`Property ${row.id} has no owner`);
  }
  return {
    id: row.id,
    databaseId: owner,
    name: row.name,
    type: row.type,
    options: row.options,
  };
}

/**
 * Database `databaseId`'s properties as stored, in order: a database
 * page's, or a project's tasks' when it is a project's id.
 */
export function storedProperties(tx: Reader, databaseId: string): Property[] {
  return tx
    .select()
    .from(properties)
    .where(
      or(
        eq(properties.databaseId, databaseId),
        eq(properties.projectId, databaseId),
      ),
    )
    .orderBy(asc(properties.position))
    .all()
    .map(toProperty);
}

/** Property `id` of database `databaseId` as stored, if it has it. */
export function storedProperty(
  tx: Reader,
  databaseId: string,
  id: string,
): Property | undefined {
  return storedProperties(tx, databaseId).find((p) => p.id === id);
}

/**
 * The property a rollup among `own` reads on the related rows, and the
 * relation it reads through: undefined when either is gone or changed.
 * Rows of a database and a project's tasks (#1166) read any property; any
 * task and any page only their title.
 */
export function rollupTarget(
  tx: Reader,
  own: readonly Property[],
  rollup: Property,
  read: (databaseId: string) => readonly Property[] = (id) =>
    storedProperties(tx, id),
) {
  const set = rollup.options.rollup;
  if (rollup.type !== 'rollup' || !set) return undefined;
  const relation = own.find(
    (p) => p.id === set.relationId && p.type === 'relation',
  );
  const links = relation?.options.relation;
  if (!relation || !links) return undefined;
  const linked = linkedDatabase(links);
  const stored = linked === undefined ? [] : read(linked);
  const raw = stored.find((p) => p.id === set.propertyId);
  // A rollup never reads another: its values aren't worked out there.
  if (raw && !canBeRolledUp(raw)) return undefined;
  const related = fieldOf(stored, set.propertyId);
  return related && { relation, links, related, fn: set.function };
}

/** `list` with each rollup's result filled in, when it can be worked out. */
function withResults(tx: Reader, list: Property[]): Property[] {
  if (!list.some((p) => p.type === 'rollup')) return list;
  const read = new Map<string, readonly Property[]>();
  const related = (id: string) => {
    const known = read.get(id) ?? storedProperties(tx, id);
    read.set(id, known);
    return known;
  };
  return list.map((property) => {
    const set = property.options.rollup;
    if (!set) return property;
    const stored = rollupSetUp(set);
    const target = rollupTarget(tx, list, property, related);
    const result =
      target && canRollUp(target.related, set.function)
        ? rollupResult(target.related, set.function)
        : undefined;
    return {
      ...property,
      options: {
        ...property.options,
        rollup: result ? { ...stored, result } : stored,
      },
    };
  });
}

/** `list` with each formula's result or problem filled in, after rollups'. */
function withFormulas(list: Property[]): Property[] {
  if (!list.some((p) => p.type === 'formula')) return list;
  const found = formulaResults(list);
  return list.map((property) => {
    const set = property.options.formula;
    const known = found.get(property.id);
    if (!set || !known) return property;
    return {
      ...property,
      options: {
        ...property.options,
        formula: { expression: set.expression, ...known },
      },
    };
  });
}

/**
 * Database `databaseId`'s properties, in order, rollups' and formulas'
 * results known.
 */
export function propertiesOf(tx: Reader, databaseId: string): Property[] {
  return withFormulas(withResults(tx, storedProperties(tx, databaseId)));
}

export function requireProperty(tx: Reader, id: string): Property {
  const row = tx.select().from(properties).where(eq(properties.id, id)).get();
  if (!row) throw new PageError('Property not found');
  return toProperty(row);
}
