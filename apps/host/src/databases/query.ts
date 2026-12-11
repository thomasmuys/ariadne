import type { DatabaseRow, DatabaseTable } from '@ariadne/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { pageAuthors, pagePropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { live, PageError } from '../page-rows.ts';
import { giveIds, propertiesOf } from './properties.ts';
import { databasesAmong } from './store.ts';

/*
 * A database's rows with their values, for views and agents (#995): read
 * whole in a few statements, then filtered, sorted and totalled by the
 * rules in `@ariadne/database`, the same the app applies.
 */

type Tx = Parameters<Parameters<WorkspaceDb['transaction']>[0]>[0];

/** SQLite takes so many values per statement; ask in slices. */
const SLICE = 500;

/** Each row's values and authors, filled in from their tables. */
function fillRows(tx: Tx, rows: DatabaseRow[]): DatabaseRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (let at = 0; at < rows.length; at += SLICE) {
    const ids = rows.slice(at, at + SLICE).map((row) => row.id);
    for (const value of tx
      .select()
      .from(pagePropertyValues)
      .where(inArray(pagePropertyValues.pageId, ids))
      .all()) {
      const row = byId.get(value.pageId);
      if (row) row.values[value.propertyId] = value.value;
    }
    for (const author of tx
      .select()
      .from(pageAuthors)
      .where(inArray(pageAuthors.pageId, ids))
      .all()) {
      const row = byId.get(author.pageId);
      if (!row) continue;
      row.createdBy = author.createdBy;
      row.editedBy = author.editedBy;
    }
  }
  return rows;
}

/** Database `id`'s live rows among `ids` (all when left out), in order. */
function liveRows(tx: Tx, id: string, ids?: readonly string[]): DatabaseRow[] {
  const where = and(eq(pages.parentId, id), live);
  const found =
    ids === undefined
      ? tx.select().from(pages).where(where).orderBy(asc(pages.position)).all()
      : sliced(ids)
          .flatMap((slice) =>
            tx
              .select()
              .from(pages)
              .where(and(where, inArray(pages.id, slice)))
              .all(),
          )
          .sort((a, b) => a.position - b.position);
  return fillRows(
    tx,
    found.map((page) => ({
      id: page.id,
      title: page.title,
      values: {},
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      // Pages made before authors were kept read as yours.
      createdBy: 'user',
      editedBy: 'user',
    })),
  );
}

function sliced(ids: readonly string[]): string[][] {
  const slices: string[][] = [];
  for (let at = 0; at < ids.length; at += SLICE) {
    slices.push(ids.slice(at, at + SLICE));
  }
  return slices;
}

function checkDatabase(tx: Tx, id: string): void {
  if (!databasesAmong(tx, [id]).has(id)) {
    throw new PageError('That page is not a database.');
  }
}

/** Database `id`'s properties and live rows, each row's ID given. */
export function readTable(db: WorkspaceDb, id: string): DatabaseTable {
  return db.transaction((tx) => {
    checkDatabase(tx, id);
    giveIds(tx, id);
    return { properties: propertiesOf(tx, id), rows: liveRows(tx, id) };
  });
}

/**
 * The rows among `ids` that are live rows of database `id`, with their
 * values, in the database's order: what a view reads again after a change
 * names them. A row trashed or moved out meanwhile is left out.
 */
export function readRows(
  db: WorkspaceDb,
  id: string,
  ids: readonly string[],
): DatabaseRow[] {
  return db.transaction((tx) => {
    checkDatabase(tx, id);
    // A new row gets its ID here as it does in a whole read, but the whole
    // database is read only when one of these rows lacks it.
    const rows = liveRows(tx, id, ids);
    const numbered = propertiesOf(tx, id).filter((p) => p.type === 'id');
    const lacking = rows.some((row) =>
      numbered.some((p) => row.values[p.id] === undefined),
    );
    return lacking && giveIds(tx, id) ? liveRows(tx, id, ids) : rows;
  });
}
