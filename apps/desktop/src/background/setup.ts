import { isRunLive } from '@ariadne/contracts';
import {
  app,
  BaseWindow,
  ipcMain,
  Notification,
  webContents,
  type BrowserWindow,
} from 'electron';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { CaptureWindow } from '../capture-window.ts';
import type { HostClient } from '../host-client.ts';
import { bringForward } from '../notices/shown.ts';
import {
  BACKGROUND_CHANNEL,
  BACKGROUND_NOW_CHANNEL,
  CLOSE_TO_TRAY_CHANNEL,
  GET_BACKGROUND_CHANNEL,
  OPEN_BACKGROUND_SETTINGS_CHANNEL,
  QUIT_APP_CHANNEL,
  SET_CLOSE_TO_TRAY_CHANNEL,
  type BackgroundNow,
  type BackgroundState,
} from './channels.ts';
import { HiddenWindows } from './hidden-windows.ts';
import { createQuit } from './quit.ts';
import { backgroundSupported, closeGoesToTray } from './rules.ts';
import { BackgroundStore } from './store.ts';
import { createTray } from './tray.ts';
import { withTimeout } from '../with-timeout.ts';

export interface BackgroundOptions {
  windows: AppWindows;
  client: HostClient;
  capture: CaptureWindow;
  quickCapture: () => void;
  /** The quick capture hotkey; null when off. */
  captureKey: () => string | null;
}

/** What main wires into the windows, the app menu and its start. */
export interface Background {
  /** Whether closing `window` hides it in the tray instead. */
  hidesOnClose(window: BrowserWindow): boolean;
  /** Closing `window` hid it in the tray. */
  hiddenOnClose(window: BrowserWindow): void;
  /** The last main window closed: quit, or stay in the tray. */
  allClosed(last: BrowserWindow): void;
  /** Quits for real, asking first while agent runs work. */
  quit(): void;
  /** Shows the tray icon; call once the app is ready. */
  start(): void;
  /** The quick capture hotkey changed: the tray's menu shows it. */
  refresh(): void;
}

/**
 * Running in the background (epic #1012): closing the last window keeps
 * Ariadne in the notification area, so reminders, scheduled and working
 * agent runs, mail, send later and backups go on. The tray icon brings it
 * back; Quit there, in the app menu or with Ctrl+Q really quits. A window
 * hidden for ten minutes is closed for real to free its memory. Only on
 * Windows for now (`backgroundSupported`).
 */
export function setUpBackground(options: BackgroundOptions): Background {
  const { windows, client, capture } = options;
  const store = new BackgroundStore(
    join(app.getPath('userData'), 'background.json'),
  );
  // Read before the first window, so its first close already knows.
  let settings = store.get();
  const supported = backgroundSupported(process.platform, process.env);
  const keepRunning = () => supported && settings.closeToTray;
  const startedAt = new Date().toISOString();
  let tray: ReturnType<typeof createTray> | undefined;
  /** Windows the ten-minute rule closed: their close never quits. */
  const closedFromTray = new WeakSet<BrowserWindow>();
  const hidden = new HiddenWindows<BrowserWindow>({
    isAudible: (window) => playsSound(window),
    close: (window) => {
      closedFromTray.add(window);
      return windows.closeSaved(window);
    },
  });
  const askToQuit = createQuit({
    windows,
    client,
    // Staying is staying in the tray only when no window shows.
    inTray: () => keepRunning() && windows.visible().length === 0,
  });
  const quit = () => void askToQuit();
  /** Windows' sign-out and shutdown: no question, Windows won't wait. */
  const quitNow = () => {
    windows.allowClose();
    app.quit();
  };
  const sessionWatch = createSessionWatch(quitNow);

  const open = () => {
    if (!windows.showHidden() && !windows.focus()) windows.create();
  };
  const openSettings = () =>
    bringForward(windows, {
      channel: OPEN_BACKGROUND_SETTINGS_CHANNEL,
      id: '',
    });

  windows.onCreate((window) => {
    sessionWatch.stop();
    window.on('hide', () => {
      if (supported) hidden.hidden(window);
    });
    window.on('show', () => hidden.shown(window));
    window.on('closed', () => hidden.shown(window));
    window.on('session-end', quitNow);
  });

  const state = (): BackgroundState => ({
    supported,
    closeToTray: settings.closeToTray,
    platform: process.platform,
  });
  windows.handle(GET_BACKGROUND_CHANNEL, () => state());
  windows.handle(SET_CLOSE_TO_TRAY_CHANNEL, (_event, value) => {
    if (typeof value !== 'boolean') throw new Error('Not a setting');
    // In force at once, and from the next start once saved. Switched to
    // Quit while hidden, it takes effect at the next close.
    settings = { ...settings, closeToTray: value };
    try {
      settings = store.set({ closeToTray: value });
    } catch (error) {
      console.warn('[background] could not save the setting', error);
    }
    windows.send(BACKGROUND_CHANNEL, state());
  });
  windows.handle(BACKGROUND_NOW_CHANNEL, () => now(client, startedAt));
  ipcMain.on(QUIT_APP_CHANNEL, (event) => {
    if (windows.isOwnFrame(event.senderFrame)) quit();
  });
  ipcMain.on(CLOSE_TO_TRAY_CHANNEL, (event) => {
    if (!windows.isOwnFrame(event.senderFrame) || !supported) return;
    for (const window of windows.visible()) void windows.hide(window);
  });

  return {
    hidesOnClose: (window) =>
      closeGoesToTray({
        keepRunning: keepRunning(),
        otherVisibleWindows: windows.visible().filter((w) => w !== window)
          .length,
      }),
    hiddenOnClose: () => {
      if (settings.toldAboutTray) return;
      tellAboutTray(openSettings);
      try {
        settings = store.set({ toldAboutTray: true });
      } catch (error) {
        console.warn('[background] could not save the setting', error);
      }
    },
    allClosed(last) {
      if (keepRunning() || closedFromTray.has(last)) {
        sessionWatch.start();
        return;
      }
      // The hidden capture window must not keep the app running on its own.
      capture.destroy();
      if (process.platform !== 'darwin') app.quit();
    },
    quit,
    start() {
      if (!supported) return;
      tray = createTray({
        open,
        quickCapture: options.quickCapture,
        settings: openSettings,
        quit,
        captureKey: options.captureKey,
      });
      app.on('will-quit', () => tray?.destroy());
    },
    refresh: () => tray?.refresh(),
  };
}

