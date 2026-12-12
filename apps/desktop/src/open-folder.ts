import type { Project } from '@ariadne/contracts';
import { basename, extname } from 'node:path';
import { withTimeout } from './with-timeout.ts';

/** How long to wait for a folder on a share that may be gone. */
const FOLDER_CHECK_MS = 3000;

export interface OpenFolderDeps {
  /** The projects as the host has them now. */
  listProjects: () => Promise<readonly Project[]>;
  /** Project `projectId`'s shared folder, or null for none. */
  sharedFolder: (projectId: string) => Promise<string | null>;
  /** Whether `path` is a folder; rejects when it is not there. */
  isDirectory: (path: string) => Promise<boolean>;
  /** Where `path` really is, with links followed. */
  realpath: (path: string) => Promise<string>;
  /** Shows the folder in the system file manager; resolves to an error message or ''. */
  openPath: (path: string) => Promise<string>;
  /** Shows `path` selected in its parent folder, without opening it. */
  showItemInFolder: (path: string) => void;
  timeoutMs?: number;
}

/**
 * Folders macOS runs or installs rather than shows (an app is a folder).
 * Such a folder is shown in its parent instead of being opened.
 */
const BUNDLE_EXTENSIONS = new Set([
  '.app',
  '.action',
  '.bundle',
  '.component',
  '.framework',
  '.kext',
  '.mdimporter',
  '.mpkg',
  '.pkg',
  '.plugin',
  '.prefpane',
  '.qlgenerator',
  '.saver',
  '.service',
  '.systemextension',
  '.workflow',
  '.xpc',
]);

/** True for a folder the system would run instead of showing. */
export function isBundle(path: string): boolean {
  return BUNDLE_EXTENSIONS.has(extname(basename(path)).toLowerCase());
}

/**
 * Opens a project's linked or shared folder in the system file manager.
 * Only folders some project links or shares can be opened, and only while
 * they are folders: a window must not be able to open (and so run) any
 * file on disk.
 */
export async function openLinkedFolder(
  path: unknown,
  deps: OpenFolderDeps,
): Promise<void> {
  if (typeof path !== 'string' || path.length === 0) {
    throw new Error('Not a linked folder');
  }
  const projects = await deps.listProjects();
  const linked =
    projects.some((project) =>
      project.folders.some((folder) => folder.path === path),
    ) ||
    // Linked folders need no host call; one project's failing answer (one
    // deleted meanwhile) must not stop another's folder from opening.
    (
      await Promise.allSettled(projects.map(({ id }) => deps.sharedFolder(id)))
    ).some((shared) => shared.status === 'fulfilled' && shared.value === path);
  if (!linked) throw new Error('Not a linked folder');
  // Opens where a link really points, so a link to an app is caught too.
  const real = await withTimeout(
    deps
      .realpath(path)
      .then(async (target) =>
        (await deps.isDirectory(target)) ? target : null,
      )
      .catch(() => null),
    deps.timeoutMs ?? FOLDER_CHECK_MS,
  );
  if (real === undefined) {
    throw new Error(`${path} did not answer. Is the drive connected?`);
  }
  if (real === null) {
    throw new Error(`${path} is not on this computer right now.`);
  }
  if (isBundle(real)) {
    deps.showItemInFolder(real);
    return;
  }
  const failure = await deps.openPath(real);
  if (failure) throw new Error(`Could not open ${path}: ${failure}`);
}
