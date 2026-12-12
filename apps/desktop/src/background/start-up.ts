import { app, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import {
  OPEN_STARTUP_APPS_CHANNEL,
  SET_START_IN_TRAY_CHANNEL,
  SET_START_WITH_WINDOWS_CHANNEL,
  type StartUpState,
} from './channels.ts';
import { LoginItem } from './login-item.ts';
import { loginSystem } from './login-system.ts';
import type { BackgroundSettings } from './store.ts';

/** Windows' Settings › Apps › Startup, where the user turns startup apps on and off. */
const STARTUP_APPS = 'ms-settings:startupapps';

/**
 * Start Ariadne when I sign in to Windows (#1042): the login item, its two
 * settings and the link to Windows' Startup apps. Nothing where Ariadne
 * can't start at sign-in.
 */
export function setUpStartUp(options: {
  windows: AppWindows;
  settings: () => BackgroundSettings;
  save: (change: Partial<BackgroundSettings>) => void;
  /** Something the windows show changed. */
  changed: () => void;
}): {
  /** The setting for `BackgroundState`; empty where it isn't offered. */
  state(): { startUp?: StartUpState };
  /** Rewrites a login item for another copy; call once the app is ready. */
  start(): void;
} {
  const { windows, settings, save, changed } = options;
  const system = loginSystem(
    process.env,
    join(app.getPath('userData'), 'login-item-stand-in.json'),
  );
  const login =
    system &&
    new LoginItem({
      system,
      program: process.execPath,
      known: () => settings().loginPath,
      remember: (program) => save({ loginPath: program }),
    });

  /** Runs a change to the Run key, saying what went wrong to the window. */
  const write = (change: () => void) => {
    if (!login) throw new Error('Ariadne can’t start with Windows here');
    change();
    changed();
  };
  windows.handle(SET_START_WITH_WINDOWS_CHANNEL, (_event, on) => {
    if (typeof on !== 'boolean') throw new Error('Not a setting');
    write(() => login?.set(on, settings().startInTray));
  });
  windows.handle(SET_START_IN_TRAY_CHANNEL, (_event, inTray) => {
    if (typeof inTray !== 'boolean') throw new Error('Not a setting');
    write(() => {
      save({ startInTray: inTray });
      login?.repair(inTray);
    });
  });
  ipcMain.on(OPEN_STARTUP_APPS_CHANNEL, (event) => {
    if (!windows.isOwnFrame(event.senderFrame)) return;
    if (process.platform !== 'win32') return;
    shell.openExternal(STARTUP_APPS).catch((error: unknown) => {
      console.warn('[background] could not open Startup apps', error);
    });
  });

  return {
    state: () => {
      if (!login) return {};
      try {
        return {
          startUp: { ...login.state(), inTray: settings().startInTray },
        };
      } catch (error) {
        console.warn('[background] could not read the login item', error);
        return {};
      }
    },
    start() {
      try {
        login?.repair(settings().startInTray);
      } catch (error) {
        console.warn('[background] could not repair the login item', error);
      }
    },
  };
}
