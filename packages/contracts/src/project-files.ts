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
 * the file's absolute `path` and its name as `title`.
 */
export const FILE_LINK_NODE = 'fileLink';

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
 * files looked at so far), ready, or failed (the folder is not there).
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
]);
export type FolderIndexState = z.infer<typeof FolderIndexState>;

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
  /** Adds a chip that opens a file of the project's to the end of a page. */
  'projectFiles.linkInPage': {
    params: z.object({
      projectId: ProjectId,
      path: FolderPath,
      pageId: PageId,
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
