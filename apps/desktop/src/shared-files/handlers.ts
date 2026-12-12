import { shell } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { TRASH_SHARED_CHANNEL } from './channels.ts';
import { trashSharedFiles } from './trash.ts';

/** Lets windows move what they deleted from a shared folder to the system trash. */
export function handleSharedFiles({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  windows.handle(TRASH_SHARED_CHANNEL, async (_event, token) => {
    await trashSharedFiles(token, {
      take: async (taken) =>
        (await client.call('sharedFiles.takeDeleted', { token: taken })).paths,
      trashItem: (path) => shell.trashItem(path),
      failed: async (paths) => {
        await client.call('sharedFiles.trashFailed', { paths });
      },
    });
  });
}
