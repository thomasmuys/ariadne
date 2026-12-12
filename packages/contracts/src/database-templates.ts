import { z } from 'zod';
import { Page, PageIcon, PageId, PageTitle } from './pages.ts';

/*
 * Starting rows from templates, and databases from a copy (#914). A
 * database's row templates are its subpages marked as templates: each
 * holds the database's properties and a body like a row, but views,
 * totals and agents never count it as one. New starts a row from the
 * default template, or from the one chosen.
 */

/** One row template of a database, in the order New lists them. */
export const RowTemplate = z.object({
  id: PageId,
  title: PageTitle,
  icon: PageIcon,
});
export type RowTemplate = z.infer<typeof RowTemplate>;

/** A database's row templates and the one New starts from. */
export const RowTemplates = z.object({
  templates: z.array(RowTemplate),
  /** The default template, or null when New starts an empty row. */
  defaultId: PageId.nullable(),
});
export type RowTemplates = z.infer<typeof RowTemplates>;

export const DatabaseTemplateMethods = {
  /** A database's row templates, in order, and its default one. */
  'databases.templates': {
    params: z.object({ databaseId: PageId }),
    result: RowTemplates,
  },
  /**
   * Adds a row at the end of a database: a copy of a template's title,
   * icon, text and values. `template` left out takes the default template
   * (an empty row when there is none); null starts an empty row.
   */
  'databases.newRow': {
    params: z.object({
      databaseId: PageId,
      template: PageId.nullable().optional(),
    }),
    result: Page,
  },
  /**
   * Adds a row template at the end of a database's templates: an empty
   * one, or a copy of template `from`.
   */
  'databases.createTemplate': {
    params: z.object({ databaseId: PageId, from: PageId.optional() }),
    result: Page,
  },
  /** Makes template `id` the one New starts from; null for none. */
  'databases.setDefaultTemplate': {
    params: z.object({ databaseId: PageId, id: PageId.nullable() }),
    result: RowTemplates,
  },
  /**
   * Copies a database right after it: its text, properties, views and row
   * templates, and its rows with their values when `withRows`. Links to
   * its own rows point at the copies; a two-way relation to another
   * database copies one way.
   */
  'databases.duplicate': {
    params: z.object({ id: PageId, withRows: z.boolean() }),
    result: Page,
  },
} as const;
