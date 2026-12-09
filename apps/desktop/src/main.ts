import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  type WebFrameMain,
} from 'electron';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { HostClient } from './host-client.ts';
import { HostLauncher } from './host-launcher.ts';
import { GET_HOST_STATE_CHANNEL, HOST_STATE_CHANNEL } from './ipc.ts';

/**
 * Electron main process. Finds or starts the host, keeps one connection to it,
 * and forwards the connection state to every window. Windows never talk to
 * the host directly.
 */
const requireFromHere = createRequire(import.meta.url);

/** Windows this process created; only their main frames may use IPC. */
const ownWindows = new Set<BrowserWindow>();

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'Ariadne',
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  ownWindows.add(window);
  window.on('closed', () => ownWindows.delete(window));
  // Links and new windows never open inside the app shell.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  void window.loadFile(join(import.meta.dirname, 'index.html'));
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
    ? { ARIADNE_MIGRATIONS_DIR: join(packagedHost, 'drizzle') }
    : {};
  const node = process.env.ARIADNE_NODE;
  if (node) return { hostEntry, nodePath: node, env };
  return {
    hostEntry,
    nodePath: process.execPath,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

function run(): void {
  const launcher = new HostLauncher({
    dataDir:
      process.env.ARIADNE_DATA_DIR ?? join(app.getPath('home'), '.ariadne'),
    ...hostRuntime(),
  });
  const client = new HostClient({ endpoint: launcher.endpoint });

  ipcMain.handle(GET_HOST_STATE_CHANNEL, (event) => {
    if (!isOwnFrame(event.senderFrame)) throw new Error('Not allowed');
    return client.state;
  });
  client.onState((state) => {
    for (const window of ownWindows) {
      if (!window.isDestroyed()) {
        window.webContents.send(HOST_STATE_CHANNEL, state);
      }
    }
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

  void app.whenReady().then(() => {
    // The shell needs no device permissions yet.
    session.defaultSession.setPermissionRequestHandler((_c, _p, callback) =>
      callback(false),
    );
    client.start();
    createWindow();
    app.on('activate', () => {
      if (ownWindows.size === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    client.stop();
    void launcher.stop().finally(() => app.quit());
  });
}

// One app instance per user, so two instances never race to start a host.
if (app.requestSingleInstanceLock()) {
  run();
} else {
  app.quit();
}
