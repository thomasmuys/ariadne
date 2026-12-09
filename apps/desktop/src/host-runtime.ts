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
 * another name. One copy per version, made at the first launch of that
 * version; copies of other versions are removed once no host uses them.
 */
export interface StagedRuntime {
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
  /** Where the copies live; must be outside `installDir`. */
  root: string;
  version: string;
}): Promise<StagedRuntime> {
  const { installDir, exePath, root, version } = options;
  if (!isSafeName(version)) throw new Error(`Unexpected version: ${version}`);
  const exeName = basename(exePath);
  const target = join(root, version);
  const staged: StagedRuntime = {
    nodePath: join(target, hostExecutableName(exeName)),
    relocate: (path) => join(target, relative(installDir, path)),
  };
  if (await isFile(staged.nodePath)) return staged;

  const partial = join(root, `${version}.partial-${process.pid}`);
  await rm(partial, { recursive: true, force: true });
  try {
    await cp(installDir, partial, {
      recursive: true,
      // The executable gets its new name below; `ariadne.exe` in the copy
      // would be stopped by the installer like the app itself.
      filter: (source) => source !== exePath,
    });
    await cp(exePath, join(partial, hostExecutableName(exeName)));
    await rename(partial, target);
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
      .map((name) =>
        rm(join(root, name), { recursive: true, force: true }).catch(
          (error: unknown) =>
            console.warn(`[host-runtime] could not remove ${name}`, error),
        ),
      ),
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

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
