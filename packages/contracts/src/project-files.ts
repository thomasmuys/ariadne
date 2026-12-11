import { z } from 'zod';
import { PageId } from './pages.ts';
import { FolderPath, ProjectId } from './projects.ts';

/*
 * Browsing the folders a project links, read only: what is in a folder,
 * files found by name, and a file linked into a page as a chip. Paths are
 * absolute; the host answers only for paths inside a linked folder.
 */

/** Most entries one folder lists; a larger folder is cut short. */
export const MAX_FOLDER_ENTRIES = 2000;
/** Most files one search finds. */
export const MAX_FILE_RESULTS = 100;
/** Longest name to search for. */
export const MAX_FILE_QUERY = 200;
/** Shortest query searched for inside files: the index keeps three-letter pieces. */
export const MIN_TEXT_QUERY = 3;
/** Most lines one search inside files returns from a single file. */
export const MAX_LINES_PER_FILE = 5;

/**
 * The page node of a chip that opens a file in a project's folder. It keeps
 * the file's absolute `path`, its name as `title`, and the `line` it points
 * at, if any.
 */
export const FILE_LINK_NODE = 'fileLink';

/** A line in a file, counted from 1. */
export const FileLine = z.number().int().positive().max(100_000_000);

/**
 * The line a file chip keeps, from its stored attribute (a number, or a
 * number as text in a copied chip), or undefined for none.
 */
export function fileLineOf(value: unknown): number | undefined {
  const line =
    typeof value === 'string' && /^\d{1,9}$/.test(value)
      ? Number(value)
      : value;
  return FileLine.safeParse(line).success ? (line as number) : undefined;
}

/** A file or folder inside a project's linked folder. */
export const FolderEntry = z.object({
  name: z.string(),
  /** Absolute, on this computer. */
  path: FolderPath,
  kind: z.enum(['folder', 'file']),
});
export type FolderEntry = z.infer<typeof FolderEntry>;

/** A file a search found, with the linked folder it is in. */
export const FoundFile = z.object({
  name: z.string(),
  path: FolderPath,
  /** The linked folder it was found in. */
  folder: FolderPath,
  /** Its path inside that folder, with `/`, to tell same-named files apart. */
  within: z.string(),
});
export type FoundFile = z.infer<typeof FoundFile>;

/** Where a match is in a line: UTF-16 offsets, `end` not included. */
export const TextMark = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});
export type TextMark = z.infer<typeof TextMark>;

/** A line inside a file of a linked folder that holds the words searched for. */
export const TextHit = z.object({
  path: FolderPath,
  /** The linked folder it was found in. */
  folder: FolderPath,
  /** Its path inside that folder, with `/`. */
  within: z.string(),
  /** Counted from 1. */
  line: z.number().int().positive(),
  /** The line, or the part of a long line around the first match. */
  text: z.string(),
  marks: z.array(TextMark),
});
export type TextHit = z.infer<typeof TextHit>;

/** Files a folder's index leaves out, by reason. */
export const LeftOutFiles = z.object({
  /** Over 1 MB. */
  tooLarge: z.number().int().nonnegative(),
  /** A zero byte near the start: an image, a build, an archive. */
  binary: z.number().int().nonnegative(),
  /** Not UTF-8. */
  notText: z.number().int().nonnegative(),
});
export type LeftOutFiles = z.infer<typeof LeftOutFiles>;

/**
 * How far the index of a linked folder is: being read (`read` of `total`
 * files looked at so far), ready, failed (the folder is not there), or off
 * (search inside files is switched off for it in Settings).
 */
export const FolderIndexState = z.discriminatedUnion('state', [
  z.object({
    folder: FolderPath,
    state: z.literal('reading'),
    read: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    leftOut: LeftOutFiles,
  }),
  z.object({
    folder: FolderPath,
    state: z.literal('ready'),
    /** Files whose text is in the index. */
    files: z.number().int().nonnegative(),
    leftOut: LeftOutFiles,
  }),
  z.object({
    folder: FolderPath,
    state: z.literal('failed'),
    message: z.string(),
  }),
  z.object({
    folder: FolderPath,
    state: z.literal('off'),
  }),
]);
export type FolderIndexState = z.infer<typeof FolderIndexState>;

