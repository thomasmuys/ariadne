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
