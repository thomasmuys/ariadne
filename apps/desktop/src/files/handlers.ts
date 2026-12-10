import { FILE_URL_SCHEME } from '@ariadne/contracts';
import { app, protocol, shell } from 'electron';
import { execFile } from 'node:child_process';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { OPEN_FILE_CHANNEL } from './channels.ts';
import { openStoredFile } from './open.ts';
import { fileResponse, type StoredFiles } from './serve.ts';

/** The host's file store, through main's connection. */
function storedFiles(client: HostClient): StoredFiles {
  return {
    info: (id) => client.call('files.info', { id }),
    read: async (id, offset, length) => {
      const part = await client.call('files.read', { id, offset, length });
      return { ...part, data: Buffer.from(part.data, 'base64') };
    },
  };
}

/** Serves stored files to pages from `ariadne-file:` URLs. Once the app is ready. */
export function serveFiles(client: HostClient): void {
  const files = storedFiles(client);
  protocol.handle(FILE_URL_SCHEME, (request) => fileResponse(request, files));
}

/**
 * Marks a copy as coming from elsewhere, as browsers mark downloads, so the
 * system treats it with the same care: Protected View and a warning before
 * running on Windows, Gatekeeper's check on macOS.
 */
async function markAsDownloaded(path: string): Promise<void> {
  if (process.platform === 'win32') {
    await writeFile(
      `${path}:Zone.Identifier`,
      '[ZoneTransfer]\r\nZoneId=3\r\n',
    );
  } else if (process.platform === 'darwin') {
    const stamp = Math.floor(Date.now() / 1000).toString(16);
    await new Promise<void>((resolve) => {
      // Best effort: the copy still opens without the mark.
      execFile(
        '/usr/bin/xattr',
        ['-w', 'com.apple.quarantine', `0081;${stamp};Ariadne;`, path],
        () => resolve(),
      );
    });
  }
}

/** Writes a copy to `path`, creating its folder, marked as downloaded. */
export async function writeDownloaded(
  path: string,
  parts: Uint8Array[],
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, parts);
  await markAsDownloaded(path);
}

/**
 * The folder copies opened with the computer's own apps go to: one of the
 * app's own (not the shared temp folder, where another user could plant a
 * file under the same name), emptied at start.
 */
export function openedFilesFolder(): string {
  return join(app.getPath('userData'), 'Opened files');
}

/** Lets windows open the files pages hold with the computer's own apps. */
export function handleFiles({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  const folder = openedFilesFolder();
  // Copies from earlier runs: an open app may still hold one on Windows.
  void rm(folder, { recursive: true, force: true }).catch(() => undefined);
  windows.handle(OPEN_FILE_CHANNEL, async (_event, file) => {
    await openStoredFile(file, {
      files: storedFiles(client),
      folder,
      sizeOf: async (path) => (await stat(path).catch(() => undefined))?.size,
      write: writeDownloaded,
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
    });
  });
}
