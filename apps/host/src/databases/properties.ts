import {
  hasChoices,
  isEmptyValue,
  isSetByAriadne,
  MAX_DATABASE_PROPERTIES,
  MAX_PROPERTY_CHOICES,
  nextChoiceColor,
  propertyValueProblem,
  type Property,
  type PropertyChoice,
  type PropertyOptions,
  type PropertyType,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { pagePropertyValues, properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { authorOf } from '../origins.ts';
import { live, now, PageError, requireLive, type Tx } from '../page-rows.ts';
import { authorsOf, noteAuthor } from './authors.ts';
import { databasesAmong } from './store.ts';

type PropertyRow = typeof properties.$inferSelect;
type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

/** What changed, for telling clients: a database's properties, or rows' values. */
export interface DatabaseChange {
  databaseId: string;
  /** The rows whose values changed; null when the properties did. */
  rows: string[] | null;
  origin: unknown;
}

function toProperty(row: PropertyRow): Property {
  if (row.databaseId === null) {
    // Callers read a database's properties only.
    throw new Error(`Property ${row.id} belongs to tasks, not a database`);
  }
  return {
    id: row.id,
    databaseId: row.databaseId,
    name: row.name,
    type: row.type,
    options: row.options,
  };
}

/** A status's options when it is added: not started, under way, done. */
function statusChoices(): PropertyChoice[] {
  return [
    { name: 'Not started', color: 'gray', group: 'todo' },
    { name: 'In progress', color: 'blue', group: 'doing' },
    { name: 'Done', color: 'green', group: 'done' },
  ].map((choice) => ({ id: randomUUID(), ...choice }) as PropertyChoice);
}

/** What a new property of `type` starts with; a number keeps its format. */
function startingOptions(
  type: PropertyType,
  given: NumberOptions = {},
): PropertyOptions {
  if (type === 'status') return { choices: statusChoices() };
  if (type === 'number') return { ...given };
  return hasChoices(type) ? { choices: [] } : {};
}

export const sameName = (a: string, b: string) =>
  a.toLocaleLowerCase() === b.toLocaleLowerCase();

/**
 * A database's properties and its rows' values (#933). A row is a live
 * subpage of a database in use. Values live beside the pages, not in their
 * documents, so a view can filter and sort many rows in one query.
 */
export class RowPropertyStore {
  #db: WorkspaceDb;
  #changed: (change: DatabaseChange) => void;

  constructor(db: WorkspaceDb, changed: (change: DatabaseChange) => void) {
    this.#db = db;
    this.#changed = changed;
  }

  /**
   * A row page's properties and values, or null when page `id` is not a
   * row of a database. When this row has no ID yet, every row without one
   * gets its number now, in order, and the other views hear of it.
   */
  row(id: string): RowProperties | null {
    let numbered: string | undefined;
    const answer = this.#db.transaction((tx) => {
      const databaseId = databaseOf(tx, id);
      if (databaseId === undefined) return null;
      if (giveIds(tx, databaseId, id)) numbered = databaseId;
      return readRow(tx, id, databaseId);
    });
    if (numbered)
      this.#changed({ databaseId: numbered, rows: null, origin: undefined });
    return answer;
  }

  /** Sets a row's value for a property; null takes it off. */
  setValue(
    rowId: string,
    propertyId: string,
    value: PropertyValue | null,
    origin?: unknown,
  ): RowProperties {
    const { row, databaseId, changed } = this.#db.transaction((tx) => {
      const databaseId = databaseOf(tx, rowId);
      if (databaseId === undefined) {
        throw new PageError('That page is not a row of a database.');
      }
      const property = requireProperty(tx, propertyId);
      if (property.databaseId !== databaseId) {
        throw new PageError(
          `${property.name} is a property of another database.`,
        );
      }
      const changed = writeValue(tx, rowId, property, value);
      if (changed) {
        tx.update(pages)
          .set({ updatedAt: now() })
          .where(eq(pages.id, rowId))
          .run();
        noteAuthor(tx, rowId, authorOf(origin));
      }
      return { row: readRow(tx, rowId, databaseId), databaseId, changed };
    });
    if (changed) this.#changed({ databaseId, rows: [rowId], origin });
    return row;
  }

  /** Adds a property at the end of database `databaseId`'s properties. */
  addProperty(
    databaseId: string,
    {
      name,
      type,
      options,
    }: {
      name: string;
      type: PropertyType;
      options?: NumberOptions | undefined;
    },
    origin?: unknown,
  ): Property {
    const added = this.#db.transaction((tx) => {
      requireLive(tx, databaseId);
      if (!databasesAmong(tx, [databaseId]).has(databaseId)) {
        throw new PageError('That page is not a database.');
      }
      const siblings = propertiesOf(tx, databaseId);
      if (siblings.length >= MAX_DATABASE_PROPERTIES) {
        throw new PageError(
          `A database can have ${MAX_DATABASE_PROPERTIES} properties. Delete one first.`,
        );
      }
      if (siblings.some((p) => sameName(p.name, name))) {
        throw new PageError(`This database already has ${name}.`);
      }
      const row: PropertyRow = {
        id: randomUUID(),
        projectId: null,
        databaseId,
        name,
        type,
        options: startingOptions(type, options),
        position: siblings.length,
        createdAt: now(),
      };
      tx.insert(properties).values(row).run();
      if (type === 'id') giveIds(tx, databaseId);
      return toProperty(row);
    });
    this.#changed({ databaseId, rows: null, origin });
    return added;
  }

  /**
   * Adds an option to a select, multi-select or status property, at the end.
   * An option of that name already there is returned as it is.
   */
  addChoice(
    propertyId: string,
    name: string,
    origin?: unknown,
  ): PropertyChoice {
    const { choice, databaseId, added } = this.#db.transaction((tx) => {
      const property = requireProperty(tx, propertyId);
      if (!hasChoices(property.type)) {
        throw new PageError(`${property.name} has no options.`);
      }
      const choices = property.options.choices ?? [];
      const found = choices.find((c) => sameName(c.name, name));
      if (found) {
        return { choice: found, databaseId: property.databaseId, added: false };
      }
      if (choices.length >= MAX_PROPERTY_CHOICES) {
        throw new PageError(
          `${property.name} can have ${MAX_PROPERTY_CHOICES} options. Delete one first.`,
        );
      }
      const choice: PropertyChoice = {
        id: randomUUID(),
        name,
        color: nextChoiceColor(choices),
        ...(property.type === 'status' ? { group: 'todo' as const } : {}),
      };
      tx.update(properties)
        .set({
          options: { ...property.options, choices: [...choices, choice] },
        })
        .where(eq(properties.id, propertyId))
        .run();
      return { choice, databaseId: property.databaseId, added: true };
    });
    if (added) this.#changed({ databaseId, rows: null, origin });
    return choice;
  }
}

