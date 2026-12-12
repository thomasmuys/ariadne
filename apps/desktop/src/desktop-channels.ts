import type { RendererIpc } from './bridge-ipc.ts';

/** Opens a web link in the default browser. */
export const OPEN_EXTERNAL_CHANNEL = 'ariadne:open-external';
/** Asks the user to choose folders on disk, for a project to link or share. */
export const PICK_FOLDERS_CHANNEL = 'ariadne:pick-folders';
/** Shows a project's linked or shared folder in the system file manager. */
export const OPEN_FOLDER_CHANNEL = 'ariadne:open-folder';
/** Puts text on the clipboard, which a window's own page may not do. */
export const COPY_TEXT_CHANNEL = 'ariadne:copy-text';

/** Allow a whole Assistant answer, even when it is one code block. */
export const MAX_COPY_CHARS = 50_000;

/** What windows ask of the computer: links, folders. */
export interface DesktopApi {
  /**
   * Opens an http(s) link in the default browser, whatever Settings ›
   * Browser says: for sign-ins and installs. Links in content use
   * `openWebLink`.
   */
  openExternal(url: string): Promise<void>;
  /**
   * Asks the user to choose folders to link; with `'shared'`, one folder
   * to share with a project's agents; with `'clone'`, one folder to clone
   * a repository into. Resolves to [] when they cancel.
   */
  pickFolders(purpose?: FolderPurpose): Promise<string[]>;
  /** Shows a folder some project links or shares in the system file manager. */
  openFolder(path: string): Promise<void>;
  /** Puts plain text on the clipboard, such as a command to run. */
  copyText(text: string): Promise<void>;
}

/** What a folder is chosen for: linking to a project, sharing with its agents, or cloning into. */
type FolderPurpose = 'link' | 'shared' | 'clone';

export function desktopApi(ipc: RendererIpc): DesktopApi {
  return {
    openExternal: (url) =>
      ipc.invoke(OPEN_EXTERNAL_CHANNEL, url) as Promise<void>,
    pickFolders: (purpose = 'link') =>
      ipc.invoke(PICK_FOLDERS_CHANNEL, purpose) as Promise<string[]>,
    openFolder: (path) =>
      ipc.invoke(OPEN_FOLDER_CHANNEL, path) as Promise<void>,
    copyText: (text) => ipc.invoke(COPY_TEXT_CHANNEL, text) as Promise<void>,
  };
}
