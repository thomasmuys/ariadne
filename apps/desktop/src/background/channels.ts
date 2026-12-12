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
/** Main asks a window to show Settings › Background (from the tray or a notification). */
export const OPEN_BACKGROUND_SETTINGS_CHANNEL =
  'ariadne:open-background-settings';

/** How Ariadne runs in the background on this computer. */
export interface BackgroundState {
  /** Whether closing the window can keep Ariadne in the tray here. */
  supported: boolean;
  /** When I close the window: true keeps running in the tray. */
  closeToTray: boolean;
  /** `process.platform` of the main process. */
  platform: string;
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
  onBackground(listener: (state: BackgroundState) => void): () => void;
  backgroundNow(): Promise<BackgroundNow>;
  /** Quits Ariadne for real, asking first while agent runs work. */
  quitApp(): void;
  /** Hides every window in the tray, as closing the last one does. */
  closeToTray(): void;
  onOpenBackgroundSettings(listener: () => void): () => void;
}

export function backgroundApi(ipc: RendererIpc): BackgroundApi {
  return {
    getBackground: () =>
      ipc.invoke(GET_BACKGROUND_CHANNEL) as Promise<BackgroundState>,
    setCloseToTray: (keepRunning) =>
      ipc.invoke(SET_CLOSE_TO_TRAY_CHANNEL, keepRunning) as Promise<void>,
    onBackground: (listener) => listen(ipc, BACKGROUND_CHANNEL, listener),
    backgroundNow: () =>
      ipc.invoke(BACKGROUND_NOW_CHANNEL) as Promise<BackgroundNow>,
    quitApp: () => ipc.send(QUIT_APP_CHANNEL),
    closeToTray: () => ipc.send(CLOSE_TO_TRAY_CHANNEL),
    onOpenBackgroundSettings: (listener) =>
      listen(ipc, OPEN_BACKGROUND_SETTINGS_CHANNEL, listener),
  };
}
