import {
  folderExists,
  isInside,
  normalizeFolder,
  type ProjectStore,
} from '../../projects.ts';
import type { RunRow } from '../records/records.ts';
import { RunError } from '../run-error.ts';

/** The folder a new run works in: the one asked for, or the project's only one. */
export async function folderFor(
  projects: ProjectStore,
  projectId: string,
  asked?: string,
): Promise<string> {
  const project = projects.get(projectId);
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
    const linked = projects
      .get(row.projectId)
      .folders.map((folder) => folder.path);
    if (!linked.some((folder) => isInside(row.folder, folder)))
      throw new RunError('That folder is no longer linked to the project');
  }
  if (!(await folderExists(row.folder)))
    throw new RunError(`The folder ${row.folder} is not there`);
}
