import { app, BrowserWindow, ipcMain, session } from 'electron';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HostClient } from './host-client.ts';
import { HostLauncher } from './host-launcher.ts';
import { GET_HOST_STATE_CHANNEL, HOST_STATE_CHANNEL } from './ipc.ts';

/**
 * Electron main process. Finds or starts the host, keeps one connection to it,
 * and forwards the connection state to every window. Windows never talk to
 * the host directly.
 */
const requireFromHere = createRequire(import.meta.url);

const launcher = new HostLauncher({
  dataDir:
    process.env.ARIADNE_DATA_DIR ?? join(app.getPath('home'), '.ariadne'),
  hostEntry: requireFromHere.resolve('@ariadne/host/main'),
  // Dev runs the host on the system Node 24; packaged builds will ship one (#299).
  nodePath: process.env.ARIADNE_NODE ?? 'node',
});
const client = new HostClient({ endpoint: launcher.endpoint });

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
  // Links and new windows never open inside the app shell.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  void window.loadFile(join(import.meta.dirname, 'index.html'));
}

/** Only our own bundled page may ask the main process for anything. */
function isOwnPage(frameUrl: string | undefined): boolean {
  return (
    frameUrl !== undefined &&
    frameUrl === pathToFileURL(join(import.meta.dirname, 'index.html')).href
  );
}

ipcMain.handle(GET_HOST_STATE_CHANNEL, (event) => {
  if (!isOwnPage(event.senderFrame?.url)) throw new Error('Not allowed');
  return client.state;
});
client.onState((state) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(HOST_STATE_CHANNEL, state);
  }
});

// One app instance per user: a second launch focuses the first window.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}
app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows();
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

void app.whenReady().then(() => {
  // The shell needs no device permissions yet.
  session.defaultSession.setPermissionRequestHandler((_c, _p, callback) =>
    callback(false),
  );
  client.start();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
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
