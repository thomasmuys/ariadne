import { AppearanceStore } from './appearance-store.ts';
import { createLocalAppearanceService } from '../service/index.ts';
import type { BackgroundService } from '../service/index.ts';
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
  noteCommandChannel,
  groupedCommandChannel,
  groupedCommandSchema,
  groupedWriteSchema,
  noteReadChannel,
  noteListChannel,
  noteNotificationsChannel,
  noteChangedChannel,
  isNoteWrite,
  isNoteRead,
  isNoteChange,
  isNoteListEntry,
  noteCommandInputSchema,
  noteReadInputSchema,
  noteChangesInputSchema,
  containerCommandChannel,
  containerListChannel,
  containerReadChannel,
  membershipCommandChannel,
  membershipListChannel,
  membershipReadChannel,
  workspaceChangedChannel,
  containerCommandSchema,
  containerWriteSchema,
  containerReadSchema,
  containerListSchema,
  membershipCommandSchema,
  membershipWriteSchema,
  membershipReadSchema,
  membershipListSchema,
  uuidV4Schema,
  validationIssues,
  isAppearancePreferences,
  appearancePreferencesSchema,
  invalidAppearance,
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
  background?: BackgroundService,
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
  const application = createLocalAppearanceService(
    new AppearanceStore(app.getPath('userData')),
  );
  const appearance = application.appearance;
  if (!appearance) throw new Error('Appearance service is unavailable');
  ipcMain.handle(appearanceReadChannel, (event, ...args: unknown[]) => {
    validateShellRequest(event, contents, args);
    const value = appearance.read();
    if (!isAppearancePreferences(value))
      throw new Error('Invalid appearance response');
    return value;
  });
  ipcMain.handle(appearanceWriteChannel, (event, ...args: unknown[]) => {
    validateShellRequest(event, contents, []);
    const invalid = invalidAppearance(args.length === 1 ? args[0] : undefined);
    if (invalid) return invalid;
    const parsed = appearancePreferencesSchema.parse(args[0]);
    appearance.write(parsed);
  });
  if (background) {
    ipcMain.handle(groupedCommandChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted = args.length === 1 ? groupedCommandSchema.safeParse(args[0]) : null;
      if (!admitted?.success)
        return { status: 'rejected', stepId: null, reason: 'Invalid grouped change set' };
      const response = await background.submit({ kind: 'grouped-command', command: admitted.data }).result;
      if (!response.ok)
        return { status: 'rejected', stepId: null, reason: response.error.message };
      const result = groupedWriteSchema.parse(response.value);
      if (result.status === 'saved') {
        for (const step of result.steps) {
          if (step.kind === 'note')
            contents.send(noteChangedChannel, {
              sequence: step.result.sequence,
              itemId: step.result.note.itemId,
              revision: step.result.note.revision,
            });
          else
            contents.send(workspaceChangedChannel, {
              sequence: step.result.sequence,
              containerId: step.kind === 'container'
                ? step.result.container.itemId
                : step.result.membership.containerId,
            });
        }
      }
      return result;
    });
    ipcMain.handle(noteCommandChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted =
        args.length === 1 ? noteCommandInputSchema.safeParse(args[0]) : null;
      if (!admitted || !admitted.success)
        return {
          status: 'invalid',
          reason: 'Invalid note command',
          ...(admitted
            ? { fieldErrors: validationIssues(admitted.error) }
            : {}),
        };
      const response = await background.submit({
        kind: 'note-command',
        command: admitted.data,
      }).result;
      if (!response.ok && response.error.code === 'forbidden')
        return { status: 'invalid', reason: response.error.message };
      if (!response.ok)
        return { status: 'retryable', reason: response.error.message };
      if (!isNoteWrite(response.value))
        throw new Error('Invalid note response');
      if (response.value.status === 'saved')
        contents.send(noteChangedChannel, {
          sequence: response.value.sequence,
          itemId: response.value.note.itemId,
          revision: response.value.note.revision,
        });
      return response.value;
    });
    ipcMain.handle(noteReadChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted =
        args.length === 1 ? noteReadInputSchema.safeParse(args[0]) : null;
      if (!admitted || !admitted.success)
        return {
          status: 'invalid',
          reason: 'Invalid note ID',
          ...(admitted
            ? {
                fieldErrors: validationIssues(admitted.error).map((issue) => ({
                  ...issue,
                  path: 'itemId',
                })),
              }
            : {}),
        };
      const response = await background.submit({
        kind: 'note-read',
        itemId: admitted.data,
      }).result;
      if (!response.ok || !isNoteRead(response.value))
        throw new Error('Note read failed');
      return response.value;
    });
    ipcMain.handle(noteListChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, args);
      const response = await background.submit({ kind: 'note-list' }).result;
      if (
        !response.ok ||
        !Array.isArray(response.value) ||
        !response.value.every(isNoteListEntry)
      )
        throw new Error('Note list failed');
      return response.value;
    });
    ipcMain.handle(
      noteNotificationsChannel,
      async (event, ...args: unknown[]) => {
        validateShellRequest(event, contents, []);
        if (
          args.length !== 1 ||
          !noteChangesInputSchema.safeParse(args[0]).success
        )
          throw new Error('Invalid notification sequence');
        const response = await background.submit({
          kind: 'note-notifications',
          after: args[0] as number,
        }).result;
        if (
          !response.ok ||
          !Array.isArray(response.value) ||
          !response.value.every(isNoteChange)
        )
          throw new Error('Note notifications failed');
        return response.value;
      },
    );
    ipcMain.handle(
      containerCommandChannel,
      async (event, ...args: unknown[]) => {
        validateShellRequest(event, contents, []);
        const admitted =
          args.length === 1 ? containerCommandSchema.safeParse(args[0]) : null;
        if (!admitted?.success)
          return { status: 'invalid', reason: 'Invalid container command' };
        const response = await background.submit({
          kind: 'container-command',
          command: admitted.data,
        }).result;
        if (!response.ok)
          return {
            status:
              response.error.code === 'forbidden' ? 'invalid' : 'retryable',
            reason: response.error.message,
          };
        const result = containerWriteSchema.parse(response.value);
        if (result.status === 'saved')
          contents.send(workspaceChangedChannel, {
            sequence: result.sequence,
            containerId: result.container.itemId,
          });
        return result;
      },
    );
    ipcMain.handle(containerListChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, args);
      const response = await background.submit({ kind: 'container-list' })
        .result;
      if (!response.ok) throw new Error('Container list failed');
      return containerListSchema.parse(response.value);
    });
    ipcMain.handle(containerReadChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted =
        args.length === 1 ? uuidV4Schema.safeParse(args[0]) : null;
      if (!admitted?.success) return { status: 'missing' };
      const response = await background.submit({
        kind: 'container-read',
        itemId: admitted.data,
      }).result;
      if (!response.ok) throw new Error('Container read failed');
      return containerReadSchema.parse(response.value);
    });
    ipcMain.handle(
      membershipCommandChannel,
      async (event, ...args: unknown[]) => {
        validateShellRequest(event, contents, []);
        const admitted =
          args.length === 1 ? membershipCommandSchema.safeParse(args[0]) : null;
        if (!admitted?.success)
          return { status: 'invalid', reason: 'Invalid membership command' };
        const response = await background.submit({
          kind: 'membership-command',
          command: admitted.data,
        }).result;
        if (!response.ok)
          return {
            status:
              response.error.code === 'forbidden' ? 'invalid' : 'retryable',
            reason: response.error.message,
          };
        const result = membershipWriteSchema.parse(response.value);
        if (result.status === 'saved')
          contents.send(workspaceChangedChannel, {
            sequence: result.sequence,
            containerId: result.membership.containerId,
          });
        return result;
      },
    );
    ipcMain.handle(membershipListChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted =
        args.length === 1 ? uuidV4Schema.safeParse(args[0]) : null;
      if (!admitted?.success) throw new Error('Invalid container ID');
      const response = await background.submit({
        kind: 'membership-list',
        containerId: admitted.data,
      }).result;
      if (!response.ok) throw new Error('Membership list failed');
      return membershipListSchema.parse(response.value);
    });
    ipcMain.handle(membershipReadChannel, async (event, ...args: unknown[]) => {
      validateShellRequest(event, contents, []);
      const admitted =
        args.length === 2 ? uuidV4Schema.safeParse(args[0]) : null;
      const member = args.length === 2 ? uuidV4Schema.safeParse(args[1]) : null;
      if (!admitted?.success || !member?.success)
        throw new Error('Invalid membership IDs');
      const response = await background.submit({
        kind: 'membership-read',
        containerId: admitted.data,
        memberId: member.data,
      }).result;
      if (!response.ok) throw new Error('Membership read failed');
      return membershipReadSchema.parse(response.value);
    });
  }
  window.on('closed', () => {
    ipcMain.removeHandler(appearanceReadChannel);
    ipcMain.removeHandler(appearanceWriteChannel);
    ipcMain.removeHandler(shellInfoChannel);
    ipcMain.removeHandler(noteCommandChannel);
    ipcMain.removeHandler(groupedCommandChannel);
    ipcMain.removeHandler(noteReadChannel);
    ipcMain.removeHandler(noteListChannel);
    ipcMain.removeHandler(noteNotificationsChannel);
    ipcMain.removeHandler(containerCommandChannel);
    ipcMain.removeHandler(containerListChannel);
    ipcMain.removeHandler(containerReadChannel);
    ipcMain.removeHandler(membershipCommandChannel);
    ipcMain.removeHandler(membershipListChannel);
    ipcMain.removeHandler(membershipReadChannel);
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
  background?: BackgroundService,
): Promise<BrowserWindow | null> {
  await app.whenReady();
  try {
    return await createDesktopWindow(distribution, background);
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
    if (response === 0) return startDesktop(distribution, background);
    app.quit();
    return null;
  }
}
