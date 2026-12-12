import { and, eq } from 'drizzle-orm';
import { pages } from '../db/schema.ts';
import { live } from '../page-rows.ts';

/*
 * Which of a database's subpages are its rows (#914): the live ones that
 * are not its row templates. Templates are subpages too, so their values
 * live beside the rows' and their page shows the database's properties,
 * but views, totals, IDs, relations and agents never count them as rows.
 */

/** The rows of database `databaseId`. */
export const rowsUnder = (databaseId: string) =>
  and(eq(pages.parentId, databaseId), live, eq(pages.isTemplate, false));

/** The row templates of database `databaseId`. */
export const templatesUnder = (databaseId: string) =>
  and(eq(pages.parentId, databaseId), live, eq(pages.isTemplate, true));
