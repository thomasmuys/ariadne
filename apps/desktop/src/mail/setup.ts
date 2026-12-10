import { join } from 'node:path';
import { app, BrowserWindow, dialog, net, safeStorage, shell } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { openedFilesFolder, writeDownloaded } from '../files/handlers.ts';
import {
  CANCEL_MICROSOFT_CHANNEL,
  CONNECT_MAIL_CHANNEL,
  DISCONNECT_MAIL_CHANNEL,
  MICROSOFT_SIGN_IN_CHANNEL,
  OPEN_ATTACHMENT_CHANNEL,
  SAVE_ATTACHMENT_CHANNEL,
} from './channels.ts';
import {
  openAttachment,
  saveAttachment,
  type AttachmentDeps,
} from './attachments.ts';
import { MailCredentials } from './credentials.ts';
import { microsoftAuth, microsoftConfig } from './microsoft/auth.ts';
import { SecretFile } from './secret-file.ts';

/**
 * The main side of mail: the app password or Microsoft sign-in in the OS
 * keychain.
 */
export function handleMail({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  const config = microsoftConfig(process.env);
  const credentials = new MailCredentials({
    host: client,
    // The file keeps its old name: it holds a Microsoft refresh token too.
    secrets: new SecretFile(
      join(app.getPath('userData'), 'mail-password'),
      safeStorage,
    ),
    microsoft:
      config &&
      microsoftAuth({
        config,
        // Electron's fetch, which follows the system's proxy settings.
        fetch: (url, init) => net.fetch(url, init),
        openBrowser: (url) => shell.openExternal(url),
      }),
  });
  const stopFollowing = credentials.follow();
  app.once('will-quit', stopFollowing);
  windows.handle(CONNECT_MAIL_CHANNEL, (_event, login) =>
    credentials.connect(login),
  );
  windows.handle(MICROSOFT_SIGN_IN_CHANNEL, () =>
    credentials.signInWithMicrosoft(),
  );
  windows.handle(CANCEL_MICROSOFT_CHANNEL, () => credentials.cancelSignIn());
  windows.handle(DISCONNECT_MAIL_CHANNEL, () => credentials.disconnect());
  handleAttachments(windows, client);
}

/** Opening and saving attachments, read from the host part by part. */
function handleAttachments(windows: AppWindows, client: HostClient): void {
  const deps = (window: BrowserWindow | null): AttachmentDeps => ({
    read: async (ref, offset, length) => {
      const part = await client.call('mail.readAttachment', {
        ...ref,
        offset,
        length,
      });
      return { ...part, data: Buffer.from(part.data, 'base64') };
    },
    folder: join(openedFilesFolder(), 'Mail'),
    write: writeDownloaded,
    openPath: (path) => shell.openPath(path),
    showItemInFolder: (path) => shell.showItemInFolder(path),
    choosePath: async (name) => {
      const options: Electron.SaveDialogOptions = {
        title: 'Save attachment',
        defaultPath: join(app.getPath('downloads'), name),
      };
      const { canceled, filePath } = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options);
      return canceled || !filePath ? undefined : filePath;
    },
  });
  windows.handle(OPEN_ATTACHMENT_CHANNEL, (event, request) =>
    openAttachment(request, deps(BrowserWindow.fromWebContents(event.sender))),
  );
  windows.handle(SAVE_ATTACHMENT_CHANNEL, (event, request) =>
    saveAttachment(request, deps(BrowserWindow.fromWebContents(event.sender))),
  );
}