/** A linked folder in Settings › Data › Folder search. */
export const FolderSearchFolder = z.object({
  folder: FolderPath,
  /** The names of the projects that link it. */
  projects: z.array(z.string()),
  /** Whether search inside files reads it. */
  on: z.boolean(),
  index: FolderIndexState,
  /** The space its index takes on disk, in bytes. */
  bytes: z.number().int().nonnegative(),
});
export type FolderSearchFolder = z.infer<typeof FolderSearchFolder>;

/** Settings › Data › Folder search: the choice for new folders, and each linked folder. */
export const FolderSearchSettings = z.object({
  /** Whether folders linked from now on are read. */
  newFolders: z.boolean(),
  folders: z.array(FolderSearchFolder),
});
export type FolderSearchSettings = z.infer<typeof FolderSearchSettings>;

/** The name a chip shows for a file: the last part of its path. */
export function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? path;
}

export const ProjectFileMethods = {
  /**
   * What is in a folder of the project's: a linked folder or one inside it.
   * Folders come first, then files, each by name. Version-control folders
   * and folders Git ignores are left out.
   */
  'projectFiles.list': {
    params: z.object({ projectId: ProjectId, path: FolderPath }),
    result: z.object({
      entries: z.array(FolderEntry),
      /** More entries were there than `MAX_FOLDER_ENTRIES`. */
      truncated: z.boolean(),
    }),
  },
  /** Files in the project's linked folders whose name has `query` in it. */
  'projectFiles.search': {
    params: z.object({
      projectId: ProjectId,
      query: z.string().trim().min(1).max(MAX_FILE_QUERY),
    }),
    result: z.object({
      files: z.array(FoundFile),
      /** The search stopped early: more files may match. */
      truncated: z.boolean(),
    }),
  },
  /**
   * Lines inside the files of the project's linked folders that hold
   * `query`, ignoring case, a few per file, shortest paths first. A query
   * shorter than `MIN_TEXT_QUERY` finds nothing. Each folder says how far
   * its index is; a folder still being read answers with what it has.
   */
  'projectFiles.searchText': {
    params: z.object({
      projectId: ProjectId,
      query: z.string().trim().min(1).max(MAX_FILE_QUERY),
    }),
    result: z.object({
      hits: z.array(TextHit),
      /** The search stopped early: more lines may match. */
      truncated: z.boolean(),
      folders: z.array(FolderIndexState),
    }),
  },
  /** Which linked folders search inside files reads, and how far each is. */
  'projectFiles.searchSettings': {
    params: z.object({}).default({}),
    result: FolderSearchSettings,
  },
  /** Whether folders linked from now on are read; folders already linked keep their choice. */
  'projectFiles.setSearchNewFolders': {
    params: z.object({ on: z.boolean() }),
    result: FolderSearchSettings,
  },
  /**
   * Switches reading a linked folder on or off, in every project that links
   * it. Off deletes its index, so its lines stop showing in searches.
   */
  'projectFiles.setFolderSearch': {
    params: z.object({ folder: FolderPath, on: z.boolean() }),
    result: FolderSearchSettings,
  },
  /** Deletes a linked folder's index and reads the folder from the start. */
  'projectFiles.readAgain': {
    params: z.object({ folder: FolderPath }),
    result: FolderSearchSettings,
  },
  /** Adds a chip that opens a file of the project's to the end of a page. */
  'projectFiles.linkInPage': {
    params: z.object({
      projectId: ProjectId,
      path: FolderPath,
      pageId: PageId,
      /** The line the chip points at, such as a line search found. */
      line: FileLine.optional(),
    }),
    result: z.object({ pageId: PageId }),
  },
  /**
   * Where a file some project's linked folder holds really is, with links
   * followed, so the app can open it, and whether it has an execute bit
   * (it would run when opened). Refused for anything else.
   */
  'projectFiles.locate': {
    params: z.object({ path: FolderPath }),
    result: z.object({ path: FolderPath, executable: z.boolean() }),
  },
} as const;
