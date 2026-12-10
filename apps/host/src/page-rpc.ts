import type { RpcMethodName } from '@ariadne/contracts';
import type { PageStore } from './pages.ts';
import type { RpcHandlers } from './rpc.ts';
import type { TemplateService } from './templates.ts';

type PageMethod = Extract<RpcMethodName, `pages.${string}`>;

/** The `pages.*` RPC methods: thin adapters over the page store and trash. */
export function pageHandlers<C extends { watching: Set<string> }>(
  pages: PageStore,
  templates: TemplateService,
): Pick<RpcHandlers<C>, PageMethod> {
  return {
    'pages.list': () => pages.list(),
    'pages.create': ({ parentId, title, projectId }, connection) =>
      pages.create(parentId, title, connection, projectId),
    'pages.createFromTemplate': ({ template, parentId, projectId }) =>
      templates.create(template, parentId, undefined, projectId),
    'pages.setTemplate': ({ id, isTemplate }, connection) =>
      pages.setTemplate(id, isTemplate, connection),
    'pages.rename': ({ id, title }, connection) =>
      pages.rename(id, title, connection),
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
    'pages.update': ({ id, update }, connection) => ({
      updatedAt: pages.applyUpdate(
        id,
        Buffer.from(update, 'base64'),
        connection,
      ),
    }),
    'pages.watch': ({ ids }, connection) => {
      connection.watching = new Set(ids);
      return { watching: connection.watching.size };
    },
    'pages.search': ({ query, limit }) => pages.search(query, limit),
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