/** The database page `id` is a row of, if it is a live row of one in use. */
function databaseOf(tx: Tx, id: string): string | undefined {
  const page = tx
    .select({ parentId: pages.parentId })
    .from(pages)
    .where(and(eq(pages.id, id), live))
    .get();
  const parentId = page?.parentId;
  if (parentId === null || parentId === undefined) return undefined;
  return databasesAmong(tx, [parentId]).has(parentId) ? parentId : undefined;
}

export function propertiesOf(tx: Tx, databaseId: string): Property[] {
  return tx
    .select()
    .from(properties)
    .where(eq(properties.databaseId, databaseId))
    .orderBy(asc(properties.position))
    .all()
    .map(toProperty);
}

export function requireProperty(tx: Tx, id: string): Property {
  const row = tx.select().from(properties).where(eq(properties.id, id)).get();
  if (row?.databaseId == null) {
    throw new PageError('Property not found');
  }
  return toProperty(row);
}

/** Stores a row's value, or takes it off for null. Returns whether it changed. */
function writeValue(
  tx: Tx,
  rowId: string,
  property: Property,
  value: PropertyValue | null,
): boolean {
  const where = and(
    eq(pagePropertyValues.pageId, rowId),
    eq(pagePropertyValues.propertyId, property.id),
  );
  // Ariadne's own values (an ID) are never cleared or set by a caller.
  if (isSetByAriadne(property.type)) {
    throw new PageError(`${property.name} is set by Ariadne.`);
  }
  const had = tx.select().from(pagePropertyValues).where(where).get();
  if (value === null || isEmptyValue(value)) {
    if (!had) return false;
    tx.delete(pagePropertyValues).where(where).run();
    return true;
  }
  const problem = propertyValueProblem(property, value);
  if (problem) throw new PageError(problem);
  if (had && JSON.stringify(had.value) === JSON.stringify(value)) return false;
  tx.insert(pagePropertyValues)
    .values({ pageId: rowId, propertyId: property.id, value })
    .onConflictDoUpdate({
      target: [pagePropertyValues.pageId, pagePropertyValues.propertyId],
      set: { value },
    })
    .run();
  return true;
}

