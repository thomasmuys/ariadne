import type { RendererIpc } from '../bridge-ipc.ts';

/** Moves a Delete's shared files to the system trash once its Undo is over. */
export const TRASH_SHARED_CHANNEL = 'ariadne:trash-shared';

/** What only main and the preload can do with a project's shared files. */
export interface SharedFilesApi {
  /**
   * Moves the files a `sharedFiles.delete` hid to the system trash, where
   * the trash's Put back finds their place. Resolves once they are there;
   * rejects naming any the trash refused, which show again.
   */
  trashSharedFiles(token: string): Promise<void>;
  /**
   * Where a file dropped or pasted from the computer is on disk; '' for one
   * that isn't a file there (a picture copied from a web page).
   */
  pathForFile(file: File): string;
}

export function sharedFilesApi(ipc: RendererIpc): SharedFilesApi {
  return {
    trashSharedFiles: (token) =>
      ipc.invoke(TRASH_SHARED_CHANNEL, token) as Promise<void>,
    pathForFile: (file) => ipc.pathForFile?.(file) ?? '',
  };
}
