import type { RpcMethodName } from '@ariadne/contracts';
import type { Connection, HostContext, HostFeature } from '../host-feature.ts';
import { SharedFiles } from './shared-files.ts';
import { SharedWatch } from './watch.ts';

type SharedFileMethod = Extract<RpcMethodName, `sharedFiles.${string}`>;

/**
 * The shared files list on a project's home (#1182): the `sharedFiles.*`
 * methods. Every window hears `sharedFiles.changed` after each change,
 * Ariadne's own or, while a window shows the list, one made outside it,
 * and the folder's new count for its Workspace tile.
 */
export function sharedFileFeature(
  {
    workspace: { sharedFolders },
    clients,
  }: Pick<HostContext, 'workspace' | 'clients'>,
  {
    settleMs,
    now = () => new Date(),
  }: { settleMs?: number; now?: () => Date } = {},
): HostFeature<SharedFileMethod> {
  /** Every window hears the count; failures to count are only a stale tile. */
  const tellCount = (projectId: string) => {
    sharedFolders.state(projectId).then(
      (data) =>
        clients.broadcast({
          type: 'event',
          event: 'projects.sharedFolder',
          data,
        }),
      () => {},
    );
  };
  /** Tells every window; those that don't show the project's list ignore it. */
  const tellChanged = (projectId: string, error?: string) =>
    clients.broadcast({
      type: 'event',
      event: 'sharedFiles.changed',
      data: error === undefined ? { projectId } : { projectId, error },
    });
  const watch = new SharedWatch<Connection>({
    ...(settleMs === undefined ? {} : { settleMs }),
    changed: (projectId) => {
      tellChanged(projectId);
      tellCount(projectId);
    },
  });
  const files = new SharedFiles({
    folders: sharedFolders,
    changed: (projectId, error) => {
      if (error !== undefined) tellChanged(projectId, error);
      // The watcher tells everyone once the change settles; without one,
      // the windows still follow.
      if (!watch.touch(projectId)) {
        if (error === undefined) tellChanged(projectId);
        tellCount(projectId);
      }
    },
  });

  return {
    handlers: {
      'sharedFiles.list': ({ projectId, path }) => files.list(projectId, path),
      'sharedFiles.seen': ({ projectId }) => {
        sharedFolders.seen(projectId, now());
        tellCount(projectId);
        return {};
      },
      'sharedFiles.watch': ({ projectId, on }, connection) => {
        if (on)
          watch.start(projectId, connection, sharedFolders.pathOf(projectId));
        else watch.stop(projectId, connection);
        return {};
      },
      'sharedFiles.newFolder': async ({ projectId, parent, name }) => ({
        path: await files.newFolder(projectId, parent, name),
      }),
      'sharedFiles.rename': async ({ projectId, path, name }) => ({
        path: await files.rename(projectId, path, name),
      }),
      'sharedFiles.copyIn': async ({ projectId, folder, paths }) => ({
        paths: await files.copyIn(projectId, folder, paths),
      }),
      'sharedFiles.savePicture': async (picture) => ({
        path: await files.savePicture(picture),
      }),
      'sharedFiles.delete': async ({ projectId, paths }) => ({
        token: await files.delete(projectId, paths),
      }),
      'sharedFiles.undoDelete': ({ token }) => {
        files.undoDelete(token);
        return {};
      },
      'sharedFiles.takeDeleted': ({ token }) => ({
        paths: files.takeDeleted(token),
      }),
      'sharedFiles.trashFailed': ({ paths }) => {
        files.trashFailed(paths);
        return {};
      },
      'sharedFiles.setSearch': async ({ projectId, on }) => {
        sharedFolders.setSearch(projectId, on);
        const data = await sharedFolders.state(projectId);
        clients.broadcast({
          type: 'event',
          event: 'projects.sharedFolder',
          data,
        });
        return data;
      },
    },
    disconnect: (connection) => watch.leave(connection),
    close: async () => {
      watch.close();
      await files.close();
    },
  };
}
