import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from './host-feature.ts';

type CommentMethod = Extract<RpcMethodName, `comments.${string}`>;

/** Comment threads on pages. */
export function commentFeature({
  workspace: { comments },
  clients,
}: HostContext): HostFeature<CommentMethod> {
  // Every client, the one that made the change too: its other windows share
  // its connection and may show the same page.
  comments.onChange(({ pageId }) =>
    clients.broadcast({
      type: 'event',
      event: 'comments.changed',
      data: { pageId },
    }),
  );
  return {
    handlers: {
      'comments.list': ({ pageId }) => comments.list(pageId),
      'comments.create': ({ pageId, id, quote, body }, connection) =>
        comments.create(pageId, id, quote, body, connection),
      'comments.reply': ({ threadId, body }, connection) =>
        comments.reply(threadId, body, connection),
      'comments.resolve': ({ threadId, resolved }, connection) =>
        comments.resolve(threadId, resolved, connection),
      'comments.delete': ({ id }, connection) => ({
        deleted: comments.delete(id, connection),
      }),
    },
  };
}