function readRow(tx: Tx, id: string, databaseId: string): RowProperties {
  const page = requireLive(tx, id);
  const own = propertiesOf(tx, databaseId);
  const ids = new Set(own.map((p) => p.id));
  const values: Record<string, PropertyValue> = {};
  const rows = tx
    .select()
    .from(pagePropertyValues)
    .where(eq(pagePropertyValues.pageId, id))
    .all();
  // Values for another database's properties stay, unseen, if it moves back.
  for (const row of rows) {
    if (ids.has(row.propertyId)) values[row.propertyId] = row.value;
  }
  return {
    databaseId,
    properties: own,
    values,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
    ...authorsOf(tx, id),
  };
}

/**
 * Numbers the database's live rows that have no ID yet, in their order,
 * after the highest number given so far, for each ID property it has. With
 * `rowId`, only when that row has none, so reading a numbered row is cheap.
 * Returns whether it numbered any.
 */
export function giveIds(tx: Tx, databaseId: string, rowId?: string): boolean {
  const ids = propertiesOf(tx, databaseId).filter(
    (p) =>
      p.type === 'id' && (rowId === undefined || !hasValue(tx, rowId, p.id)),
  );
  if (ids.length === 0) return false;
  const rows = tx
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.parentId, databaseId), live))
    .orderBy(asc(pages.position))
    .all()
    .map((row) => row.id);
  for (const property of ids) {
    const numbered = tx
      .select({ pageId: pagePropertyValues.pageId })
      .from(pagePropertyValues)
      .where(eq(pagePropertyValues.propertyId, property.id))
      .all();
    const has = new Set(numbered.map((row) => row.pageId));
    const missing = rows.filter((id) => !has.has(id));
    if (missing.length === 0) continue;
    let next = highestId(tx, property.id) + 1;
    for (const pageId of missing) {
      tx.insert(pagePropertyValues)
        .values({ pageId, propertyId: property.id, value: next++ })
        .run();
    }
  }
  return true;
}

function hasValue(tx: Tx, rowId: string, propertyId: string): boolean {
  const where = and(
    eq(pagePropertyValues.pageId, rowId),
    eq(pagePropertyValues.propertyId, propertyId),
  );
  return tx.select().from(pagePropertyValues).where(where).get() !== undefined;
}

function highestId(tx: Tx, propertyId: string): number {
  const row = tx
    // Values are JSON text: compare them as numbers, or 9 beats 12.
    .select({
      top: sql<
        number | null
      >`max(cast(${pagePropertyValues.value} as integer))`,
    })
    .from(pagePropertyValues)
    .where(eq(pagePropertyValues.propertyId, propertyId))
    .get();
  return typeof row?.top === 'number' ? row.top : 0;
}
