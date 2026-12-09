import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  nativeTheme,
  protocol,
  session,
  shell,
  type IpcMainEvent,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import {
  FILE_URL_SCHEME,
  fileIdFromUrl,
  PageId,
  RunId,
  RpcMethods,
  type HostEvent,
} from '@ariadne/contracts';
import { createRequire } from 'node:module';
import { realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HostClient, type HostConnectionState } from './host-client.ts';
import { HostLauncher, type HostRuntime } from './host-launcher.ts';
import {
  pruneHostRuntimes,
  stageHostRuntime,
  windowsRuntimeRoot,
  type StagedRuntime,
} from './host-runtime.ts';
import { CaptureWindow } from './capture-window.ts';
import {
  CaptureShortcut,
  type CaptureShortcutState,
} from './capture-shortcut.ts';
import { CaptureShortcutStore } from './capture-shortcut-store.ts';
import { isThemeSource, windowBackground, type ThemeSource } from './theme.ts';
import { ThemeStore } from './theme-store.ts';
import {
  CAPTURE_SHORTCUT_CHANNEL,
  GET_CAPTURE_SHORTCUT_CHANNEL,
  OPEN_CAPTURE_CHANNEL,
  SET_CAPTURE_SHORTCUT_CHANNEL,
  CLOSE_CAPTURE_CHANNEL,
  FLUSH_CHANNEL,
  FLUSHED_CHANNEL,
  GET_HOST_STATE_CHANNEL,
  HOST_EVENT_CHANNEL,
  HOST_STATE_CHANNEL,
  mayCall,
  OPEN_EXTERNAL_CHANNEL,
  PICK_FOLDERS_CHANNEL,
  OPEN_FOLDER_CHANNEL,
  RPC_CHANNEL,
  GET_UPDATE_STATE_CHANNEL,
  UPDATE_ACTION_CHANNEL,
  UPDATE_STATE_CHANNEL,
  UPDATE_TOKEN_CHANNEL,
  WATCH_PAGES_CHANNEL,
  WATCH_RUNS_CHANNEL,
  GET_THEME_CHANNEL,
  SET_THEME_CHANNEL,
  THEME_CHANNEL,
} from './ipc.ts';
import { ChatRoutes } from './chat-routes.ts';
import { PageWatch } from './page-watch.ts';
import { RunWatch } from './run-watch.ts';
import { openLinkedFolder } from './open-folder.ts';
import { isGitHubToken } from './update-token.ts';
import { startUpdates, type Updates, type WatchdogRuntime } from './updates.ts';
import { isOlderVersion } from './update-state.ts';

/**
 * Electron main process. Finds or starts the host, keeps one connection to it,
 * and forwards the connection state to every window. Windows never talk to
 * the host directly.
 */
const requireFromHere = createRequire(import.meta.url);

// Pages show stored images from ariadne-file:// URLs, served from the host.
protocol.registerSchemesAsPrivileged([
  { scheme: FILE_URL_SCHEME, privileges: { standard: true, secure: true } },
]);

/** The app's id, sent as the Referer that video players require of apps. */
const APP_REFERER = 'https://dev.ariadne.desktop/';
const PLAYER_URLS = [
  'https://www.youtube-nocookie.com/*',
  'https://player.vimeo.com/*',
];

const PLAYER_ORIGINS = new Set([
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
]);
const VIDEO_SITES = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'vimeo.com',
  'www.vimeo.com',
]);

/** An http(s) link. */
function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** A page on a video site, as players link to. */
function isVideoSiteUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && VIDEO_SITES.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isPlayerUrl(url: string): boolean {
  try {
    return PLAYER_ORIGINS.has(new URL(url).origin);
  } catch {
    return false;
  }
}

/** Windows this process created; only their main frames may use IPC. */
const ownWindows = new Set<BrowserWindow>();
const watchedContents = new WeakSet<WebContents>();
/** Quick capture: a small window the global hotkey opens over any app. */
const capture = new CaptureWindow();
/**
 * The global hotkey for quick capture. When another app holds it, the
 * sidebar says so and offers another; a dialog at every start helped nobody,
 * since Windows cannot say which app holds a hotkey.
 */
