import type { HostEvent, RpcMethodName } from '@ariadne/contracts';
import type { Clients, HostContext, HostFeature } from './host-feature.ts';
import { isAutomated, senderOf, TakenSuggestion } from './origins.ts';
import type { PageStore } from './pages.ts';
import type { RpcHandlers } from './rpc.ts';
import type { Workspace } from './workspace.ts';

type PageMethod = Extract<RpcMethodName, `pages.${string}`>;

/** Pages: their methods, and telling other clients about every change. */
export function pageFeature({
  workspace,
  clients,
}: HostContext): HostFeature<PageMethod> {
  tellClients(workspace.pages, clients);
  return { handlers: pageHandlers(workspace) };
}

/** Tells every other client about a change, so open windows stay current. */
function tellClients(pages: PageStore, clients: Clients): void {
  pages.onChange((change) => {
    if (change.kind === 'backlinks' || change.kind === 'mentions') {
      // Every client, the one that made the link too: its other windows
      // share its connection and may show those pages' backlinks.
      clients.broadcast({
        type: 'event',
        event:
          change.kind === 'backlinks'
            ? 'backlinks.changed'
            : 'taskMentions.changed',
        data: { ids: change.ids },
      });
      return;
    }
    if (change.kind === 'versions') {
      // Every client with the page open, the one whose edit it holds too.
      clients.broadcast(
        { type: 'event', event: 'page.versions', data: { id: change.id } },
        (connection) => connection.watching.has(change.id),
      );
      return;
    }
    // Databases tell of their own changes.
    if (change.kind === 'values') return;
    if (change.kind === 'tree') {
      // Every client, the one that made the change too: its windows share
      // one connection, and the version must count every change for each.
      clients.broadcast({
        type: 'event',
        event: 'pages.changed',
        data: pages.changes.next(),
      });
      return;
    }
    const event: HostEvent = {
      type: 'event',
      event: 'page.updated',
      data: {
        id: change.id,
        update: Buffer.from(change.update).toString('base64'),
        ...(isAutomated(change.origin) ? { by: 'ai' as const } : {}),
      },
    };
    clients.broadcast(
      event,
      (connection) =>
        connection !== senderOf(change.origin) &&
        connection.watching.has(change.id),
    );
  });
}

/** The `pages.*` RPC methods: thin adapters over the page store and trash. */
function pageHandlers<C extends { watching: Set<string> }>({
  pages,
  templates,
  tasks,
  databases,
}: Workspace): Pick<RpcHandlers<C>, PageMethod> {
  return {
    'pages.duplicate': ({ id }) =>
      pages.copies.duplicate(id, tasks, databases.rows),
    'pages.undoDuplicate': ({ id, undo }) => ({
      deleted: pages.copies.undo(id, tasks, undo),
    }),
    'pages.list': () => pages.list(),
    'pages.create': ({ parentId, title, projectId }, connection) =>
      pages.create(parentId, title, connection, projectId),
    'pages.createFromTemplate': ({ template, parentId, projectId }) =>
      templates.create(template, parentId, undefined, { projectId }),
    'pages.setDatabase': ({ id, isDatabase }, connection) =>
      pages.setDatabase(id, isDatabase, connection),
    'pages.setTemplate': ({ id, isTemplate }, connection) =>
      pages.setTemplate(id, isTemplate, connection),
    'pages.rename': ({ id, title }, connection) =>
      pages.rename(id, title, connection),
    'pages.setIcon': ({ id, icon }, connection) =>
      pages.setIcon(id, icon, connection),
    'pages.move': ({ id, parentId, index, projectId }, connection) =>
      pages.move(id, parentId, index, connection, projectId),
    'pages.delete': ({ id }, connection) => ({
      deleted: pages.delete(id, connection),
    }),
    'pages.listTrash': () => pages.trash.list(),
    'pages.untrash': ({ id }, connection) => ({
      restored: pages.trash.untrash(id, connection),
    }),
    'pages.deleteForever': ({ id }, connection) => ({
      deleted: pages.trash.deleteForever(id, connection),
    }),
    'pages.emptyTrash': ({ ids }, connection) => ({
      deleted: pages.trash.empty(ids, connection),
    }),
    'pages.load': ({ id }) => ({
      state: Buffer.from(pages.load(id)).toString('base64'),
    }),
    'pages.update': ({ id, update, by }, connection) => ({
      updatedAt: pages.applyUpdate(
        id,
        Buffer.from(update, 'base64'),
        // A suggestion the user took is the assistant's change in History.
        by === 'ai' ? new TakenSuggestion(connection) : connection,
      ),
    }),
    'pages.watch': ({ ids }, connection) => {
      connection.watching = new Set(ids);
      return { watching: connection.watching.size };
    },
    'pages.search': ({ query, ...scope }) => pages.search(query, scope),
    'pages.links': ({ id }) => pages.links(id),
    'pages.history': ({ id }) => pages.history(id),
    'pages.version': ({ id, versionId }) => ({
      state: Buffer.from(pages.version(id, versionId)).toString('base64'),
    }),
    'pages.restore': ({ id, versionId }, connection) => {
      const { update, updatedAt } = pages.restore(id, versionId, connection);
      return { update: Buffer.from(update).toString('base64'), updatedAt };
    },
  };
}
