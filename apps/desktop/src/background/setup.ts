import { isRunLive } from '@ariadne/contracts';
import {
  app,
  dialog,
  ipcMain,
  Notification,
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
  OPEN_SETTINGS_CHANNEL,
  QUIT_APP_CHANNEL,
  SET_CLOSE_TO_TRAY_CHANNEL,
  type BackgroundNow,
  type BackgroundState,
} from './channels.ts';
import { HiddenWindows } from './hidden-windows.ts';
import { createQuit } from './quit.ts';
import { createSessionWatch } from './session-watch.ts';
import { playsSound } from './window-sound.ts';
import {
  backgroundSupported,
  closeGoesToTray,
  type QuitQuestion,
} from './rules.ts';
import { firstWindow, type StartTrial } from './start-mode.ts';
import { setUpStartUp } from './start-up.ts';
import { BackgroundStore, type BackgroundSettings } from './store.ts';
import { readTrial, TRIAL_FILE, trialKind } from '../update-rollback.ts';
import { createTray } from './tray.ts';
import { trayFeed } from './tray-feed.ts';
import { trayStatus } from './tray-status.ts';
import type { AppUpdates } from '../app-updates.ts';
import type { NoticePauseSetup } from '../notices/pause-setup.ts';
import { OPEN_RUN_CHANNEL } from '../run-notices/channels.ts';
import { withTimeout } from '../with-timeout.ts';

/** How long Quit and Right now wait for the host to answer. */
const HOST_WAIT_MS = 2000;

export interface BackgroundOptions {
  windows: AppWindows;
  client: HostClient;
  capture: CaptureWindow;
  quickCapture: () => void;
  /** The quick capture hotkey; null when off. */
  captureKey: () => string | null;
  /** The update flow, whose ready update the tray offers. */
  updates: Pick<AppUpdates, 'state' | 'onState' | 'update'>;
  /** Pause notifications, which the tray's menu sets. */
  pause: NoticePauseSetup;
}