const captureShortcut = new CaptureShortcut({
  store: new CaptureShortcutStore(
    join(app.getPath('userData'), 'quick-capture.json'),
  ),
  registry: {
    register: (accelerator, run) => globalShortcut.register(accelerator, run),
    unregister: (accelerator) => globalShortcut.unregister(accelerator),
  },
  platform: process.platform,
  run: () => capture.toggle(),
});

function sendCaptureShortcut(state: CaptureShortcutState): void {
  for (const window of ownWindows) {
    if (!window.isDestroyed()) {
      window.webContents.send(CAPTURE_SHORTCUT_CHANNEL, state);
    }
  }
}

/**
 * Light, Dark or Follow system. `nativeTheme.themeSource` switches every
 * window's `prefers-color-scheme`, which theme.css follows, so windows need
 * no code to repaint; only their native background is set here.
 */
const themeStore = new ThemeStore(join(app.getPath('userData'), 'theme.json'));

function applyTheme(theme: ThemeSource): void {
  nativeTheme.themeSource = theme;
}

/** Keeps native backgrounds in step when the theme or the OS mode changes. */
function syncWindowBackgrounds(): void {
  const color = windowBackground('main', nativeTheme.shouldUseDarkColors);
  for (const window of ownWindows) {
    if (!window.isDestroyed()) window.setBackgroundColor(color);
  }
  capture.syncTheme();
}

function sendTheme(theme: ThemeSource): void {
  for (const window of ownWindows) {
    if (!window.isDestroyed()) window.webContents.send(THEME_CHANNEL, theme);
  }
}

const WatchedIds = PageId.array().max(1000);
const WatchedRuns = RunId.array().max(1000);

/** How the first window's start went; an update's trial waits on it. */
const firstWindow = {
  created: false,
  loaded: false,
  failed: undefined as string | undefined,
  onChange: () => undefined as void,
};

