import type { Project } from '@ariadne/contracts';

/** How long to wait for a folder on a share that may be gone. */
export const FOLDER_CHECK_MS = 3000;

export interface OpenFolderDeps {
  /** The projects as the host has them now. */
  listProjects: () => Promise<readonly Project[]>;
  /** Whether `path` is a folder; rejects when it is not there. */
  isDirectory: (path: string) => Promise<boolean>;
  /** Shows the folder in the system file manager; resolves to an error message or ''. */
  openPath: (path: string) => Promise<string>;
  timeoutMs?: number;
}

/**
 * Opens a project's linked folder in the system file manager. Only folders
 * some project links can be opened, and only while they are folders: a
 * window must not be able to open (and so run) any file on disk.
 */
export async function openLinkedFolder(
  path: unknown,
  deps: OpenFolderDeps,
): Promise<void> {
  if (typeof path !== 'string' || path.length === 0) {
    throw new Error('Not a linked folder');
  }
  const projects = await deps.listProjects();
  const linked = projects.some((project) =>
    project.folders.some((folder) => folder.path === path),
  );
  if (!linked) throw new Error('Not a linked folder');
  const folder = await withTimeout(
    deps.isDirectory(path).catch(() => false),
    deps.timeoutMs ?? FOLDER_CHECK_MS,
  );
  if (folder === undefined) {
    throw new Error(`${path} did not answer. Is the drive connected?`);
  }
  if (!folder) throw new Error(`${path} is not on this computer right now.`);
  const failure = await deps.openPath(path);
  if (failure) throw new Error(`Could not open ${path}: ${failure}`);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
