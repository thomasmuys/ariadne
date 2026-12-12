import { z } from 'zod';
import { FolderPath, MAX_PROJECT_FOLDERS, ProjectId } from './projects.ts';

/*
 * A project's workspace, as the Workspace strip on its home shows it: what
 * each linked folder is on disk now. Instructions, memory and shared files
 * join it as they are built (epic #896).
 */

/** Longest branch name the host reports; Git's own limit is far higher. */
export const MAX_BRANCH_CHARS = 300;

/**
 * A linked folder as the host found it just now:
 * - `missing`: not there (moved, deleted, or on a drive that is not
 *   connected).
 * - `folder`: there, but not in a Git repository with a commit, or Git is
 *   not installed.
 * - `repository`: in a Git repository. `root` is the repository's top
 *   folder (the linked folder itself, or one above it) as Git prints it,
 *   which on Windows has `/` where `path` has `\`; `branch` is the
 *   branch checked out there, or null when HEAD is detached.
 */
export const LinkedFolderState = z.discriminatedUnion('state', [
  z.object({ state: z.literal('missing'), path: FolderPath }),
  z.object({ state: z.literal('folder'), path: FolderPath }),
  z.object({
    state: z.literal('repository'),
    path: FolderPath,
    root: FolderPath,
    branch: z.string().max(MAX_BRANCH_CHARS).nullable(),
  }),
]);
export type LinkedFolderState = z.infer<typeof LinkedFolderState>;

export const ProjectWorkspace = z.object({
  projectId: ProjectId,
  /** Each linked folder, in the order the project lists them. */
  folders: z.array(LinkedFolderState).max(MAX_PROJECT_FOLDERS),
  /** Whether Git is installed: without it every folder reads as a folder. */
  git: z.boolean(),
});
export type ProjectWorkspace = z.infer<typeof ProjectWorkspace>;

export const ProjectWorkspaceMethods = {
  /**
   * What a project's workspace holds now: each linked folder looked at on
   * disk, with its repository and branch. Read afresh on every call, since
   * folders and branches change outside Ariadne.
   */
  'projects.workspace': {
    params: z.object({ projectId: ProjectId }),
    result: ProjectWorkspace,
  },
} as const;
