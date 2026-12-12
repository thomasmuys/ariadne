import type { SharedFolderState } from '@ariadne/contracts';
import { plural } from '../plural.ts';
import { folderName } from '../project-workspace/workspace-state.ts';

/*
 * What the app says about a project's shared folder: on the Workspace tile
 * and in Settings › Projects.
 */

/** What the Shared files tile says. */
export interface SharedTile {
  status: string;
  /** The folder's name, to show under the status; none until there is one. */
  name?: string | undefined;
  /** The project has none yet: the tile offers to make one. */
  empty: boolean;
  /** The folder is not where it was. */
  missing: boolean;
  /** Couldn't be read: the tile says why. */
  warn: boolean;
}

/**
 * `24 files`, `24 files, 3 new`, `More than 10,000 files`, or `Too many to
 * count quickly`.
 */
export function filesText(
  state: SharedFolderState & { state: 'ready' },
): string {
  if (state.files === null) return 'Too many to count quickly';
  const files = state.more
    ? `More than ${plural(state.files, 'file')}`
    : state.files === 0
      ? 'Empty, ready for files'
      : plural(state.files, 'file');
  return state.newFiles > 0
    ? `${files}, ${state.newFiles.toLocaleString('en')} new`
    : files;
}

export function sharedTile(
  state: SharedFolderState | undefined,
  /** Why it couldn't be read, when it couldn't. */
  failed?: string,
): SharedTile {
  if (failed !== undefined && !state)
    return {
      status: `Couldn’t check the shared folder: ${failed}`,
      empty: false,
      missing: false,
      warn: true,
    };
  if (!state)
    return { status: 'Checking…', empty: false, missing: false, warn: false };
  switch (state.state) {
    case 'none':
      return {
        status: 'A folder you and agents both read and write',
        empty: true,
        missing: false,
        warn: false,
      };
    case 'missing':
      return {
        status: 'Folder not found: runs start without it',
        name: folderName(state.path),
        empty: false,
        missing: true,
        warn: true,
      };
    case 'ready':
      return {
        status: filesText(state),
        name: folderName(state.path),
        empty: false,
        missing: false,
        warn: false,
      };
  }
}
