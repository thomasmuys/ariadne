import { BrowserWindow, dialog } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import type { AppWindows } from '../app-windows.ts';
import { OPEN_CSV_CHANNEL, SAVE_CSV_CHANNEL } from './channels.ts';
import { readCsv, savedCsv } from './files.ts';

const FILTERS: Electron.FileFilter[] = [
  { name: 'CSV', extensions: ['csv', 'tsv', 'txt'] },
];

/** The main side of databases' CSV import and export: the dialogs and files. */
export function handleCsv(windows: AppWindows): void {
  windows.handle(OPEN_CSV_CHANNEL, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Import a CSV file as a database',
      buttonLabel: 'Import',
      properties: ['openFile'],
      filters: FILTERS,
    };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const [path] = filePaths;
    if (canceled || !path) return undefined;
    return readCsv(path, {
      size: async (file) => (await stat(file)).size,
      read: (file) => readFile(file, 'utf8'),
    });
  });
  windows.handle(SAVE_CSV_CHANNEL, async (event, raw) => {
    const { fileName, text } = savedCsv(raw);
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.SaveDialogOptions = {
      title: 'Export as CSV',
      defaultPath: fileName,
      filters: FILTERS.slice(0, 1).map((f) => ({ ...f, extensions: ['csv'] })),
    };
    const { canceled, filePath } = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return false;
    await writeFile(filePath, text);
    return true;
  });
}