/** What main wires into the windows, the app menu and its start. */
export interface Background {
  /** Whether closing `window` hides it in the tray instead. */
  hidesOnClose(window: BrowserWindow): boolean;
  /** Closing `window` hid it in the tray. */
  hiddenOnClose(window: BrowserWindow): void;
  /** The last main window closed: quit, or stay in the tray. */
  allClosed(last: BrowserWindow): void;
  /** The app started quitting (true), or the quit was called off (false). */
  setQuitting(quitting: boolean): void;
  /** Quits for real, asking first while agent runs work. */
  quit(): void;
  /** Shows the tray icon; call once the app is ready. */
  start(): void;
  /** The quick capture hotkey changed: the tray's menu shows it. */
  refresh(): void;
  /**
   * Opens the first window, or none in the tray when Windows started
   * Ariadne at sign-in or an update begun in the tray did. Once ready.
   */
  openFirstWindow(): void;
  /** No window shows: Ariadne waits in the tray. */
  inTray(): boolean;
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
  const userData = app.getPath('userData');
  // Read before the first window, so its first close already knows.
  const { get: current, save } = keptSettings(
    new BackgroundStore(join(userData, 'background.json')),
  );
  const supported = backgroundSupported(process.platform, process.env);
  // Now, before the update flow reads the trial record and removes it.
  const first = firstWindow({
    supported,
    args: process.argv.slice(1),
    trial: startTrial(join(userData, TRIAL_FILE)),
  });
  const keepRunning = () => supported && current().closeToTray;
  const startedAt = new Date().toISOString();
  let tray: ReturnType<typeof createTray> | undefined;
  const { hidden, closedFromTray } = freeHiddenWindows(windows);
  /** Set while the app quits: a window closing then must not keep it running. */
  let quitting = false;
  const askToQuit = createQuit({
    workingRuns: () => workingRuns(client),
    ask: (question) => askFirst(windows, question),
    quit: () => app.quit(),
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
  const openSettings = (section = 'background') =>
    bringForward(windows, { channel: OPEN_SETTINGS_CHANNEL, id: section });

  windows.onCreate((window) => {
    sessionWatch.stop();
    window.on('hide', () => {
      if (supported) hidden.hidden(window);
    });
    window.on('show', () => {
      hidden.shown(window);
      closedFromTray.delete(window);
    });
    window.on('closed', () => hidden.shown(window));
    window.on('session-end', quitNow);
  });

  const startUp = setUpStartUp({
    windows,
    settings: current,
    save,
    changed: () => windows.send(BACKGROUND_CHANNEL, state()),
  });
  const state = (): BackgroundState => ({
    supported,
    closeToTray: current().closeToTray,
    platform: process.platform,
    ...startUp.state(),
  });
  handleBackgroundIpc({
    windows,
    client,
    state,
    startedAt,
    quit,
    supported,
    // Switched to Quit while hidden, it takes effect at the next close.
    setCloseToTray: (value) => save({ closeToTray: value }),
  });

  return {
    hidesOnClose: (window) =>
      closeGoesToTray({
        keepRunning: keepRunning() && !quitting,
        otherVisibleWindows: windows.visible().filter((w) => w !== window)
          .length,
      }),
    hiddenOnClose: () => {
      if (current().toldAboutTray) return;
      tellAboutTray(() => openSettings());
      save({ toldAboutTray: true });
    },
    allClosed(last) {
      // Quitting already: Electron is closing every window.
      if (quitting) return;
      if (keepRunning() || closedFromTray.has(last)) {
        sessionWatch.start();
        return;
      }
      // The hidden capture window must not keep the app running on its own.
      capture.destroy();
      if (process.platform !== 'darwin') app.quit();
    },
    setQuitting(value) {
      quitting = value;
      // A window of its own would keep the window list from emptying.
      if (value) sessionWatch.stop();
    },
    quit,
    start() {
      startUp.start();
      if (!supported) return;
      tray = startTray(options, {
        open,
        openSettings,
        quit,
        openRun: (id) =>
          bringForward(windows, { channel: OPEN_RUN_CHANNEL, id }),
      });
    },
    refresh: () => tray?.refresh(),
    openFirstWindow() {
      if (first === 'shown') windows.create();
      else if (first === 'hidden')
        hidden.hidden(windows.create(undefined, { hidden: true }));
      // No window to hear Windows' sign-out.
      else sessionWatch.start();
    },
    inTray: () => supported && windows.visible().length === 0,
  };
}

/**
 * Closes a window hidden in the tray for ten minutes, to free its memory.
 * `closedFromTray` holds the windows it closed: their close never quits.
 */
function freeHiddenWindows(windows: AppWindows): {
  hidden: HiddenWindows<BrowserWindow>;
  closedFromTray: WeakSet<BrowserWindow>;
} {
  const closedFromTray = new WeakSet<BrowserWindow>();
  const hidden = new HiddenWindows<BrowserWindow>({
    isAudible: (window) => playsSound(window),
    close: async (window) => {
      closedFromTray.add(window);
      // Shown again while it saved: it stays open.
      const closed = await windows.closeSaved(window, { onlyHidden: true });
      if (!closed) closedFromTray.delete(window);
      return closed;
    },
  });
  return { hidden, closedFromTray };
}

/**
 * The settings as last read or changed. A change is in force at once, and
 * from the next start once saved.
 */
function keptSettings(store: BackgroundStore): {
  get: () => BackgroundSettings;
  save: (change: Partial<BackgroundSettings>) => void;
} {
  let settings = store.get();
  return {
    get: () => settings,
    save: (change) => {
      settings = { ...settings, ...change };
      try {
        settings = store.set(change);
      } catch (error) {
        console.warn('[background] could not save the setting', error);
      }
    },
  };
}

/**
 * Shows the tray icon and keeps its status (#1043) following the host, the
 * runs, the next reminder, the update flow and the pause.
 */
function startTray(
  options: BackgroundOptions,
  actions: {
    open: () => void;
    openSettings: (section?: string) => void;
    quit: () => void;
    openRun: (id: string) => void;
  },
): ReturnType<typeof createTray> {
  const { openSettings } = actions;
  const tray = createTray({
    ...actions,
    quickCapture: options.quickCapture,
    update: () => void startUpdate(options.updates, openSettings),
    pause: (choice) => options.pause.pause(choice),
    resume: () => options.pause.resume(),
    settings: () => openSettings(),
    captureKey: options.captureKey,
  });
  const feed = trayFeed({
    client: options.client,
    updates: options.updates,
    pause: options.pause,
    onChange: (inputs) => tray.show(trayStatus(inputs)),
  });
  tray.show(trayStatus(feed.inputs()));
  app.on('will-quit', () => {
    feed.close();
    tray.destroy();
  });
  return tray;
}

/**
 * The tray's Restart to update. An update refused before it starts (too
 * little room, nothing to install) is still offered: Settings › Updates
 * says why.
 */
async function startUpdate(
  updates: BackgroundOptions['updates'],
  openSettings: (section: string) => void,
): Promise<void> {
  try {
    await updates.update();
  } catch (error) {
    console.warn('[tray] the update did not start', error);
  }
  const status = updates.state()?.status;
  if (status === 'available' || status === 'ready' || status === 'error')
    openSettings('about');
}

/** The update trial record as this start finds it, if there is one. */
function startTrial(file: string): StartTrial | undefined {
  const trial = readTrial(file);
  return (
    trial && {
      kind: trialKind(trial, app.getVersion(), Date.now()),
      inTray: trial.inTray === true,
    }
  );
}

/** The first-close notification, held so its click still works. */
const kept = new Set<Notification>();

/** The one notification on the first close to the tray; a click opens the setting. */
function tellAboutTray(openSettings: () => void): void {
  if (!Notification.isSupported()) return;
  const notice = new Notification({
    title: 'Ariadne is still running',
    body: 'Reminders, scheduled runs and mail keep going while the window is closed. Find Ariadne in the notification area, or click here to change this in Settings.',
  });
  // Kept until clicked: Windows drops the click of one that was collected,
  // and it stays clickable in the Action Center after it closes.
  kept.add(notice);
  notice.on('click', () => {
    kept.delete(notice);
    openSettings();
  });
  notice.show();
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
      withTimeout(client.call('runs.list', {}), HOST_WAIT_MS),
      withTimeout(client.call('health'), HOST_WAIT_MS),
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

/** The titles of the runs at work; none when the host can't say in time. */
async function workingRuns(client: HostClient): Promise<string[]> {
  if (client.state.status !== 'connected') return [];
  try {
    const runs = await withTimeout(client.call('runs.list', {}), HOST_WAIT_MS);
    return (runs ?? [])
      .filter((run) => isRunLive(run.status))
      .map((run) => run.title);
  } catch (error) {
    // Quitting must work with a host that is gone or stuck.
    console.warn('[background] could not list the runs before quitting', error);
    return [];
  }
}

/** Asks the quit question; true for Quit anyway. */
async function askFirst(
  windows: AppWindows,
  question: QuitQuestion,
): Promise<boolean> {
  const options = {
    type: 'question' as const,
    ...question,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const parent = windows.focused();
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  return response === 1;
}

/** The windows' side: the setting, Right now, Quit and Close to the tray. */
function handleBackgroundIpc(options: {
  windows: AppWindows;
  client: HostClient;
  state: () => BackgroundState;
  startedAt: string;
  quit: () => void;
  supported: boolean;
  setCloseToTray: (keepRunning: boolean) => void;
}): void {
  const { windows, state } = options;
  windows.handle(GET_BACKGROUND_CHANNEL, () => state());
  windows.handle(SET_CLOSE_TO_TRAY_CHANNEL, (_event, value) => {
    if (typeof value !== 'boolean') throw new Error('Not a setting');
    options.setCloseToTray(value);
    windows.send(BACKGROUND_CHANNEL, state());
  });
  windows.handle(BACKGROUND_NOW_CHANNEL, () =>
    now(options.client, options.startedAt),
  );
  ipcMain.on(QUIT_APP_CHANNEL, (event) => {
    if (windows.isOwnFrame(event.senderFrame)) options.quit();
  });
  ipcMain.on(CLOSE_TO_TRAY_CHANNEL, (event) => {
    if (!windows.isOwnFrame(event.senderFrame) || !options.supported) return;
    for (const window of windows.visible()) void windows.hide(window);
  });
}
