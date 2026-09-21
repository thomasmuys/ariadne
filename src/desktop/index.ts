import { AppearanceStore } from './appearance-store.ts';
import { createAppearanceOperations } from '../service/index.ts';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
} from 'electron';
import { join } from 'node:path';
import {
  shellInfoChannel,
  appearanceReadChannel,
  appearanceWriteChannel,
} from '../contracts/index.ts';
import type { ShellInfo } from '../contracts/index.ts';
import { readApplicationAssets, respondWithAsset } from './assets.ts';
import { assetKey, entryUrl, validateShellRequest } from './security.ts';

export function registerApplicationScheme(): void {
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'ariadne',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
      },
    },
  ]);
}

export async function createDesktopWindow(
  distribution: string,
): Promise<BrowserWindow> {
  const assets = await readApplicationAssets(join(distribution, 'renderer'));
  const isolatedSession = session.fromPartition('ariadne-shell', {
    cache: false,
  });
  isolatedSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => {
      callback(false);
    },
  );
  isolatedSession.setPermissionCheckHandler(() => false);
  isolatedSession.setDevicePermissionHandler(() => false);
  isolatedSession.on('will-download', (event) => {
    event.preventDefault();
  });
  isolatedSession.on(
    'file-system-access-restricted',
    (_event, _details, callback) => {
      callback('deny');
    },
  );
  isolatedSession.webRequest.onBeforeRequest((details, callback) => {
    const key = assetKey(details.url.split('#')[0] ?? '', details.method);
    callback({ cancel: key === null || !assets.has(key) });
  });
  isolatedSession.protocol.handle('ariadne', (request) =>
    respondWithAsset(assets, request.url, request.method),
  );

  const window = new BrowserWindow({
    title: 'Ariadne',
    width: 1120,
    height: 800,
    minWidth: 480,
    minHeight: 400,
    backgroundColor: '#F7F7F2',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      session: isolatedSession,
      preload: join(distribution, 'preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      devTools: false,
    },
  });
  window.removeMenu();
  const contents = window.webContents;
  contents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: 'Discard this session?',
      message: 'Unsaved work is still in this session.',
      detail:
        'Leaving will discard local edits and recoverable local copies. Keep editing to preserve them in this session.',
      buttons: ['Keep editing', 'Discard session'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    // Electron requires this explicit override to allow a blocked unload.
    // Escape, dialog dismissal and the default choice all retain the session.
    if (choice === 1) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  contents.on('will-frame-navigate', (event) => {
    event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.on('select-bluetooth-device', (event, _devices, callback) => {
    event.preventDefault();
    callback('');
  });
  ipcMain.handle(shellInfoChannel, (event, ...args: unknown[]): ShellInfo => {
    validateShellRequest(event, contents, args);
    return { apiVersion: 1, platform: 'desktop' };
  });
  const appearance = createAppearanceOperations(
    new AppearanceStore(app.getPath('userData')),
  );
  ipcMain.handle(appearanceReadChannel, (event, ...args: unknown[]) => {
    validateShellRequest(event, contents, args);
    return appearance.read();
  });
  ipcMain.handle(appearanceWriteChannel, (event, ...args: unknown[]) => {
    validateShellRequest(event, contents, []);
    if (args.length !== 1) throw new Error('Invalid appearance request');
    appearance.write(args[0]);
  });
  window.on('closed', () => {
    ipcMain.removeHandler(appearanceReadChannel);
    ipcMain.removeHandler(appearanceWriteChannel);
    ipcMain.removeHandler(shellInfoChannel);
    isolatedSession.protocol.unhandle('ariadne');
  });
  let recovering = false;
  const recover = async () => {
    if (recovering || window.isDestroyed()) return;
    recovering = true;
    const { response } = await dialog.showMessageBox(window, {
      type: 'error',
      title: 'Ariadne could not open',
      message: 'The workspace could not be displayed.',
      detail:
        'Retry opening the workspace, or close Ariadne. No content will be reset.',
      buttons: ['Retry', 'Close'],
      defaultId: 0,
      cancelId: 1,
    });
    recovering = false;
    if (window.isDestroyed()) return;
    if (response === 0) void contents.loadURL(entryUrl).catch(recover);
    else window.close();
  };
  contents.on('preload-error', () => {
    void recover();
  });
  contents.on('render-process-gone', () => {
    void recover();
  });
  window.once('ready-to-show', () => {
    window.show();
  });
  try {
    await contents.loadURL(entryUrl);
  } catch {
    void recover();
  }
  return window;
}

export async function startDesktop(
  distribution: string,
): Promise<BrowserWindow | null> {
  await app.whenReady();
  try {
    return await createDesktopWindow(distribution);
  } catch {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: 'Ariadne could not start',
      message: 'Application files could not be loaded.',
      detail:
        'Retry after restoring the application files, or close Ariadne. No content will be reset.',
      buttons: ['Retry', 'Close'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) return startDesktop(distribution);
    app.quit();
    return null;
  }
}