function watchFirstWindow(contents: WebContents): void {
  const changed = () => firstWindow.onChange();
  contents.once('did-finish-load', () => {
    firstWindow.loaded = true;
    changed();
  });
  contents.on(
    'did-fail-load',
    (_event, _code, description, _url, mainFrame) => {
      if (!mainFrame || firstWindow.loaded) return;
      firstWindow.failed ??= `its window did not load (${description})`;
      changed();
    },
  );
  contents.on('render-process-gone', (_event, details) => {
    firstWindow.failed ??= `its window stopped (${details.reason})`;
    changed();
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'Ariadne',
    // Painted before the stylesheet loads: no white flash in the dark theme.
    backgroundColor: windowBackground('main', nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  ownWindows.add(window);
  if (!firstWindow.created) {
    firstWindow.created = true;
    watchFirstWindow(window.webContents);
  }
  window.on('closed', () => {
    ownWindows.delete(window);
    // The hidden capture window must not keep the app running on its own.
    if (ownWindows.size === 0) capture.destroy();
  });
  // New windows never open inside the app shell. "Watch on YouTube" and
  // similar links from a player open in the default browser; nothing else
  // may open there, since a player could call window.open without a click.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isVideoSiteUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  // Give the page a moment to save pending edits before it closes.
  window.on('close', (event) => {
    if (closableWindows.has(window) || window.webContents.isCrashed()) return;
    event.preventDefault();
    void flushWindow(window).then(async (saved) => {
      if (saved || (await confirmDiscard(window))) {
        closableWindows.add(window);
        window.close();
      }
    });
  });
  void window.loadFile(join(import.meta.dirname, 'index.html'));
}

/** Windows that have saved their pending edits, or whose user chose to discard them. */
const closableWindows = new WeakSet<BrowserWindow>();

/**
 * Asks a window to save pending edits. Resolves to true once it has, and to
 * false when it reports a failure or does not answer within 3 s.
 */
function flushWindow(window: BrowserWindow): Promise<boolean> {
  if (closableWindows.has(window) || window.isDestroyed()) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const done = (saved: boolean) => {
      clearTimeout(timer);
      ipcMain.off(FLUSHED_CHANNEL, onFlushed);
      resolve(saved);
    };
    const onFlushed = (event: IpcMainEvent, saved: unknown) => {
      if (!window.isDestroyed() && event.sender === window.webContents) {
        done(saved === true);
      }
    };
    const timer = setTimeout(() => done(false), 3000);
    ipcMain.on(FLUSHED_CHANNEL, onFlushed);
    window.webContents.send(FLUSH_CHANNEL);
  });
}

/** Asks whether to close anyway when some edits could not be saved. */
async function confirmDiscard(window?: BrowserWindow): Promise<boolean> {
  const options = {
    type: 'warning' as const,
    buttons: ['Keep open', window ? 'Close anyway' : 'Quit anyway'],
    defaultId: 0,
    cancelId: 0,
    message: 'Some changes could not be saved',
    detail:
      "Recent edits have not reached Ariadne's background service yet. If you close now, they will be lost.",
  };
  const { response } =
    window && !window.isDestroyed()
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
  return response === 1;
}

function isOwnFrame(frame: WebFrameMain | null): boolean {
  if (!frame) return false;
  for (const window of ownWindows) {
    if (!window.isDestroyed() && window.webContents.mainFrame === frame) {
      return true;
    }
  }
  return false;
}

/**
 * How to run the host. It always runs as its own process, on the Node 24 that
 * ships inside Electron (`ELECTRON_RUN_AS_NODE`), unless `ARIADNE_NODE` names
 * another Node. Packaged builds use the bundled host next to the app.
 */
function hostRuntime(): {
  hostEntry: string;
  nodePath: string;
  env: Record<string, string>;
} {
  const packagedHost = join(import.meta.dirname, 'host');
  const hostEntry = app.isPackaged
    ? join(packagedHost, 'main.mjs')
    : requireFromHere.resolve('@ariadne/host/main');
  const env: Record<string, string> = app.isPackaged
    ? {
        ARIADNE_MIGRATIONS_DIR: join(packagedHost, 'drizzle'),
        ARIADNE_HOST_VERSION: app.getVersion(),
      }
    : {};
  const node = process.env.ARIADNE_NODE;
  if (node) return { hostEntry, nodePath: node, env };
  return {
    hostEntry,
    nodePath: process.execPath,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

/**
 * Installed Windows builds run the host from a copy outside the install
 * folder (see host-runtime.ts), so an update can replace the app while the
 * host finishes agent runs. Other builds, and a copy that fails, run it in
 * place.
 */
function stagedRuntime(): (() => Promise<HostRuntime>) | undefined {
  if (!app.isPackaged || process.platform !== 'win32') return undefined;
  if (process.env.ARIADNE_NODE) return undefined;
  const root = runtimeRoot();
  return async () => {
    const inPlace = hostRuntime();
    try {
      const staged = await stageRuntime(inPlace.hostEntry);
      // We only start a host when none answers, so the others are unused;
      // one still in use is left whole.
      await pruneHostRuntimes(root, staged.name);
      const env = { ...inPlace.env };
      if (env.ARIADNE_MIGRATIONS_DIR) {
        env.ARIADNE_MIGRATIONS_DIR = staged.relocate(
          env.ARIADNE_MIGRATIONS_DIR,
        );
      }
      return {
        hostEntry: staged.relocate(inPlace.hostEntry),
        nodePath: staged.nodePath,
        env,
        canOutliveApp: true,
      };
    } catch (error) {
      console.warn('[main] running the host from the install folder', error);
      return inPlace;
    }
  };
}

function runtimeRoot(): string {
  return windowsRuntimeRoot(process.env, app.getPath('home'), 'ariadne');
}

/** This build's copy outside the install folder (made at its first use). */
function stageRuntime(hostEntry: string): Promise<StagedRuntime> {
  return stageHostRuntime({
    installDir: dirname(process.execPath),
    exePath: process.execPath,
    marker: hostEntry,
    root: runtimeRoot(),
    version: app.getVersion(),
  });
}

/**
 * The rollback watchdog runs from the same copy as the host: the installer
 * neither stops it nor replaces its files.
 */
async function watchdogRuntime(): Promise<WatchdogRuntime | undefined> {
  const staged = await stageRuntime(hostRuntime().hostEntry);
  return {
    nodePath: staged.nodePath,
    script: staged.relocate(join(import.meta.dirname, 'rollback-watchdog.mjs')),
  };
}

function run(): void {
  const runtime = stagedRuntime();
  const launcher = new HostLauncher({
    dataDir:
      process.env.ARIADNE_DATA_DIR ?? join(app.getPath('home'), '.ariadne'),
    ...hostRuntime(),
    ...(runtime ? { runtime } : {}),
  });
  const client = new HostClient({
    endpoint: launcher.endpoint,
    // Replaces a host this app started once it hangs.
    onUnresponsive: (endpoint) => launcher.reportUnresponsive(endpoint),
  });

  ipcMain.handle(GET_HOST_STATE_CHANNEL, (event) => {
    if (!isOwnFrame(event.senderFrame) && !capture.isFrame(event.senderFrame))
      throw new Error('Not allowed');
    return client.state;
  });
  ipcMain.handle(OPEN_EXTERNAL_CHANNEL, async (event, url: unknown) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    if (typeof url !== 'string' || !isWebUrl(url)) {
      throw new Error('Only web links can be opened');
    }
    await shell.openExternal(url);
  });
  ipcMain.handle(PICK_FOLDERS_CHANNEL, async (event) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Link folders to the project',
      buttonLabel: 'Link',
      properties: ['openDirectory', 'multiSelections', 'createDirectory'],
    };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    return canceled ? [] : filePaths;
  });
  ipcMain.handle(OPEN_FOLDER_CHANNEL, async (event, path: unknown) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    await openLinkedFolder(path, {
      listProjects: () => client.call('projects.list', undefined),
      isDirectory: async (folder) => (await stat(folder)).isDirectory(),
      realpath: (folder) => realpath(folder),
      openPath: (folder) => shell.openPath(folder),
      showItemInFolder: (folder) => shell.showItemInFolder(folder),
    });
  });
  // Pages each window has open, so changes reach the windows showing them.
  const watch = new PageWatch<WebContents>();
  const sendWatch = () => {
    if (client.state.status !== 'connected') return;
    client
      .call('pages.watch', { ids: watch.ids() })
      .catch((error: unknown) =>
        console.warn('[main] pages.watch failed', error),
      );
  };
  // Runs each window shows, so their events reach those windows only.
  const runWatch = new RunWatch<WebContents>();
  const runWatchedContents = new WeakSet<WebContents>();
  const sendRunWatch = () => {
    if (client.state.status !== 'connected') return;
    client
      .call('runs.watch', { ids: runWatch.ids() })
      .catch((error: unknown) =>
        console.warn('[main] runs.watch failed', error),
      );
  };
  ipcMain.on(WATCH_RUNS_CHANNEL, (event, ids: unknown) => {
    if (!isOwnFrame(event.senderFrame)) return;
    const parsed = WatchedRuns.safeParse(ids);
    if (!parsed.success) return;
    const contents = event.sender;
    if (!runWatchedContents.has(contents)) {
      runWatchedContents.add(contents);
      contents.once('destroyed', () => {
        if (runWatch.remove(contents)) sendRunWatch();
      });
    }
    if (runWatch.set(contents, parsed.data)) sendRunWatch();
  });
  const notify = (event: HostEvent, except?: WebContents) => {
    // Every window shows the tree and the tasks; page content goes only to
    // the windows that have that page open.
    const targets =
      event.event !== 'page.updated'
        ? [...ownWindows]
            .filter((window) => !window.isDestroyed())
            .map((window) => window.webContents)
            .filter((contents) => contents !== except)
        : watch.targets(event, except);
    for (const contents of targets) {
      if (!contents.isDestroyed()) contents.send(HOST_EVENT_CHANNEL, event);
    }
  };
  ipcMain.on(WATCH_PAGES_CHANNEL, (event, ids: unknown) => {
    if (!isOwnFrame(event.senderFrame)) return;
    const parsed = WatchedIds.safeParse(ids);
    if (!parsed.success) return;
    const contents = event.sender;
    if (!watchedContents.has(contents)) {
      watchedContents.add(contents);
      contents.once('destroyed', () => {
        if (watch.remove(contents)) sendWatch();
      });
    }
    if (watch.set(contents, parsed.data)) sendWatch();
  });
  // Chat replies go only to the window that asked.
  const chats = new ChatRoutes<WebContents>();
  const chatContents = new WeakSet<WebContents>();
  const sendTo = (contents: WebContents | undefined, event: HostEvent) => {
    if (contents && !contents.isDestroyed())
      contents.send(HOST_EVENT_CHANNEL, event);
  };
  client.onEvent((event) => {
    if (event.event === 'run.events') {
      for (const contents of runWatch.targets(event.data.runId))
        sendTo(contents, event);
    } else if (event.event === 'ai.delta' || event.event === 'ai.note') {
      sendTo(chats.owner(event.data.chatId), event);
    } else if (event.event === 'ai.finished') {
      sendTo(chats.owner(event.data.chatId), event);
      chats.finish(event.data.chatId);
    } else {
      notify(event);
    }
  });
  const startChat = (contents: WebContents, params: unknown) => {
    const parsed = RpcMethods['ai.chat'].params.safeParse(params);
    // The host answers bad params with a clear error.
    if (!parsed.success) return undefined;
    const { chatId } = parsed.data;
    if (!chats.start(chatId, contents)) throw new Error('Chat already running');
    if (!chatContents.has(contents)) {
      chatContents.add(contents);
      // A closed or reloaded window stops paying for its replies.
      const stop = () => {
        for (const id of chats.release(contents)) {
          client.call('ai.cancel', { chatId: id }).catch(() => undefined);
        }
      };
      // did-navigate, not did-start-navigation: that one also fires for
      // navigations will-navigate blocks, which would strand the reply.
      contents.on('did-navigate', stop);
      contents.once('destroyed', stop);
    }
    return chatId;
  };
  ipcMain.handle(
    RPC_CHANNEL,
    async (event, method: unknown, params: unknown) => {
      // The capture window may only add notes and tasks.
      const frame = isOwnFrame(event.senderFrame)
        ? 'app'
        : capture.isFrame(event.senderFrame)
          ? 'capture'
          : 'other';
      if (!mayCall(frame, method)) throw new Error('Not allowed');
      if (method === 'ai.cancel') {
        const parsed = RpcMethods['ai.cancel'].params.safeParse(params);
        if (parsed.success && chats.owner(parsed.data.chatId) !== event.sender)
          return { cancelled: false };
      }
      const chatId =
        method === 'ai.chat' ? startChat(event.sender, params) : undefined;
      let result;
      try {
        // The host validates params against the contracts.
        result = await client.call(method, params as never);
      } catch (error) {
        if (chatId) {
          chats.finish(chatId);
          // A timed-out call may still have started the reply.
          client.call('ai.cancel', { chatId }).catch(() => undefined);
        }
        throw error;
      }
      // Windows share one connection, so the host does not tell the others.
      for (const change of PageWatch.eventsFromWindow(method, params, result))
        notify(change, event.sender);
      return result;
    },
  );
  client.onState((state) => {
    // A new connection starts watching nothing.
    if (state.status === 'connected') {
      sendWatch();
      sendRunWatch();
    }
    // Replies stop with the connection that carried them.
    if (state.status !== 'connected') {
      for (const [chatId, contents] of chats.drain()) {
        sendTo(contents, {
          type: 'event',
          event: 'ai.finished',
          data: { chatId, error: 'Lost the connection to the host.' },
        });
      }
    }
    for (const window of ownWindows) {
      if (!window.isDestroyed()) {
        window.webContents.send(HOST_STATE_CHANNEL, state);
      }
    }
  });

  // Updates: found and offered here, installed on the user's click.
  let updates: Updates | undefined;
  const updatesReady = app.whenReady().then(async () => {
    try {
      updates = await startUpdates({
        prepareInstall,
        watchdog: watchdogRuntime,
        onBadStart,
        hostProblem: () =>
          client.state.status === 'reconnecting'
            ? client.state.reason
            : undefined,
      });
    } catch (error) {
      console.warn('[main] updates are not available', error);
    }
    if (!updates) return;
    const { trial } = updates;
    if (trial) {
      // This build was just installed by an update: it is good once its
      // window loads and a host answers.
      const apply = () => {
        if (firstWindow.failed) trial.fail(firstWindow.failed);
        else if (firstWindow.loaded) trial.windowReady();
      };
      firstWindow.onChange = apply;
      apply();
      // A host still on the build before is finishing agent work; the trial
      // waits for this build's own host.
      const host = (state: HostConnectionState) =>
        state.status !== 'connected'
          ? 'none'
          : isOlderVersion(state.health.hostVersion, app.getVersion())
            ? 'older'
            : 'own';
      trial.host(host(client.state));
      client.onState((state) => trial.host(host(state)));
    }
    finishingOn = hostBehind(client.state);
    updates.controller.onState(sendUpdateState);
    client.onState((state) => {
      const behind = hostBehind(state);
      if (behind === finishingOn) return;
      finishingOn = behind;
      sendUpdateState();
    });
  });
  /** The host's build while it is older than the app's: it is finishing agent work. */
  let finishingOn: string | undefined;
  const hostBehind = (state: HostConnectionState): string | undefined =>
    state.status === 'connected' &&
    isOlderVersion(state.health.hostVersion, app.getVersion())
      ? state.health.hostVersion
      : undefined;
  const updateState = () =>
    updates && {
      ...updates.controller.state,
      ...(finishingOn ? { finishingOn } : {}),
      ...(updates.rolledBack ? { rolledBack: updates.rolledBack } : {}),
    };
  /**
   * This build failed to start after an update, and the watchdog is putting
   * the last good one back. Stop our host, so the build that comes back
   * starts its own, and quit before the installer has to stop us.
   */
  function onBadStart(reason: string): void {
    console.error(`[main] this build failed to start: ${reason}`);
    for (const window of ownWindows) closableWindows.add(window);
    client.stop();
    void launcher
      .stop()
      .catch(() => undefined)
      .finally(() => app.exit(1));
  }
  const sendUpdateState = () => {
    const state = updateState();
    if (!state) return;
    for (const window of ownWindows) {
      if (!window.isDestroyed()) {
        window.webContents.send(UPDATE_STATE_CHANNEL, state);
      }
    }
  };
  /**
   * Saves every window, then hands the host over so it finishes agent runs
   * and stops on its own. A host that runs from the install folder is stopped
   * instead, so the installer replaces nothing in use.
   */
  async function prepareInstall(): Promise<boolean> {
    const saved = await Promise.all([...ownWindows].map(flushWindow));
    if (!saved.every(Boolean) && !(await confirmDiscard())) return false;
    for (const window of ownWindows) closableWindows.add(window);
    client.stop();
    const handedOver = await launcher.handOver().catch(() => false);
    if (!handedOver) await launcher.stop().catch(() => undefined);
    return true;
  }
  ipcMain.handle(GET_UPDATE_STATE_CHANNEL, async (event) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    await updatesReady;
    return updateState();
  });
  ipcMain.handle(UPDATE_ACTION_CHANNEL, async (event, action: unknown) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    await updatesReady;
    if (!updates) return;
    if (action === 'check') await updates.controller.check();
    else if (action === 'update') await updates.controller.update();
  });
  ipcMain.handle(UPDATE_TOKEN_CHANNEL, async (event, token: unknown) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    if (!isGitHubToken(token)) {
      throw new Error('That does not look like a GitHub token.');
    }
    await updatesReady;
    updates?.setToken(token);
  });

  ipcMain.on(CLOSE_CAPTURE_CHANNEL, (event) => {
    if (capture.isFrame(event.senderFrame)) capture.hide();
  });
  ipcMain.on(OPEN_CAPTURE_CHANNEL, (event) => {
    if (isOwnFrame(event.senderFrame) && app.isReady()) capture.show();
  });
  ipcMain.handle(GET_CAPTURE_SHORTCUT_CHANNEL, (event) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    return captureShortcut.state();
  });
  ipcMain.handle(
    SET_CAPTURE_SHORTCUT_CHANNEL,
    (event, accelerator: unknown) => {
      if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
      if (accelerator !== null && typeof accelerator !== 'string') {
        throw new Error('Not a shortcut');
      }
      const result = captureShortcut.set(accelerator);
      // Other windows show the hotkey too.
      if (result.ok) sendCaptureShortcut(result.state);
      return result;
    },
  );

  ipcMain.handle(GET_THEME_CHANNEL, (event) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    return nativeTheme.themeSource;
  });
  ipcMain.handle(SET_THEME_CHANNEL, (event, theme: unknown) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    applyTheme(theme);
    // The window keeps the theme even if saving fails; it is only lost at restart.
    try {
      themeStore.set(theme);
    } catch (error) {
      console.warn('[theme] could not save the theme', error);
    }
    // Other windows show the choice too.
    sendTheme(theme);
  });

  // A second launch focuses this instance instead.
  app.on('second-instance', () => {
    const [window] = ownWindows;
    if (!window) {
      if (app.isReady()) createWindow();
      return;
    }
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  // Before the first window, so it opens in the chosen theme.
  applyTheme(themeStore.get());
  nativeTheme.on('updated', syncWindowBackgrounds);

  void app.whenReady().then(() => {
    // The only permission granted: video players may go fullscreen.
    session.defaultSession.setPermissionRequestHandler(
      (_contents, permission, callback, details) =>
        callback(
          permission === 'fullscreen' && isPlayerUrl(details.requestingUrl),
        ),
    );
    // Pages load from disk, so players get no Referer. YouTube refuses to play
    // without one (error 153) and asks apps to send their app id instead.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: PLAYER_URLS },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        if (!headers.Referer) headers.Referer = APP_REFERER;
        callback({ requestHeaders: headers });
      },
    );
    protocol.handle(FILE_URL_SCHEME, async (request) => {
      const id = fileIdFromUrl(request.url);
      if (!id || request.method !== 'GET') {
        return new Response(null, { status: 404 });
      }
      try {
        const file = await client.call('files.get', { id });
        return new Response(Buffer.from(file.data, 'base64'), {
          headers: {
            'content-type': file.type,
            // Stored files never change: the same id is always the same bytes.
            'cache-control': 'private, max-age=31536000, immutable',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    });
    client.start();
    // Before the first window asks for it. A taken hotkey is shown in the
    // sidebar, never in a dialog.
    if (captureShortcut.start().status === 'taken') {
      console.warn(
        '[capture] the quick capture hotkey is taken by another app',
      );
    }
    createWindow();
    app.on('activate', () => {
      if (ownWindows.size === 0) createWindow();
    });
  });

  app.on('will-quit', () => captureShortcut.stop());

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    // Save every window's edits while the host connection is still open.
    void Promise.all([...ownWindows].map(flushWindow))
      .then(async (results) => {
        if (results.every(Boolean) || (await confirmDiscard())) {
          for (const window of ownWindows) closableWindows.add(window);
          return true;
        }
        quitting = false;
        return false;
      })
      .then(async (quit) => {
        if (!quit) return;
        // Quitting is not failing: an update's trial goes on at the next start.
        updates?.trial?.pause();
        client.stop();
        await launcher.stop().catch(() => undefined);
        app.quit();
      });
  });
}

// One app instance per user, so two instances never race to start a host.
if (app.requestSingleInstanceLock()) {
  run();
} else {
  app.quit();
}
