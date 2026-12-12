import type { DatabaseRow } from '@ariadne/contracts';
import { and, asc, inArray } from 'drizzle-orm';
import { pageAuthors, pagePropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { SLICE, sliced } from '../page-rows.ts';
import { rowsUnder } from './row-pages.ts';

/*
 * A database's live rows with their stored values and authors, read in a
 * few statements whatever their number (#995): what views, agents and
 * rollups over them (#1140) read.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** Each row's values and authors, filled in from their tables. */
function fillRows(tx: Reader, rows: DatabaseRow[]): DatabaseRow[] {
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
export function liveRows(
  tx: Reader,
  id: string,
  ids?: readonly string[],
): DatabaseRow[] {
  const where = rowsUnder(id);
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
