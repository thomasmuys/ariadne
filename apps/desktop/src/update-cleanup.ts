import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The folder name electron-builder gives the downloaded installers
 * (`updaterCacheDirName` in `app-update.yml`), or undefined if absent. It
 * comes from the package name, so for `@ariadne/desktop` it is
 * `'@ariadnedesktop-updater'`, quoted because YAML reserves `@`.
 */
export function updaterCacheDirName(appUpdateYml: string): string | undefined {
  const match =
    /^updaterCacheDirName:\s*['"]?(@?[A-Za-z0-9._-]+)['"]?\s*$/m.exec(
      appUpdateYml,
    );
  const name = match?.[1];
  return name && name !== '.' && name !== '..' ? name : undefined;
}

/**
 * Removes what an update leaves behind once the new version runs: the
 * downloaded installer in `pendingDir`. The installer itself removes the old
 * version's program files. Remembers the running version in `versionFile`.
 * Returns true when this launch is the first after an update.
 */
export function cleanUpAfterUpdate(options: {
  version: string;
  versionFile: string;
  pendingDir: string | undefined;
}): boolean {
  let previous: string | undefined;
  try {
    previous = readFileSync(options.versionFile, 'utf8').trim();
  } catch {
    previous = undefined;
  }
  const updated = previous !== undefined && previous !== options.version;
  if (updated && options.pendingDir) {
    rmSync(options.pendingDir, { recursive: true, force: true });
  }
  if (previous !== options.version) {
    writeFileSync(options.versionFile, options.version);
  }
  return updated;
}

/** electron-updater's own folder on Windows. */
export function windowsUpdaterDir(
  cacheDirName: string,
  env: NodeJS.ProcessEnv,
  home: string,
): string {
  const base = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  return join(base, cacheDirName);
}

/** Where electron-updater keeps downloads on Windows. */
export function windowsPendingDir(
  cacheDirName: string,
  env: NodeJS.ProcessEnv,
  home: string,
): string {
  return join(windowsUpdaterDir(cacheDirName, env, home), 'pending');
}

/**
 * Removes files in electron-updater's folder that nothing uses. Call at
 * launch, before any download starts.
 *
 * - `installer.exe`: every install copies its installer there, as the base
 *   for partial downloads. Ariadne downloads whole installers (private
 *   releases cannot serve partial ones) and keeps its own copy for rollbacks,
 *   so this one only takes space.
 * - `pending/temp-*`: a download cut off by quitting the app. electron-updater
 *   only overwrites it when the next download starts.
 *
 * Errors are ignored: a file in use is tried again at the next launch.
 */
export function removeUpdaterLeftovers(updaterDir: string): void {
  for (const name of ['installer.exe', 'current.blockmap']) {
    try {
      rmSync(join(updaterDir, name), { force: true });
    } catch {
      // In use: next launch.
    }
  }
  const pending = join(updaterDir, 'pending');
  let names: string[];
  try {
    names = readdirSync(pending);
  } catch {
    return;
  }
  for (const name of names) {
    // electron-updater names them temp-<file>, or <n>-temp-<file> when that
    // name was taken.
    if (!/^(\d+-)?temp-/.test(name)) continue;
    try {
      rmSync(join(pending, name), { force: true });
    } catch {
      // In use: next launch.
    }
  }
}
