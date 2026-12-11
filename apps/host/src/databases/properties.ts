import {
  DATABASE_FULL_TEXT,
  FieldChoiceName,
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
  type RowAuthor,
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
import {
  findProperty,
  inputValue,
  missingChoices,
  sameName,
  type InputChange,
} from './row-input.ts';
import { databasesAmong } from './store.ts';

type PropertyRow = typeof properties.$inferSelect;
type Reader = Pick<WorkspaceDb, 'select'>;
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

/**
 * A database's properties and its rows' values (#933). A row is a live
 * subpage of a database in use. Values live beside the pages, not in their
 * documents, so a view can filter and sort many rows in one query.
 */
export class RowPropertyStore {
  #db: WorkspaceDb;
  #changed: (change: DatabaseChange) => void;
  #history: RowHistory | undefined;

  constructor(
    db: WorkspaceDb,
    changed: (change: DatabaseChange) => void,
    history?: RowHistory,
  ) {
    this.#db = db;
    this.#changed = changed;
    this.#history = history;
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
    const [row] = this.setValues(
      [{ rowId, values: { [propertyId]: value } }],
      origin,
    );
    if (!row) throw new PageError('That page is not a row of a database.');
    return row;
  }

  /**
   * Sets values of rows of one database in one go, by property id; null
   * takes a value off. A bad value changes nothing at all. `given` may be
   * worked out inside the same transaction. Answers with the rows after.
   */
  setValues(
    given: readonly RowChange[] | ((tx: Tx) => readonly RowChange[]),
    origin?: unknown,
  ): RowProperties[] {
    const author = authorOf(origin);
    let changes: readonly RowChange[] = [];
    const { rows, databaseId, changed, versioned } = this.#db.transaction(
      (tx) => {
        changes = typeof given === 'function' ? given(tx) : given;
        const databaseId = sameDatabase(tx, changes);
        const changed: string[] = [];
        const versioned = new Set<string>();
        for (const { rowId, values } of changes) {
          const writes = Object.entries(values).map(
            ([id, value]) => [ownProperty(tx, id, databaseId), value] as const,
          );
          if (this.#history?.before(tx, rowId, author)) versioned.add(rowId);
          let any = false;
          for (const [property, value] of writes) {
            if (writeValue(tx, rowId, property, value)) any = true;
          }
          if (!any) continue;
          changed.push(rowId);
          tx.update(pages)
            .set({ updatedAt: now() })
            .where(eq(pages.id, rowId))
            .run();
          noteAuthor(tx, rowId, author);
        }
        const rows = changes.map(({ rowId }) => readRow(tx, rowId, databaseId));
        return { rows, databaseId, changed, versioned };
      },
    );
    for (const { rowId } of changes) {
      if (changed.includes(rowId) || versioned.has(rowId)) {
        this.#history?.after(rowId, author, versioned.has(rowId));
      }
    }
    if (changed.length > 0)
      this.#changed({ databaseId, rows: changed, origin });
    return rows;
  }

  /**
   * Adds a property at the end of database `databaseId`'s properties, with
   * `choices` as its first options: all of it, or nothing if one is refused.
   */
  addProperty(
    databaseId: string,
    {
      name,
      type,
      options,
      choices = [],
    }: {
      name: string;
      type: PropertyType;
      options?: NumberOptions | undefined;
      choices?: readonly string[] | undefined;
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
        throw new PageError(DATABASE_FULL_TEXT);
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
      for (const choice of choices) {
        addChoiceIn(tx, requireProperty(tx, row.id), choice);
      }
      return requireProperty(tx, row.id);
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
      return {
        ...addChoiceIn(tx, property, name),
        databaseId: property.databaseId,
      };
    });
    if (added) this.#changed({ databaseId, rows: null, origin });
    return choice;
  }

  /**
   * Sets rows' values as an agent or front matter gives them (#935):
   * properties by name or id, options by name (added when new), dates and
   * numbers as words. With `ariadneOwn: 'skip'`, values Ariadne sets
   * itself (an ID, times) are passed over, as front matter shows them.
   */
  setInput(
    changes: readonly InputChange[],
    {
      origin,
      ariadneOwn = 'refuse',
    }: { origin?: unknown; ariadneOwn?: 'refuse' | 'skip' } = {},
  ): RowProperties[] {
    // Set inside the transaction, read after it.
    const added = { choices: false };
    const rows = this.setValues((tx) => {
      const databaseId = sameDatabase(tx, changes);
      let own = propertiesOf(tx, databaseId);
      const named = (ref: string) => findProperty(own, ref);
      for (const { values } of changes) {
        for (const [ref, input] of Object.entries(values)) {
          for (const name of missingChoices(named(ref), input)) {
            if (addChoiceIn(tx, named(ref), name).added) added.choices = true;
            own = propertiesOf(tx, databaseId);
          }
        }
      }
      return changes.map(({ rowId, values }) => ({
        rowId,
        values: Object.fromEntries(
          Object.entries(values)
            .map(([ref, input]) => [named(ref), input] as const)
            .filter(
              ([property]) =>
                ariadneOwn === 'refuse' || !isSetByAriadne(property.type),
            )
            .map(([property, input]) => [
              property.id,
              inputValue(property, input),
            ]),
        ),
      }));
    }, origin);
    const databaseId = rows[0]?.databaseId;
    if (added.choices && databaseId) {
      this.#changed({ databaseId, rows: null, origin });
    }
    return rows;
  }
}

