import type { RendererIpc } from './bridge-ipc.ts';

/** Asks the user to choose the folder backups go to. */
export const PICK_BACKUP_FOLDER_CHANNEL = 'ariadne:pick-backup-folder';
/** Restores a backup, then reloads every window once the host is back. */
export const RESTORE_BACKUP_CHANNEL = 'ariadne:restore-backup';

/** Shows the folder of copies from before a restore in the file manager. */
export const OPEN_SET_ASIDE_FOLDER_CHANNEL = 'ariadne:open-set-aside-folder';

/** What only main can do for backups: the folder dialogs and the restart. */
export interface BackupApi {
  /** Resolves to the chosen folder, or null when the user cancels. */
  pickBackupFolder(): Promise<string | null>;
  /**
   * Restores the backup `name` from the backup folder. Every window reloads
   * once the host has restarted on it, so this window's state ends there.
   */
  restoreBackup(name: string): Promise<void>;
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
    restoreBackup: (name) =>
      ipc.invoke(RESTORE_BACKUP_CHANNEL, name) as Promise<void>,
    openSetAsideFolder: () =>
      ipc.invoke(OPEN_SET_ASIDE_FOLDER_CHANNEL) as Promise<void>,
  };
}
