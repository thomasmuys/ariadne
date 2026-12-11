import { homedir } from 'node:os';
import { BrowserWindow, dialog } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  BOOKMARK_SOURCES_CHANNEL,
  IMPORT_BOOKMARKS_CHANNEL,
} from './bookmark-import-channels.ts';
import { BookmarkImporter, browserFolders } from './bookmark-import.ts';

/** Settings › Browser's bookmark import, from Chrome, Edge or a file. */
export function handleBookmarkImport(
  windows: AppWindows,
  client: HostClient,
): void {
  const importer = new BookmarkImporter({
    browsers: browserFolders({
      platform: process.platform,
      home: homedir(),
      localAppData: process.env.LOCALAPPDATA,
      configHome: process.env.XDG_CONFIG_HOME,
    }),
    async chooseFile() {
      const options: Electron.OpenDialogOptions = {
        title: 'Import bookmarks',
        buttonLabel: 'Import',
        properties: ['openFile'],
        filters: [
          { name: 'Bookmarks files', extensions: ['html', 'htm'] },
          { name: 'All files', extensions: ['*'] },
        ],
      };
      const window = BrowserWindow.getFocusedWindow();
      const { canceled, filePaths } = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return canceled ? undefined : filePaths[0];
    },
    send: (bookmarks) => client.call('bookmarks.import', { bookmarks }),
  });
  windows.handle(BOOKMARK_SOURCES_CHANNEL, () => importer.sources());
  windows.handle(IMPORT_BOOKMARKS_CHANNEL, (_event, source) => {
    if (typeof source !== 'string') throw new Error('Not a bookmark source');
    return importer.import(source);
  });
}
