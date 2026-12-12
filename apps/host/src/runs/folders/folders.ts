import { isArchived, type Project } from '@ariadne/contracts';
import {
  folderExists,
  isInside,
  normalizeFolder,
  type ProjectStore,
} from '../../projects.ts';
import type { SharedFolders } from '../../project-context/shared-folder.ts';
import type { RunRow } from '../records/records.ts';
import { RunError } from '../run-error.ts';

/** Why an archived project starts no runs, and what to do. */
const ARCHIVED_PROJECT =
  'This project is archived. Restore it in Projects to run agents in it.';

/** Throws when project `id` is archived: agents don't work in those. */
export function refuseArchived(
  projects: ProjectStore,
  id: string | null,
): void {
  if (id !== null) activeProject(projects, id);
}

/** Project `id`, unless it is archived: agents don't work in those. */
function activeProject(projects: ProjectStore, id: string): Project {
  const project = projects.get(id);
  if (isArchived(project)) throw new RunError(ARCHIVED_PROJECT);
  return project;
}

/** What runs need of shared folders: where each is, and a fresh look. */
export type RunShared = Pick<SharedFolders, 'pathOf' | 'check'>;

/** For runs made without shared folders (tests). */
export const NO_SHARED: RunShared & Pick<SharedFolders, 'forRun'> = {
  pathOf: () => null,
  check: () => Promise.resolve(),
  forRun: () => undefined,
};

/**
 * The folders a run in `project` may work in: its linked folders, or its
 * shared folder when it links none (#1181).
 */
function workFolders(project: Project, shared: RunShared): string[] {
  const linked = project.folders.map((folder) => folder.path);
  if (linked.length > 0) return linked;
  const path = shared.pathOf(project.id);
  return path === null ? [] : [path];
}

/**
 * The folder a new run works in: the one asked for, or the project's only
 * one, which for a project with no linked folder is its shared folder.
 * Looks again whether the shared folder is there, for the run's start.
 */
export async function folderFor(
  projects: ProjectStore,
  projectId: string,
  asked?: string,
  shared: RunShared = NO_SHARED,
): Promise<string> {
  const project = activeProject(projects, projectId);
  const folders = workFolders(project, shared);
  let folder: string;
  if (asked !== undefined) {
    folder = normalizeFolder(asked);
    if (!folders.some((linked) => isInside(folder, linked)))
      throw new RunError('That folder is not linked to this project');
  } else if (folders.length === 1) {
    folder = folders[0]!;
  } else if (folders.length === 0) {
    throw new RunError(
      'Link a folder to this project, or give it a shared folder, first',
    );
  } else {
    throw new RunError("Pick one of the project's folders");
  }
  const [there] = await Promise.all([
    folderExists(folder),
    shared.check(projectId),
  ]);
  if (!there) throw new RunError(`The folder ${folder} is not there`);
  return folder;
}

/**
 * A run resumes only where it may still work: a linked folder (or the
 * shared folder of a project with none) that is there. Looks again whether
 * the shared folder is there, for the run's start.
 */
export async function checkFolder(
  projects: ProjectStore,
  row: RunRow,
  shared: RunShared = NO_SHARED,
): Promise<void> {
  if (row.projectId !== null) {
    const folders = workFolders(activeProject(projects, row.projectId), shared);
    if (!folders.some((folder) => isInside(row.folder, folder)))
      throw new RunError('That folder is no longer linked to the project');
  }
  const [there] = await Promise.all([
    folderExists(row.folder),
    row.projectId === null ? undefined : shared.check(row.projectId),
  ]);
  if (!there) throw new RunError(`The folder ${row.folder} is not there`);
}
