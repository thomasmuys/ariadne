import { createHash } from 'node:crypto';
import { cp, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join, relative } from 'node:path';

/**
 * Copies of the installed app that the host runs from, so an update can
 * replace the install folder while the host keeps agent runs going.
 *
 * The Windows installer stops every process that runs from the install
 * folder, or with the app's own file name when it cannot tell where a process
 * runs from, and cannot replace files that are in use. So the host runs from
 * `<root>/<version>`, a copy of the install folder whose executable has
 * another name. `<build>` tells apart two installs that carry the same
 * version (local builds, a re-run of CI). One copy per install, made at its
 * first launch; other copies are removed once no host uses them.
 */
export interface StagedRuntime {
  /** The copy's folder name inside the root; pass it to `pruneHostRuntimes`. */
  name: string;
  /** The renamed executable that runs the host in Node mode. */
  nodePath: string;
  /** Maps a path inside the install folder to the same file in the copy. */
  relocate(path: string): string;
}

/** The name the copy's executable gets: `ariadne.exe` becomes `ariadne-host.exe`. */
export function hostExecutableName(exeName: string): string {
  const ext = extname(exeName);
  return `${basename(exeName, ext)}-host${ext}`;
}

/**
 * Returns the copy for `version`, making it first if needed. A copy is made in
 * a temporary folder and renamed when complete, so a half-made copy is never
 * used.
 */
export async function stageHostRuntime(options: {
  /** The install folder (where the app's executable is). */
  installDir: string;
  /** The app's executable, inside `installDir`. */
  exePath: string;
  /** A file that changes with every build (the host's bundle). */
  marker: string;
  /** Where the copies live; must be outside `installDir`. */
  root: string;
  version: string;
}): Promise<StagedRuntime> {
  const { installDir, exePath, root, version } = options;
  if (!isSafeName(version)) throw new Error(`Unexpected version: ${version}`);
  const exeName = basename(exePath);
  const name = `${version}-${await fingerprint(exePath, options.marker)}`;
  const target = join(root, name);
  const staged: StagedRuntime = {
    name,
    nodePath: join(target, hostExecutableName(exeName)),
    relocate: (path) => join(target, relative(installDir, path)),
  };
  if (await isFile(staged.nodePath)) return staged;

  const partial = join(root, `${name}.partial-${process.pid}`);
  await rm(partial, { recursive: true, force: true });
  try {
    await cp(installDir, partial, {
      recursive: true,
      // The executable gets its new name below; `ariadne.exe` in the copy
      // would be stopped by the installer like the app itself.
      filter: (source) => source !== exePath,
    });
    await cp(exePath, join(partial, hostExecutableName(exeName)));
    // Windows cannot rename onto an existing folder: clear a broken one.
    await rm(target, { recursive: true, force: true });
    await renameWithRetry(partial, target);
  } catch (error) {
    await rm(partial, { recursive: true, force: true }).catch(() => undefined);
    // Another launch may have finished the same copy meanwhile.
    if (await isFile(staged.nodePath)) return staged;
    throw error;
  }
  return staged;
}

/**
 * Removes copies of other versions, and copies left half-made. Call only once
 * no host runs from them: when the app is about to start its own host. A copy
 * still in use (Windows refuses to delete it) is left for a later launch.
 */
export async function pruneHostRuntimes(
  root: string,
  keep: string,
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((name) => name !== keep)
      .map(async (name) => {
        const path = join(root, name);
        // Windows refuses to rename a folder with a running program in it, so
        // a copy still in use stays whole instead of losing the files that
        // are not locked. Removing is safe once it has moved.
        const trash = name.startsWith('.trash-')
          ? path
          : join(root, `.trash-${process.pid}-${Date.now()}-${name}`);
        try {
          if (trash !== path) await rename(path, trash);
          await rm(trash, { recursive: true, force: true });
        } catch (error) {
          console.warn(`[host-runtime] left ${name} for a later launch`, error);
        }
      }),
  );
}

/** Where the copies live on Windows: next to electron-updater's own folder. */
export function windowsRuntimeRoot(
  env: NodeJS.ProcessEnv,
  home: string,
  appName: string,
): string {
  const base = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  return join(base, `${appName}-host`);
}

function isSafeName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(name) && !name.includes('..');
}

/** Size and time of the executable and the marker, hashed: one value per build. */
async function fingerprint(exePath: string, marker: string): Promise<string> {
  const parts = await Promise.all(
    [exePath, marker].map(async (path) => {
      const info = await stat(path);
      return `${info.size}:${Math.floor(info.mtimeMs)}`;
    }),
  );
  return createHash('sha256')
    .update(parts.join('|'))
    .digest('hex')
    .slice(0, 10);
}

/** A fresh copy can be held open for a moment by a virus scanner. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
