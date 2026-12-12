import {
  isArchived,
  type LinkedFolderState,
  type Project,
  type ProjectWorkspace,
  type SharedFolderState,
} from '@ariadne/contracts';
import { plural } from '../plural.ts';

/*
 * What the Workspace strip on a project's home says, worked out from the
 * project and what the host found on disk. The strip only draws it.
 */

/**
 * Something that stops agents from working in a project, with its fix:
 * - `archived`: the host starts no runs in an archived project.
 * - `noFolder`: agents work in a linked folder, or in the shared folder
 *   of a project with none, and it has neither.
 * - `folderMissing`: a linked folder is not where it was.
 * - `sharedMissing`: the shared folder is not where it was, so runs start
 *   without it (or, with no linked folder, can't start).
 */
export type ReadyProblem =
  | { kind: 'archived' }
  | { kind: 'noFolder' }
  | { kind: 'folderMissing'; path: string }
  | { kind: 'sharedMissing'; path: string };

/**
 * The project's linked folders as the host last found them, in the
 * project's order, or undefined until it answers for this project. A
 * folder linked since it looked has no state yet; one unlinked since is
 * left out.
 */
function folderStates(
  project: Project,
  workspace: ProjectWorkspace | undefined,
): { path: string; state: LinkedFolderState | undefined }[] | undefined {
  if (workspace?.projectId !== project.id) return undefined;
  const byPath = new Map(workspace.folders.map((each) => [each.path, each]));
  return project.folders.map(({ path }) => ({ path, state: byPath.get(path) }));
}

/** What stops agents from working in `project`, most pressing first. */
export function readyProblems(
  project: Project,
  workspace: ProjectWorkspace | undefined,
  /** Its shared folder; undefined while it loads. */
  shared?: SharedFolderState,
  /** The shared folder couldn't be read, so it won't come. */
  sharedFailed = false,
): ReadyProblem[] {
  // Nothing else matters until it is restored.
  if (isArchived(project)) return [{ kind: 'archived' }];
  const sharedMissing: ReadyProblem[] =
    shared?.projectId === project.id && shared.state === 'missing'
      ? [{ kind: 'sharedMissing', path: shared.path }]
      : [];
  if (project.folders.length === 0) {
    const known = shared?.projectId === project.id ? shared : undefined;
    // Wait for it rather than flash a problem it may solve.
    if (!known && !sharedFailed) return [];
    // The shared folder is where its agents work, once it has one.
    return known && known.state !== 'none'
      ? sharedMissing
      : [{ kind: 'noFolder' }];
  }
  const states = folderStates(project, workspace);
  const missing = states
    ? states.filter(({ state }) => state?.state === 'missing')
    : project.folders.filter((folder) => folder.missing);
  return [
    ...missing.map(({ path }): ReadyProblem => ({
      kind: 'folderMissing',
      path,
    })),
    ...sharedMissing,
  ];
}

/** The last part of a folder's path, on any system: `game` for `C:\Code\game`. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? path;
}

/** One linked folder on the Repositories tile. */
interface FolderLine {
  path: string;
  name: string;
  /** Its branch, `Folder` or `Not found`; empty while the host looks. */
  detail: string;
  /** `detail` is a branch's name, shown as code. */
  branch: boolean;
  missing: boolean;
}

/** The Repositories tile: a status line and one line per linked folder. */
export interface RepositoriesTile {
  status: string;
  /** No folder is linked: the tile offers to link one. */
  empty: boolean;
  lines: FolderLine[];
}

function folderLine(
  path: string,
  folder: LinkedFolderState | undefined,
): FolderLine {
  const name = folderName(path);
  if (!folder) return { path, name, detail: '', branch: false, missing: false };
  switch (folder.state) {
    case 'missing':
      return { path, name, detail: 'Not found', branch: false, missing: true };
    case 'folder':
      return { path, name, detail: 'Folder', branch: false, missing: false };
    case 'repository':
      return {
        path,
        name,
        detail: folder.branch ?? 'No branch checked out',
        branch: folder.branch !== null,
        missing: false,
      };
  }
}

const repositories = (count: number) =>
  `${count.toLocaleString('en')} ${count === 1 ? 'repository' : 'repositories'}`;

/** `2 repositories, 1 folder`, `1 folder not found`: what the states hold. */
function summary(states: readonly LinkedFolderState[]): string {
  // Two linked folders in one repository are one repository.
  const roots = new Set(
    states.flatMap((folder) =>
      folder.state === 'repository' ? [folder.root] : [],
    ),
  );
  const folders = states.filter((folder) => folder.state === 'folder').length;
  const missing = states.filter((folder) => folder.state === 'missing').length;
  const parts = [
    ...(roots.size > 0 ? [repositories(roots.size)] : []),
    ...(folders > 0 ? [plural(folders, 'folder')] : []),
    ...(missing > 0 ? [`${plural(missing, 'folder')} not found`] : []),
  ];
  return parts.join(', ');
}

/** What the Repositories tile says about `project`. */
export function repositoriesTile(
  project: Project,
  workspace: ProjectWorkspace | undefined,
): RepositoriesTile {
  if (project.folders.length === 0)
    return { status: 'Link a folder or repository', empty: true, lines: [] };
  const states = folderStates(project, workspace);
  const known = states?.flatMap(({ state }) => (state ? [state] : []));
  return {
    status: known?.length ? summary(known) : 'Checking…',
    empty: false,
    lines: (
      states ?? project.folders.map(({ path }) => ({ path, state: undefined }))
    ).map(({ path, state }) => folderLine(path, state)),
  };
}
