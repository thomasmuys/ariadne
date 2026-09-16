import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';

export interface PersonalDataPaths {
  readonly root: string;
  readonly database: string;
  readonly resources: string;
  readonly cache: string;
  readonly logs: string;
  readonly credentials: string;
  readonly session: string;
  readonly crashes: string;
}

interface PersonalDataApplication {
  getPath(name: 'appData'): string;
  setPath(name: 'userData' | 'sessionData' | 'crashDumps', path: string): void;
  setAppLogsPath(path: string): void;
  readonly commandLine: {
    hasSwitch(name: string): boolean;
    getSwitchValue(name: string): string;
  };
}

// Resolve existing ancestors too: a new directory below a junction must not
// silently redirect writes into the checkout or installed application.
function physicalPath(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  if (parent === path)
    throw new Error('Application-data location is unavailable');
  return join(physicalPath(parent), basename(path));
}

function contains(parent: string, child: string): boolean {
  const difference = relative(parent, child);
  return (
    difference === '' ||
    (!isAbsolute(difference) &&
      difference !== '..' &&
      !difference.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`))
  );
}

/** Desktop composition only. Never accept a renderer-provided filesystem path. */
export function preparePersonalData(
  root: string,
  applicationDirectories: readonly string[],
): PersonalDataPaths {
  if (!isAbsolute(root))
    throw new Error('Application-data path must be absolute');
  const normalizedRoot = resolve(root);
  const physicalRoot = physicalPath(normalizedRoot);
  for (const directory of applicationDirectories) {
    const applicationDirectory = physicalPath(resolve(directory));
    if (
      contains(applicationDirectory, physicalRoot) ||
      contains(physicalRoot, applicationDirectory)
    )
      throw new Error(
        'Application data must be outside application directories',
      );
  }
  const paths = {
    root: normalizedRoot,
    database: join(normalizedRoot, 'database'),
    resources: join(normalizedRoot, 'resources'),
    cache: join(normalizedRoot, 'cache'),
    logs: join(normalizedRoot, 'logs'),
    credentials: join(normalizedRoot, 'credentials'),
    session: join(normalizedRoot, 'cache', 'session'),
    crashes: join(normalizedRoot, 'logs', 'crashes'),
  } satisfies PersonalDataPaths;
  for (const path of Object.values(paths)) {
    if (
      path !== normalizedRoot &&
      existsSync(path) &&
      lstatSync(path).isSymbolicLink()
    )
      throw new Error(
        'Application-data categories must be separate directories',
      );
    if (!contains(physicalRoot, physicalPath(path)))
      throw new Error('Application-data category leaves its root');
  }
  // Add missing directories only. No database creation, replacement, migration,
  // deletion, credential persistence or fallback to the current directory.
  for (const path of Object.values(paths))
    mkdirSync(path, { recursive: true, mode: 0o700 });
  return paths;
}

/** Call before Electron readiness or any Chromium session is created. */
export function configurePersonalData(
  application: PersonalDataApplication,
  applicationDirectories: readonly string[],
): PersonalDataPaths {
  const root = application.commandLine.hasSwitch('user-data-dir')
    ? application.commandLine.getSwitchValue('user-data-dir')
    : join(application.getPath('appData'), 'Ariadne');
  const paths = preparePersonalData(root, applicationDirectories);
  application.setPath('userData', paths.root);
  application.setPath('sessionData', paths.session);
  application.setAppLogsPath(paths.logs);
  application.setPath('crashDumps', paths.crashes);
  return paths;
}
