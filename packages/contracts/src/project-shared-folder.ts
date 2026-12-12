import { z } from 'zod';
import { FolderPath, ProjectId } from './projects.ts';

/*
 * A project's shared folder (epic #896, #1181): a real folder on the
 * computer that the user and every agent run in the project can read and
 * write, for designs, notes, screenshots, reports and hand-offs. The host
 * keeps only its path; the files stay where they are.
 */

/** The folder under the user's Documents folder new shared folders go in. */
export const SHARED_FOLDERS_PARENT = 'Ariadne';

/** Most files the Shared files tile counts before it says "more than". */
export const MAX_COUNTED_SHARED_FILES = 10_000;

/**
 * A project's shared folder as the host found it just now:
 * - `none`: the project has none yet.
 * - `ready`: it is there. `files` counts the files in it and its folders,
 *   up to `MAX_COUNTED_SHARED_FILES` (`more` past it); null when counting
 *   took too long (a slow network drive). `newFiles` counts those added
 *   since the user last opened the list.
 * - `missing`: it is not where it was (moved, deleted, or on a drive that
 *   is not connected). Runs start without it.
 */
export const SharedFolderState = z.discriminatedUnion('state', [
  z.object({ projectId: ProjectId, state: z.literal('none') }),
  z.object({
    projectId: ProjectId,
    state: z.literal('ready'),
    path: FolderPath,
    files: z.number().int().nonnegative().nullable(),
    more: z.boolean(),
    newFiles: z.number().int().nonnegative(),
    /** Search reads the text inside its files. */
    searchInside: z.boolean(),
  }),
  z.object({
    projectId: ProjectId,
    state: z.literal('missing'),
    path: FolderPath,
    searchInside: z.boolean(),
  }),
]);
export type SharedFolderState = z.infer<typeof SharedFolderState>;

export const ProjectSharedFolderMethods = {
  /**
   * A project's shared folder, looked at on disk now. With `count` false
   * its files are not counted (`files` null), for a quick look.
   */
  'projects.sharedFolder': {
    params: z.object({ projectId: ProjectId, count: z.boolean().optional() }),
    result: SharedFolderState,
  },
  /**
   * **Make a shared folder**: makes `Documents/Ariadne/<project>` (another
   * name when that is taken by a file) and shares it. With a shared folder
   * that is missing, **Make it again**: makes it where it was.
   */
  'projects.makeSharedFolder': {
    params: z.object({ projectId: ProjectId }),
    result: SharedFolderState,
  },
  /**
   * **Choose a folder…**, **Find it** and **Stop sharing** (`path` null):
   * shares a folder that is there, or none. The files stay on disk either way.
   */
  'projects.setSharedFolder': {
    params: z.object({ projectId: ProjectId, path: FolderPath.nullable() }),
    result: SharedFolderState,
  },
} as const;

/** Events the host pushes about shared folders. */
export const ProjectSharedFolderEvents = [
  /**
   * A project's shared folder was made, chosen, changed or stopped. Every
   * window hears it, so the Workspace tile and Settings follow.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.sharedFolder'),
    data: SharedFolderState,
  }),
] as const;
