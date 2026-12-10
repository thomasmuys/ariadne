import { shell } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { OPEN_PROJECT_FILE_CHANNEL } from './channels.ts';
import { openProjectFile } from './open.ts';

/** Lets windows open the files in projects' folders with the computer's apps. */
export function handleProjectFiles({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  windows.handle(OPEN_PROJECT_FILE_CHANNEL, async (_event, request) => {
    await openProjectFile(request, {
      locate: async (path) =>
        (await client.call('projectFiles.locate', { path })).path,
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
    });
  });
}
