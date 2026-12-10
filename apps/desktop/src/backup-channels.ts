import type { BackupStatus } from '@ariadne/contracts';
import type { RendererIpc } from './bridge-ipc.ts';

/** Asks the user to choose the folder backups go to. */
export const PICK_BACKUP_FOLDER_CHANNEL = 'ariadne:pick-backup-folder';
/** Restores a backup, then reloads every window once the host is back. */
export const RESTORE_BACKUP_CHANNEL = 'ariadne:restore-backup';

/** Encrypts new backups with a passphrase kept in the OS keychain, or stops. */
export const SET_BACKUP_PASSPHRASE_CHANNEL = 'ariadne:set-backup-passphrase';

/** Shows the folder of copies from before a restore in the file manager. */
export const OPEN_SET_ASIDE_FOLDER_CHANNEL = 'ariadne:open-set-aside-folder';

/** What only main can do for backups: the folder dialogs and the restart. */
export interface BackupApi {
  /** Resolves to the chosen folder, or null when the user cancels. */
  pickBackupFolder(): Promise<string | null>;
  /**
   * Restores the backup `name` from the backup folder, opening an encrypted
   * one with `passphrase` if given. Every window reloads once the host has
   * restarted on it, so this window's state ends there.
   */
  restoreBackup(name: string, passphrase?: string): Promise<void>;
  /**
   * Encrypts new backups with `passphrase`, kept in the OS keychain, or
   * stops with null. Rejects with words for the user.
   */
  setBackupPassphrase(passphrase: string | null): Promise<BackupStatus>;
  /**
   * Shows the folder where restores keep the data they replaced. Main asks
   * the host where it is, so a window cannot open any other path.
   */
  openSetAsideFolder(): Promise<void>;
}

export function backupApi(ipc: RendererIpc): BackupApi {
  return {
    pickBackupFolder: () =>
      ipc.invoke(PICK_BACKUP_FOLDER_CHANNEL) as Promise<string | null>,
    restoreBackup: (name, passphrase) =>
      ipc.invoke(RESTORE_BACKUP_CHANNEL, name, passphrase) as Promise<void>,
    setBackupPassphrase: (passphrase) =>
      ipc.invoke(
        SET_BACKUP_PASSPHRASE_CHANNEL,
        passphrase,
      ) as Promise<BackupStatus>,
    openSetAsideFolder: () =>
      ipc.invoke(OPEN_SET_ASIDE_FOLDER_CHANNEL) as Promise<void>,
  };
}
