import { listen, type RendererIpc } from '../bridge-ipc.ts';

/** A window asks how Ariadne runs in the background (`BackgroundState`). */
export const GET_BACKGROUND_CHANNEL = 'ariadne:get-background';
/** A window changes When I close the window (a boolean: keep running). */
export const SET_CLOSE_TO_TRAY_CHANNEL = 'ariadne:set-close-to-tray';
/** Main tells every window the setting changed (`BackgroundState`). */
export const BACKGROUND_CHANNEL = 'ariadne:background';
/** A window asks what runs right now (`BackgroundNow`). */
export const BACKGROUND_NOW_CHANNEL = 'ariadne:background-now';
/** A window asks to quit, which asks first while agent runs work. */
export const QUIT_APP_CHANNEL = 'ariadne:quit-app';
/** A window asks to hide every window in the tray. */
export const CLOSE_TO_TRAY_CHANNEL = 'ariadne:close-to-tray';
/** A window turns Start Ariadne when I sign in to Windows on or off (a boolean). */
export const SET_START_WITH_WINDOWS_CHANNEL = 'ariadne:set-start-with-windows';
/** A window changes Start in the tray, without a window (a boolean). */
export const SET_START_IN_TRAY_CHANNEL = 'ariadne:set-start-in-tray';
/** A window asks to open Windows' Startup apps settings. */
export const OPEN_STARTUP_APPS_CHANNEL = 'ariadne:open-startup-apps';
/**
 * Main asks a window to show a Settings section by its id: Background from
 * the tray or the first-close notification, Updates (`about`) from the
 * rollback notification. An unknown id opens Background.
 */
export const OPEN_SETTINGS_CHANNEL = 'ariadne:open-settings';

/** How Ariadne runs in the background on this computer. */
export interface BackgroundState {
  /** Whether closing the window can keep Ariadne in the tray here. */
  supported: boolean;
  /** When I close the window: true keeps running in the tray. */
  closeToTray: boolean;
  /** `process.platform` of the main process. */
  platform: string;
  /** Starting at sign-in; left out where Ariadne can't (`login-system.ts`). */
  startUp?: StartUpState;
}

/** Start Ariadne when I sign in to Windows, and how. */
export interface StartUpState {
  /** Windows starts Ariadne when the user signs in. */
  on: boolean;
  /** It starts in the tray, without a window. */
  inTray: boolean;
  /** On, but Windows' Startup apps turned it off, so it won't start. */
  turnedOffInWindows: boolean;
}

/** What Ariadne is doing right now, for Settings › Background. */
export interface BackgroundNow {
  /** When this app started, as an ISO time. */
  since: string;
  /** Agent runs at work; null when the host can't say now. */
  runsWorking: number | null;
  /** The app's processes and the host's together, in MB; null when unknown. */
  memoryMb: number | null;
}

/** Running in the background: the close setting, what runs, and quitting. */
export interface BackgroundApi {
  getBackground(): Promise<BackgroundState>;
  setCloseToTray(keepRunning: boolean): Promise<void>;
  setStartWithWindows(on: boolean): Promise<void>;
  setStartInTray(inTray: boolean): Promise<void>;
  /** Opens Windows' Settings › Apps › Startup. */
  openStartupApps(): void;
  onBackground(listener: (state: BackgroundState) => void): () => void;
  backgroundNow(): Promise<BackgroundNow>;
  /** Quits Ariadne for real, asking first while agent runs work. */
  quitApp(): void;
  /** Hides every window in the tray, as closing the last one does. */
  closeToTray(): void;
  /** Main asks to show Settings on section `id`. */
  onOpenSettings(listener: (id: string) => void): () => void;
}

export function backgroundApi(ipc: RendererIpc): BackgroundApi {
  return {
    getBackground: () =>
      ipc.invoke(GET_BACKGROUND_CHANNEL) as Promise<BackgroundState>,
    setCloseToTray: (keepRunning) =>
      ipc.invoke(SET_CLOSE_TO_TRAY_CHANNEL, keepRunning) as Promise<void>,
    setStartWithWindows: (on) =>
      ipc.invoke(SET_START_WITH_WINDOWS_CHANNEL, on) as Promise<void>,
    setStartInTray: (inTray) =>
      ipc.invoke(SET_START_IN_TRAY_CHANNEL, inTray) as Promise<void>,
    openStartupApps: () => ipc.send(OPEN_STARTUP_APPS_CHANNEL),
    onBackground: (listener) => listen(ipc, BACKGROUND_CHANNEL, listener),
    backgroundNow: () =>
      ipc.invoke(BACKGROUND_NOW_CHANNEL) as Promise<BackgroundNow>,
    quitApp: () => ipc.send(QUIT_APP_CHANNEL),
    closeToTray: () => ipc.send(CLOSE_TO_TRAY_CHANNEL),
    onOpenSettings: (listener) => listen(ipc, OPEN_SETTINGS_CHANNEL, listener),
  };
}
