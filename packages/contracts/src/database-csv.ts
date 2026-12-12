import { z } from 'zod';
import { DatabaseViewId } from './database-views.ts';
import { PageId, Page, PageTitle } from './pages.ts';
import { ProjectId } from './projects.ts';

/*
 * Databases in and out as CSV (#914). An import reads a CSV file into a
 * new database: its first column becomes the rows' titles, every other
 * column a property of the type guessed from its values, which the user
 * can change before the import. An export writes a view's rows as it
 * shows them: the title, then its shown columns in its order.
 */

/**
 * Most bytes of CSV text, as UTF-8, an import reads: half a message to the
 * host (8 MiB), leaving room for JSON's escapes.
 */
export const MAX_CSV_BYTES = 4 * 1024 * 1024;
/** Most characters of CSV text: never more than its bytes. */
export const MAX_CSV_CHARS = 4 * 1024 * 1024;
/**
 * Most rows one import adds; the rest are left out and said so. Making a
 * row takes the host about a millisecond, all in one step that holds every
 * window, so this keeps an import to about two seconds.
 */
export const MAX_CSV_ROWS = 2_000;
/** Most characters one cell keeps. */
export const MAX_CSV_CELL = 10_000;

/** The property types a CSV column can become. */
export const CSV_TYPES = [
  'text',
  'number',
  'select',
  'multiSelect',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
] as const;
export const CsvType = z.enum(CSV_TYPES);
export type CsvType = z.infer<typeof CsvType>;

/** CSV text as an import reads it. */
export const CsvText = z.string().max(MAX_CSV_CHARS);

/** One column of a CSV file before the import. */
export const CsvColumn = z.object({
  /** The header's words; a blank or repeated one is numbered. */
  name: z.string(),
  /** The type its values suggest; the first column is always the title. */
  type: CsvType,
  /** Its first few values, to show beside the type. */
  samples: z.array(z.string()),
});
export type CsvColumn = z.infer<typeof CsvColumn>;

/** What a CSV file holds, read before the import. */
export const CsvPreview = z.object({
  columns: z.array(CsvColumn),
  /** How many rows it will add. */
  rows: z.number().int().min(0),
  /** How many rows past `MAX_CSV_ROWS` it leaves out. */
  leftOut: z.number().int().min(0),
});
export type CsvPreview = z.infer<typeof CsvPreview>;

/** What an import made. */
export const CsvImported = z.object({
  database: Page,
  rows: z.number().int().min(0),
  /** Values that didn't fit their column's type, left empty. */
  emptied: z.number().int().min(0),
});
export type CsvImported = z.infer<typeof CsvImported>;

export const DatabaseCsvMethods = {
  /** Reads CSV text: its columns, each with a guessed type, and its rows. */
  'databases.previewCsv': {
    params: z.object({ text: CsvText }),
    result: CsvPreview,
  },
  /**
   * Makes a new database from CSV text, titled `title`, at the end of the
   * pages under `parentId` (or the top, in `projectId`). `types` gives each
   * column after the first its type, or null to leave it out; left out,
   * the guessed ones. All or none.
   */
  'databases.importCsv': {
    params: z.object({
      text: CsvText,
      title: PageTitle,
      parentId: PageId.nullable().default(null),
      projectId: ProjectId.nullable().default(null),
      types: z.array(CsvType.nullable()).max(1000).optional(),
    }),
    result: CsvImported,
  },
  /**
   * A database's rows as CSV: those view `viewId` shows, in its order and
   * with its shown columns; every row and column when left out.
   */
  'databases.exportCsv': {
    params: z.object({
      databaseId: PageId,
      viewId: DatabaseViewId.optional(),
    }),
    result: z.object({ fileName: z.string(), text: z.string() }),
  },
} as const;
