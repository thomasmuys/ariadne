import {
  isEmptyValue,
  isSetByAriadne,
  propertyValueProblem,
  type Property,
  type PropertyValue,
  type RowAuthor,
  type RowProperties,
} from '@ariadne/contracts';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  pageAuthors,
  pagePropertyValues,
  properties,
} from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { live, now, PageError, sliced, type Tx } from '../page-rows.ts';
import { noteAuthors } from './authors.ts';
import { showLinks } from './relations.ts';
import { databasesAmong } from './store.ts';

/*
 * Rows' values as stored (#933): reading a database's properties, and
 * reading and writing many rows' values in a few statements each (#998),
 * so a change to a thousand rows costs about what one did.
 */

type PropertyRow = typeof properties.$inferSelect;
type Reader = Pick<WorkspaceDb, 'select'>;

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

/** One row's new values, by property id; null takes a value off. */
export interface RowChange {
  rowId: string;
  values: Record<string, PropertyValue | null>;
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

/**
 * The one database every row of `rowIds` is a live row of, read in a few
 * statements whatever their number.
 */
export function databaseOfRows(tx: Reader, rowIds: readonly string[]): string {
  const ids = [...new Set(rowIds)];
  if (ids.length === 0) throw new PageError('Name a row to change.');
  const parents = new Set<string | null>();
  let found = 0;
  for (const slice of sliced(ids)) {
    const rows = tx
      .select({ parentId: pages.parentId })
      .from(pages)
      .where(and(inArray(pages.id, slice), live))
      .all();
    found += rows.length;
    for (const row of rows) parents.add(row.parentId);
  }
  const named = [...parents].filter((id): id is string => id !== null);
  const inUse = databasesAmong(tx, named);
  if (
    found < ids.length ||
    named.some((id) => !inUse.has(id)) ||
    parents.has(null)
  ) {
    throw new PageError('That page is not a row of a database.');
  }
  const [databaseId] = named;
  if (named.length > 1 || databaseId === undefined) {
    throw new PageError('Those rows are in different databases.');
  }
  return databaseId;
}

/** What `writeRows` did: the rows it changed, and their values before. */
export interface RowsWritten {
  /** Rows whose values changed, each once, in the order given. */
  changed: string[];
  /** For each changed row, the values it changed as they were; null for none. */
  before: Map<string, Record<string, PropertyValue | null>>;
}

/**
 * Writes `changes` to rows of database `databaseId`, whose properties are
 * `own`: a value equal to the stored one is left, an empty one takes it
 * off. A bad value, or a property of another database, refuses the whole
 * change (the caller's transaction rolls back). Changed rows get a new
 * `updatedAt` and `author` as their last editor.
 */
export function writeRows(
  tx: Tx,
  databaseId: string,
  changes: readonly RowChange[],
  author: RowAuthor,
): RowsWritten {
  const own = new Map(propertiesOf(tx, databaseId).map((p) => [p.id, p]));
  const { upserts, deletes, before } = planWrites(
    changes,
    (id) => own.get(id) ?? ownProperty(tx, id, databaseId),
    storedValues(
      tx,
      changes.map((c) => c.rowId),
    ),
  );
  for (const slice of sliced(upserts)) {
    tx.insert(pagePropertyValues)
      .values(slice)
      .onConflictDoUpdate({
        target: [pagePropertyValues.pageId, pagePropertyValues.propertyId],
        set: { value: sql`excluded.value` },
      })
      .run();
  }
  for (const [propertyId, rows] of deletes) {
    for (const slice of sliced(rows)) {
      tx.delete(pagePropertyValues)
        .where(
          and(
            eq(pagePropertyValues.propertyId, propertyId),
            inArray(pagePropertyValues.pageId, slice),
          ),
        )
        .run();
    }
  }
  const changed = [...before.keys()];
  const at = now();
  for (const slice of sliced(changed)) {
    tx.update(pages)
      .set({ updatedAt: at })
      .where(inArray(pages.id, slice))
      .run();
  }
  noteAuthors(tx, changed, author);
  return { changed, before };
}

/** What `writeRows` stores, takes off, and found before. */
interface WritePlan {
  upserts: { pageId: string; propertyId: string; value: PropertyValue }[];
  /** Rows to take each property off, by property. */
  deletes: Map<string, string[]>;
  before: RowsWritten['before'];
}

/** Checks `changes` against `stored` values and sorts out what to write. */
function planWrites(
  changes: readonly RowChange[],
  property: (id: string) => Property,
  stored: Map<string, PropertyValue>,
): WritePlan {
  const plan: WritePlan = {
    upserts: [],
    deletes: new Map(),
    before: new Map(),
  };
  for (const { rowId, values } of changes) {
    for (const [id, value] of Object.entries(values)) {
      const target = property(id);
      // Ariadne's own values (an ID) are never cleared or set by a caller.
      if (isSetByAriadne(target.type)) {
        throw new PageError(`${target.name} is set by Ariadne.`);
      }
      const key = `${rowId}\n${id}`;
      const had = stored.get(key);
      const empty = value === null || isEmptyValue(value);
      if (!empty) {
        const problem = propertyValueProblem(target, value);
        if (problem) throw new PageError(problem);
      }
      if (empty ? had === undefined : sameValue(had, value)) continue;
      const was = plan.before.get(rowId) ?? {};
      if (!(id in was)) was[id] = had ?? null;
      plan.before.set(rowId, was);
      if (empty) {
        stored.delete(key);
        plan.deletes.set(id, [...(plan.deletes.get(id) ?? []), rowId]);
      } else {
        stored.set(key, value);
        plan.upserts.push({ pageId: rowId, propertyId: id, value });
      }
    }
  }
  return plan;
}

const sameValue = (a: PropertyValue | undefined, b: PropertyValue) =>
  a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** The values rows `rowIds` hold, by `<row>\n<property>`. */
function storedValues(
  tx: Reader,
  rowIds: readonly string[],
): Map<string, PropertyValue> {
  const values = new Map<string, PropertyValue>();
  for (const slice of sliced([...new Set(rowIds)])) {
    for (const row of tx
      .select()
      .from(pagePropertyValues)
      .where(inArray(pagePropertyValues.pageId, slice))
      .all()) {
      values.set(`${row.pageId}\n${row.propertyId}`, row.value);
    }
  }
  return values;
}

/**
 * Rows `ids` of database `databaseId` with its properties and their
 * values, in the order given: what a change answers with.
 */
export function readRowsOf(
  tx: Reader,
  databaseId: string,
  ids: readonly string[],
): RowProperties[] {
  const own = propertiesOf(tx, databaseId);
  const known = new Set(own.map((p) => p.id));
  const unique = [...new Set(ids)];
  const read = new Map<string, RowProperties>();
  for (const slice of sliced(unique)) {
    for (const page of tx
      .select({
        id: pages.id,
        createdAt: pages.createdAt,
        updatedAt: pages.updatedAt,
      })
      .from(pages)
      .where(inArray(pages.id, slice))
      .all()) {
      read.set(page.id, {
        databaseId,
        properties: own,
        values: {},
        createdAt: page.createdAt,
        updatedAt: page.updatedAt,
        // Pages made before authors were kept read as yours.
        createdBy: 'user',
        editedBy: 'user',
      });
    }
    // Values for another database's properties stay, unseen, if it moves back.
    for (const value of tx
      .select()
      .from(pagePropertyValues)
      .where(inArray(pagePropertyValues.pageId, slice))
      .all()) {
      const row = read.get(value.pageId);
      if (row && known.has(value.propertyId)) {
        row.values[value.propertyId] = value.value;
      }
    }
    for (const author of tx
      .select()
      .from(pageAuthors)
      .where(inArray(pageAuthors.pageId, slice))
      .all()) {
      const row = read.get(author.pageId);
      if (!row) continue;
      row.createdBy = author.createdBy;
      row.editedBy = author.editedBy;
    }
  }
  showLinks(tx, own, [...read.values()]);
  return ids.map((id) => {
    const row = read.get(id);
    if (!row) throw new PageError('Page not found');
    return row;
  });
}

/** The live rows of database `databaseId` among `ids`. */
export function liveRowIds(
  tx: Reader,
  databaseId: string,
  ids: readonly string[],
): Set<string> {
  const found = new Set<string>();
  for (const slice of sliced([...new Set(ids)])) {
    for (const row of tx
      .select({ id: pages.id })
      .from(pages)
      .where(
        and(eq(pages.parentId, databaseId), live, inArray(pages.id, slice)),
      )
      .all()) {
      found.add(row.id);
    }
  }
  return found;
}

/** The values rows `rowIds` hold for property `propertyId`, by row. */
export function valuesOf(
  tx: Reader,
  rowIds: readonly string[],
  propertyId: string,
): Map<string, PropertyValue> {
  const values = new Map<string, PropertyValue>();
  for (const slice of sliced(rowIds)) {
    for (const row of tx
      .select()
      .from(pagePropertyValues)
      .where(
        and(
          eq(pagePropertyValues.propertyId, propertyId),
          inArray(pagePropertyValues.pageId, slice),
        ),
      )
      .all()) {
      values.set(row.pageId, row.value);
    }
  }
  return values;
}
