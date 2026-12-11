import { isArchived, type Project } from '@ariadne/contracts';
import {
  folderExists,
  isInside,
  normalizeFolder,
  type ProjectStore,
} from '../../projects.ts';
import type { RunRow } from '../records/records.ts';
import { RunError } from '../run-error.ts';

/** Why an archived project starts no runs, and what to do. */
export const ARCHIVED_PROJECT =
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

/** The folder a new run works in: the one asked for, or the project's only one. */
export async function folderFor(
  projects: ProjectStore,
  projectId: string,
  asked?: string,
): Promise<string> {
  const project = activeProject(projects, projectId);
  const folders = project.folders.map((folder) => folder.path);
  let folder: string;
  if (asked !== undefined) {
    folder = normalizeFolder(asked);
    if (!folders.some((linked) => isInside(folder, linked)))
      throw new RunError('That folder is not linked to this project');
  } else if (folders.length === 1) {
    folder = folders[0]!;
  } else if (folders.length === 0) {
    throw new RunError('Link a folder to this project first');
  } else {
    throw new RunError("Pick one of the project's folders");
  }
  if (!(await folderExists(folder)))
    throw new RunError(`The folder ${folder} is not there`);
  return folder;
}

/** A run resumes only where it may still work: a linked folder that is there. */
export async function checkFolder(
  projects: ProjectStore,
  row: RunRow,
): Promise<void> {
  if (row.projectId !== null) {
    const linked = activeProject(projects, row.projectId).folders.map(
      (folder) => folder.path,
    );
    if (!linked.some((folder) => isInside(row.folder, folder)))
      throw new RunError('That folder is no longer linked to the project');
  }
  if (!(await folderExists(row.folder)))
    throw new RunError(`The folder ${row.folder} is not there`);
}
