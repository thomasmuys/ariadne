import { app } from 'electron';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import {
  LOGIN_ITEM_NAME,
  type LoginEntry,
  type LoginSystem,
} from './login-item.ts';

/**
 * Where Ariadne can start at sign-in: the installed Windows app, through
 * the user's Run key. `ARIADNE_TRAY=1` elsewhere (end-to-end runs) gets a
 * stand-in kept in `standInFile`, which a run can edit to play Startup apps
 * turning Ariadne off. Development runs on Windows get nothing: their
 * program is Electron itself.
 */
export function loginSystem(
  env: Readonly<Record<string, string | undefined>>,
  standInFile: string,
): LoginSystem | undefined {
  if (process.platform === 'win32' && app.isPackaged) return windowsLogin();
  if (env.ARIADNE_TRAY === '1') return standInLogin(standInFile);
  return undefined;
}

function windowsLogin(): LoginSystem {
  return {
    entries: (path) =>
      app
        .getLoginItemSettings({ path })
        .launchItems.filter((item) => item.scope === 'user')
        .map(({ name, path: program, args, enabled }) => ({
          name,
          path: program,
          args,
          enabled,
        })),
    write: ({ path, args, enabled }) =>
      app.setLoginItemSettings({
        openAtLogin: true,
        path,
        args,
        enabled,
        name: LOGIN_ITEM_NAME,
      }),
    remove: () =>
      app.setLoginItemSettings({ openAtLogin: false, name: LOGIN_ITEM_NAME }),
  };
}

function standInLogin(file: string): LoginSystem {
  const read = (): LoginEntry | undefined => {
    const data = readJsonFile(file);
    if (typeof data !== 'object' || data === null) return undefined;
    const { path, args, enabled } = data as Record<string, unknown>;
    if (typeof path !== 'string' || !Array.isArray(args)) return undefined;
    return {
      name: LOGIN_ITEM_NAME,
      path,
      args: args.filter((arg): arg is string => typeof arg === 'string'),
      enabled: enabled !== false,
    };
  };
  return {
    entries: (path) => {
      const entry = read();
      return entry?.path.toLowerCase() === path.toLowerCase() ? [entry] : [];
    },
    write: (entry) => writeJsonFile(file, entry),
    remove: () => writeJsonFile(file, null),
  };
}
