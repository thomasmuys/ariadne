import { isAbsolute, normalize, sep } from 'node:path';

/*
 * Which project a session outside Ariadne worked for: the one whose linked
 * folder holds the folder the session ran in, the deepest if several do.
 */

export interface LinkedFolder {
  projectId: string;
  path: string;
}

/** Paths compared as the computer's file system does. */
const key = (path: string, caseless: boolean) => {
  const normal = normalize(path).replace(/[\\/]+$/, '');
  return caseless ? normal.toLowerCase() : normal;
};

/**
 * A matcher of folders to projects, over the folders linked to projects.
 * On Windows and macOS, case is ignored, as their file systems do.
 */
export function projectMatcher(
  folders: readonly LinkedFolder[],
  caseless = process.platform !== 'linux',
): (cwd: string | null) => string | null {
  const linked = folders
    .filter((folder) => isAbsolute(folder.path))
    .map((folder) => ({
      projectId: folder.projectId,
      path: key(folder.path, caseless),
    }))
    // The deepest first, so a nested project's folder wins.
    .sort((a, b) => b.path.length - a.path.length);
  const found = new Map<string, string | null>();
  return (cwd) => {
    if (cwd === null || !isAbsolute(cwd)) return null;
    const folder = key(cwd, caseless);
    let projectId = found.get(folder);
    if (projectId === undefined) {
      projectId =
        linked.find(
          (each) => folder === each.path || folder.startsWith(each.path + sep),
        )?.projectId ?? null;
      found.set(folder, projectId);
    }
    return projectId;
  };
}
