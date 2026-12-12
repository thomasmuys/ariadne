import { z } from 'zod';
import { PageId } from './pages.ts';
import { MAX_ROWS_READ_AGAIN } from './database-queries.ts';
import { PropertyId, PropertyValue } from './databases.ts';

/*
 * Changing many rows of a database at once (#998): a value set on every
 * selected row, the rows duplicated or moved to the trash, each in one
 * host call and one transaction, with what takes it back.
 */

/**
 * Most rows one call changes: as many as `databases.rows` reads again
 * after the change names them (`MAX_ROWS_READ_AGAIN`).
 */
export const MAX_BULK_ROWS = MAX_ROWS_READ_AGAIN;

const RowIds = z.array(PageId).min(1).max(MAX_BULK_ROWS);

/** A row's value for one property before a change; null for none. */
export const RowValueBefore = z.object({
  rowId: PageId,
  value: PropertyValue.nullable(),
});
export type RowValueBefore = z.infer<typeof RowValueBefore>;

export const DatabaseBulkMethods = {
  /**
   * Sets one property to `value` on rows `rowIds` of a database; null
   * takes it off. A bad value changes no row. Answers with the rows it
   * changed and the value each had, for `databases.undoSetMany`.
   */
  'databases.setMany': {
    params: z.object({
      databaseId: PageId,
      rowIds: RowIds,
      propertyId: PropertyId,
      value: PropertyValue.nullable(),
    }),
    result: z.object({
      changed: z.array(PageId),
      before: z.array(RowValueBefore),
    }),
  },
  /**
   * Takes back `databases.setMany`: each row in `before` that still holds
   * `value` gets its old value back; a row changed since keeps its own.
   */
  'databases.undoSetMany': {
    params: z.object({
      databaseId: PageId,
      propertyId: PropertyId,
      value: PropertyValue.nullable(),
      before: z.array(RowValueBefore).max(MAX_BULK_ROWS),
    }),
    result: z.object({ changed: z.array(PageId) }),
  },
  /**
   * Copies rows `ids`, each right after itself: title, icon, text and
   * values, an ID numbered anew. Answers with the copies, in that order.
   */
  'databases.duplicateRows': {
    params: z.object({ databaseId: PageId, ids: RowIds }),
    result: z.object({ created: z.array(PageId) }),
  },
  /** Moves rows `ids` to the trash; `deleted` lists every page that went. */
  'databases.trashRows': {
    params: z.object({ databaseId: PageId, ids: RowIds }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /**
   * Puts rows `ids` of the database back from the trash, in their old
   * places; those restored or deleted for good meanwhile are passed over.
   */
  'databases.restoreRows': {
    params: z.object({ databaseId: PageId, ids: RowIds }),
    result: z.object({ restored: z.array(PageId) }),
  },
} as const;
