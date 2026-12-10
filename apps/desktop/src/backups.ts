import { join } from 'node:path';
import { BackupName } from '@ariadne/contracts';
import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron';
import { z } from 'zod';
import type { AppWindows } from './app-windows.ts';
import {
  OPEN_SET_ASIDE_FOLDER_CHANNEL,
  PICK_BACKUP_FOLDER_CHANNEL,
  RESTORE_BACKUP_CHANNEL,
  SET_BACKUP_PASSPHRASE_CHANNEL,
} from './backup-channels.ts';
import { BackupPassphraseKeeper } from './backup-passphrase.ts';
import type { HostClient } from './host-client.ts';
import { restoreAndReload, whenHostRestarted } from './host-restart.ts';
import { SecretFile } from './mail/secret-file.ts';

/** A passphrase typed to open one encrypted backup; checked by the host. */
const EnteredPassphrase = z.string().min(1).max(1024).optional();

/** How long a restore waits for the host to come back before reloading anyway. */
const RESTART_WAIT_MS = 60_000;

/**
 * The main side of backups: the folder dialog, showing the copies from
 * before a restore, the passphrase in the OS keychain, and restores. A restore
 * replaces the whole workspace under every window, so main saves their edits
 * first and reloads them all once the host runs on the backup; an editor that
 * kept its old page would otherwise send it back over the restored one.
 */
export function handleBackups({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  const passphrase = new BackupPassphraseKeeper({
    host: client,
    secrets: new SecretFile(
      join(app.getPath('userData'), 'backup-passphrase'),
      safeStorage,
    ),
  });
  const stopFollowing = passphrase.follow();
  app.once('will-quit', stopFollowing);
  windows.handle(SET_BACKUP_PASSPHRASE_CHANNEL, (_event, value) =>
    passphrase.set(value),
  );
  windows.handle(PICK_BACKUP_FOLDER_CHANNEL, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Choose where backups go',
      buttonLabel: 'Back up here',
      properties: ['openDirectory', 'createDirectory'],
    };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    return canceled ? null : (filePaths[0] ?? null);
  });
  windows.handle(RESTORE_BACKUP_CHANNEL, async (_event, name, entered) => {
    const typed = EnteredPassphrase.parse(entered);
    await restoreAndReload(BackupName.parse(name), {
      flushAll: () => windows.flushAll(),
      restore: async (backup) => {
        const result = await client.call('backups.restore', {
          name: backup,
          passphrase: typed,
        });
        // Before the restart, so the restarted host gets it at connect.
        passphrase.keepAfterRestore(typed);
        return result;
      },
      whenRestarted: () => whenHostRestarted(client, RESTART_WAIT_MS),
      reloadAll: () => {
        for (const contents of windows.contents()) contents.reload();
      },
    });
  });
  windows.handle(OPEN_SET_ASIDE_FOLDER_CHANNEL, async () => {
    const { setAsideFolder } = await client.call('backups.status', undefined);
    if (setAsideFolder === null) throw new Error('No copies to show.');
    const failure = await shell.openPath(setAsideFolder);
    if (failure)
      throw new Error(`Could not open ${setAsideFolder}: ${failure}`);
  });
}