/** The one notification on the first close to the tray; a click opens the setting. */
function tellAboutTray(openSettings: () => void): void {
  if (!Notification.isSupported()) return;
  const notice = new Notification({
    title: 'Ariadne is still running',
    body: 'Reminders, scheduled runs and mail keep going while the window is closed. Find Ariadne in the notification area, or click here to change this in Settings.',
  });
  notice.on('click', openSettings);
  notice.show();
}

/**
 * With no window open, Windows' sign-out and shutdown still reach Ariadne
 * through a hidden window of its own, which costs no page: `session-end`
 * comes to windows only (`powerMonitor`'s shutdown is Linux and macOS).
 */
function createSessionWatch(onEnd: () => void): {
  start(): void;
  stop(): void;
} {
  let watcher: BaseWindow | undefined;
  return {
    start() {
      if (process.platform !== 'win32' || watcher) return;
      watcher = new BaseWindow({ show: false, skipTaskbar: true });
      watcher.on('session-end', onEnd);
      watcher.on('closed', () => {
        watcher = undefined;
      });
    },
    stop() {
      const closing = watcher;
      watcher = undefined;
      if (closing && !closing.isDestroyed()) closing.destroy();
    },
  };
}

/** Whether a window's page, one of its tabs or a frame in it plays sound. */
function playsSound(window: BrowserWindow): boolean {
  if (window.isDestroyed()) return false;
  return webContents
    .getAllWebContents()
    .some(
      (contents) =>
        !contents.isDestroyed() &&
        contents.isCurrentlyAudible() &&
        ownedBy(contents, window),
    );
}

function ownedBy(contents: Electron.WebContents, window: BrowserWindow) {
  if (contents === window.webContents) return true;
  if (contents.hostWebContents === window.webContents) return true;
  // A web tab is a view in the window's own content view.
  return window.contentView.children.some(
    (view) => 'webContents' in view && view.webContents === contents,
  );
}

/** Since when Ariadne runs, its runs at work and the memory it uses. */
async function now(client: HostClient, since: string): Promise<BackgroundNow> {
  const own = app
    .getAppMetrics()
    .reduce((sum, metric) => sum + metric.memory.workingSetSize, 0);
  if (client.state.status !== 'connected')
    return { since, runsWorking: null, memoryMb: null };
  try {
    const [runs, health] = await Promise.all([
      withTimeout(client.call('runs.list', {}), 2000),
      withTimeout(client.call('health'), 2000),
    ]);
    const hostMb = health?.memoryMb;
    return {
      since,
      runsWorking: runs
        ? runs.filter((run) => isRunLive(run.status)).length
        : null,
      memoryMb: hostMb === undefined ? null : Math.round(own / 1024 + hostMb),
    };
  } catch {
    // The host went away meanwhile: say what is known.
    return { since, runsWorking: null, memoryMb: null };
  }
}
