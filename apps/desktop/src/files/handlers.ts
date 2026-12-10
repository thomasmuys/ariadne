import { FILE_URL_SCHEME } from '@ariadne/contracts';
import { app, protocol, shell } from 'electron';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { OPEN_FILE_CHANNEL } from './channels.ts';
import { openStoredFile } from './open.ts';
import { fileResponse, type ReadFilePart } from './serve.ts';

/** Reads part of a stored file from the host. */
function reader(client: HostClient): ReadFilePart {
  return async (id, offset, length) => {
    const part = await client.call('files.read', { id, offset, length });
    return { ...part, data: Buffer.from(part.data, 'base64') };
  };
}

/** Serves stored files to pages from `ariadne-file:` URLs. Once the app is ready. */
export function serveFiles(client: HostClient): void {
  const read = reader(client);
  protocol.handle(FILE_URL_SCHEME, (request) => fileResponse(request, read));
}

/**
 * Marks a copy as coming from elsewhere, as browsers mark downloads, so
 * Windows and Office treat it with the same care (Protected View, a warning
 * before running). Only Windows keeps such a mark in a file of its own.
 */
async function markAsDownloaded(path: string): Promise<void> {
  if (process.platform !== 'win32') return;
  await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');
}

/** Lets windows open the files pages hold with the computer's own apps. */
export function handleFiles({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  windows.handle(OPEN_FILE_CHANNEL, async (_event, file) => {
    await openStoredFile(file, {
      read: reader(client),
      folder: join(app.getPath('temp'), 'Ariadne files'),
      sizeOf: async (path) => (await stat(path).catch(() => undefined))?.size,
      write: async (path, parts) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, parts);
        await markAsDownloaded(path);
      },
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
    });
  });
}
