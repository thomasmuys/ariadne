import { MAX_UPLOAD_BYTES, type RpcMethodName } from '@ariadne/contracts';
import { attachedFileTypeOf } from '../conversations/attachments.ts';
import type { FileStore } from '../files/store.ts';
import type { Connection, HostContext, HostFeature } from '../host-feature.ts';
import type { SharedFileTools } from './mcp.ts';
import { SharedFiles } from './shared-files.ts';
import { SharedWatch } from './watch.ts';

/** Least time between two counts of one folder after outside changes. */
const COUNT_EVERY_MS = 2000;

type SharedFileMethod = Extract<RpcMethodName, `sharedFiles.${string}`>;

/** The feature, with the tools it gives agents and the chat. */
type SharedFileFeature = HostFeature<SharedFileMethod> & {
  agentTools: { sharedFiles: SharedFileTools & { files: SharedFiles } };
};

/**
 * Stores a shared file for a question (`@` in a chat), as an attached file
 * is stored, and says how it will be read; refused in words for the user.
 */
async function attachShared(
  files: SharedFiles,
  store: FileStore,
  { projectId, path }: { projectId: string; path: string },
) {
  const file = await files.read(projectId, path, {
    most: MAX_UPLOAD_BYTES,
    what: 'files',
  });
  const { id } = store.store(file.bytes);
  return { id, name: file.name, ...attachedFileTypeOf(store, id, file.name) };
}

/**
 * The shared files list on a project's home (#1182): the `sharedFiles.*`
 * methods. Every window hears `sharedFiles.changed` after each change,
 * Ariadne's own or, while a window shows the list, one made outside it,
 * and the folder's new count for its Workspace tile. Agents and the chat
 * get the same files through `registerSharedFileTools` (#1183).
 */
export function sharedFileFeature(
  {
    workspace: { sharedFolders, files: store },
    clients,
  }: Pick<HostContext, 'workspace' | 'clients'>,
  {
    settleMs,
    now = () => new Date(),
  }: { settleMs?: number; now?: () => Date } = {},
): SharedFileFeature {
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
  /**
   * A count walks the whole folder, so while an agent keeps writing it runs
   * at most once per `COUNT_EVERY_MS` a project, with the last change.
   */
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  const counted = new Map<string, number>();
  const tellCountSoon = (projectId: string) => {
    if (waiting.has(projectId)) return;
    const wait = (counted.get(projectId) ?? 0) + COUNT_EVERY_MS - Date.now();
    const run = () => {
      waiting.delete(projectId);
      counted.set(projectId, Date.now());
      tellCount(projectId);
    };
    if (wait <= 0) run();
    else waiting.set(projectId, setTimeout(run, wait));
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
      tellCountSoon(projectId);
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
        tellCountSoon(projectId);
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
      'sharedFiles.takeDeleted': async ({ token }) => ({
        paths: await files.takeDeleted(token),
      }),
      'sharedFiles.trashFailed': ({ paths }) => {
        files.trashFailed(paths);
        return {};
      },
      'sharedFiles.attach': (asked) => attachShared(files, store, asked),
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
    agentTools: { sharedFiles: { files, folders: sharedFolders } },
    disconnect: (connection) => watch.leave(connection),
    close: async () => {
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
      watch.close();
      await files.close();
    },
  };
}
