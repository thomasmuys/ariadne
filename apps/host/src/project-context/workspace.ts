import {
  MAX_BRANCH_CHARS,
  type LinkedFolderState,
  type Project,
  type ProjectWorkspace,
} from '@ariadne/contracts';
import { findProgram, repositoryOf } from '../git.ts';
import { folderExists } from '../projects.ts';

/**
 * What `project`'s workspace holds now: each linked folder looked at on
 * disk, side by side. Every look is capped (a folder check at a few
 * seconds, Git at its own timeout), so a network drive that is gone never
 * stalls the answer for long.
 */
export async function projectWorkspace(
  project: Project,
): Promise<ProjectWorkspace> {
  const git = (await findProgram('git')) !== undefined;
  const folders = await Promise.all(
    project.folders.map(({ path }) => linkedFolderState(path, git)),
  );
  return { projectId: project.id, folders, git };
}

async function linkedFolderState(
  path: string,
  git: boolean,
): Promise<LinkedFolderState> {
  if (!(await folderExists(path))) return { state: 'missing', path };
  // Git gone since it was looked up reads as no repository, like no Git.
  const repository = git
    ? await repositoryOf(path).catch(() => undefined)
    : undefined;
  if (!repository) return { state: 'folder', path };
  const { root, branch } = repository;
  return {
    state: 'repository',
    path,
    root,
    branch: branch?.slice(0, MAX_BRANCH_CHARS) ?? null,
  };
}
