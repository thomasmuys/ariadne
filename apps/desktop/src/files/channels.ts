import type { FileId } from '@ariadne/contracts';
import { listen, type RendererIpc } from '../bridge-ipc.ts';

/** Opens a file a page holds with the computer's own app. */
export const OPEN_FILE_CHANNEL = 'ariadne:open-file';
/** Main tells a window a web link was clicked in a PDF one of its pages shows. */
export const PDF_LINK_CHANNEL = 'ariadne:pdf-link';

/** What only main can do with stored files: hand one to another app, and pass on links clicked in a PDF. */
export interface FilesApi {
  /**
   * Opens a stored file under `name` with its default app, or shows it in
   * its folder when it is a program or script.
   */
  openFile(file: { id: FileId; name: string }): Promise<void>;
  /** Called with the web address of a link clicked in a PDF a page shows. */
  onPdfLink(listener: (url: string) => void): () => void;
}

export function filesApi(ipc: RendererIpc): FilesApi {
  return {
    openFile: (file) => ipc.invoke(OPEN_FILE_CHANNEL, file) as Promise<void>,
    onPdfLink: (listener) => listen(ipc, PDF_LINK_CHANNEL, listener),
  };
}
