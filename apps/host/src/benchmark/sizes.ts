/**
 * How much a large workspace holds: a big project after a year or two of
 * daily use (epic #651). The full-app benchmark (`scripts/benchmark/`)
 * seeds these counts; raise them here when real use
 * gets close.
 */
export interface WorkspaceSizes {
  /** Pages, nested up to `pageDepth` deep, the special pages included. */
  pages: number;
  pageDepth: number;
  /** Paragraphs in the one long page. */
  longPageParagraphs: number;
  /** Links from one page to another, one per page that has one. */
  pageLinks: number;
  /** Pages sent to the trash: leaves at the deepest levels of the tree. */
  trashedPages: number;
  /** Images in pages; the first page holding them has `imagesPerPage`. */
  images: number;
  imagesPerPage: number;
  /** Other files in pages, `largeFiles` of them `largeFileBytes` big. */
  files: number;
  largeFiles: number;
  largeFileBytes: number;
  /** Tasks across `projects`, with subtasks, labels and custom fields. */
  tasks: number;
  projects: number;
  labels: number;
  sprints: number;
  /** Finished agent runs; the newest has `longRunEvents` events. */
  runs: number;
  runEvents: number;
  longRunEvents: number;
  conversations: number;
  conversationMessages: number;
  /**
   * Files in each linked folder; Ariadne lists them and reads the text
   * of the code files (`parts/folders.ts`) for search inside files.
   */
  folderFiles: readonly number[];
  /** Calendar events over the month around today. */
  calendarEvents: number;
  mails: number;
  /** Model turns recorded over the year before now (`usage_entries`). */
  usageEntries: number;
  /** Rows of the one big database, and its properties of every type (#998). */
  databaseRows: number;
  databaseProperties: number;
}

/** The sizes in #651's plan. */
export const LARGE_WORKSPACE: WorkspaceSizes = {
  pages: 10_000,
  pageDepth: 6,
  longPageParagraphs: 5_000,
  pageLinks: 2_000,
  trashedPages: 200,
  images: 5_000,
  imagesPerPage: 50,
  files: 1_000,
  largeFiles: 5,
  largeFileBytes: 20 * 1024 * 1024,
  tasks: 10_000,
  projects: 20,
  labels: 12,
  sprints: 50,
  runs: 1_000,
  runEvents: 20,
  longRunEvents: 20_000,
  conversations: 500,
  conversationMessages: 10,
  folderFiles: [150_000, 20_000],
  calendarEvents: 5_000,
  mails: 5_000,
  usageEntries: 1_000_000,
  databaseRows: 5_000,
  databaseProperties: 20,
};

/**
 * The part of a large workspace that `pnpm check` seeds for its host speed
 * checks (`speed.test.ts`), small enough to seed in about fifteen seconds so
 * CI keeps within its minutes. The long run, the big folder and the long page
 * keep their full sizes; the lists are smaller, still enough that a call
 * sending a whole list again shows in what it sends.
 */
export const CHECKED_WORKSPACE: WorkspaceSizes = {
  ...LARGE_WORKSPACE,
  pages: 1_500,
  pageLinks: 300,
  trashedPages: 30,
  images: 250,
  files: 50,
  largeFiles: 0,
  tasks: 1_500,
  conversations: 100,
  // Every search in Ctrl+K reads mail: a whole inbox read again shows.
  mails: 5_000,
  // The Usage view reads sums per quarter of an hour, which a fifth of the
  // turns over the same year fill as fully.
  usageEntries: 200_000,
  folderFiles: [150_000],
  // Still enough that sending the whole database again shows.
  databaseRows: 2_000,
};

/** Titles the benchmark finds the special items by. */
export const SEEDED = {
  longPage: 'Benchmark: long page',
  imagesPage: 'Benchmark: images',
  longRun: 'Benchmark: long run',
  filesProject: 'Benchmark: big repository',
  database: 'Benchmark: database',
} as const;
