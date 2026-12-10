import type { FileId } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** Opens a file a page holds with the computer's own app. */
export const OPEN_FILE_CHANNEL = 'ariadne:open-file';

/** What only main can do with stored files: hand one to another app. */
export interface FilesApi {
  /**
   * Opens a stored file under `name` with its default app, or shows it in
   * its folder when it is a program or script.
   */
  openFile(file: { id: FileId; name: string }): Promise<void>;
}

export function filesApi(ipc: RendererIpc): FilesApi {
  return {
    openFile: (file) => ipc.invoke(OPEN_FILE_CHANNEL, file) as Promise<void>,
  };
}