/**
 * Adds option `name` to `property`, at the end, inside the caller's
 * transaction; an option of that name already there is answered as it is.
 */
function addChoiceIn(
  tx: Tx,
  property: Property,
  name: string,
): { choice: PropertyChoice; added: boolean } {
  if (!hasChoices(property.type)) {
    throw new PageError(`${property.name} has no options.`);
  }
  const choices = property.options.choices ?? [];
  const found = choices.find((c) => sameName(c.name, name));
  if (found) return { choice: found, added: false };
  if (choices.length >= MAX_PROPERTY_CHOICES) {
    throw new PageError(
      `${property.name} can have ${MAX_PROPERTY_CHOICES} options. Delete one first.`,
    );
  }
  const problem = FieldChoiceName.safeParse(name).error?.issues[0]?.message;
  if (problem) throw new PageError(`${property.name}: ${problem}`);
  const choice: PropertyChoice = {
    id: randomUUID(),
    name,
    color: nextChoiceColor(choices),
    ...(property.type === 'status' ? { group: 'todo' as const } : {}),
  };
  tx.update(properties)
    .set({ options: { ...property.options, choices: [...choices, choice] } })
    .where(eq(properties.id, property.id))
    .run();
  return { choice, added: true };
}

/** One row's new values, by property id; null takes a value off. */
export interface RowChange {
  rowId: string;
  values: Record<string, PropertyValue | null>;
}

/**
 * Keeps row pages' history when their values change (#935): `before`
 * inside the change's transaction saves a version when someone else's
 * edits are pending, and `after` waits for changes to pause.
 */
export interface RowHistory {
  before(tx: Tx, id: string, author: RowAuthor): boolean;
  after(id: string, author: RowAuthor, versioned: boolean): void;
}

/** The one database every row of `changes` belongs to. */
function sameDatabase(
  tx: Tx,
  changes: readonly Pick<RowChange, 'rowId'>[],
): string {
  let found: string | undefined;
  for (const { rowId } of changes) {
    const databaseId = databaseOf(tx, rowId);
    if (databaseId === undefined) {
      throw new PageError('That page is not a row of a database.');
    }
    if (found !== undefined && found !== databaseId) {
      throw new PageError('Those rows are in different databases.');
    }
    found = databaseId;
  }
  if (found === undefined) throw new PageError('Name a row to change.');
  return found;
}

/** Property `id`, which must belong to database `databaseId`. */
function ownProperty(tx: Tx, id: string, databaseId: string): Property {
  const property = requireProperty(tx, id);
  if (property.databaseId !== databaseId) {
    throw new PageError(`${property.name} is a property of another database.`);
  }
  return property;
}

/** The database page `id` is a row of, if it is a live row of one in use. */
export function databaseOf(tx: Reader, id: string): string | undefined {
  const page = tx
    .select({ parentId: pages.parentId })
    .from(pages)
    .where(and(eq(pages.id, id), live))
    .get();
  const parentId = page?.parentId;
  if (parentId === null || parentId === undefined) return undefined;
  return databasesAmong(tx, [parentId]).has(parentId) ? parentId : undefined;
}

export function propertiesOf(tx: Reader, databaseId: string): Property[] {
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
export function writeValue(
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
