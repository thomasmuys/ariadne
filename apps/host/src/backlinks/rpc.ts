import type { HostContext, HostFeature } from '../host-feature.ts';
import { Backlinks } from './backlinks.ts';

type BacklinkMethod =
  | 'backlinks.list'
  | 'backlinks.mentions'
  | 'backlinks.link'
  | 'backlinks.undoLink';

/** How long edits gather before `pages.edited` tells clients of them. */
const EDITED_MS = 1_000;

/**
 * Backlinks: their passages, unlinked mentions and Link, for the app and
 * agents. Tells every client which pages' text changed, at most about once
 * a second, so lists of mentions follow edits made elsewhere.
 */
export function backlinkFeature({
  db,
  workspace: { pages },
  clients,
}: Pick<
  HostContext,
  'db' | 'workspace' | 'clients'
>): HostFeature<BacklinkMethod> & {
  agentTools: { backlinks: Backlinks };
} {
  const backlinks = new Backlinks(db, pages);
  const edited = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    const ids = [...edited];
    edited.clear();
    clients.broadcast({ type: 'event', event: 'pages.edited', data: { ids } });
  };
  const stop = pages.onChange((change) => {
    if (change.kind !== 'update') return;
    edited.add(change.id);
    timer ??= setTimeout(flush, EDITED_MS);
    timer.unref();
  });
  return {
    handlers: {
      'backlinks.list': ({ id, limit }) => backlinks.list(id, limit),
      'backlinks.mentions': ({ id }) => backlinks.mentions(id),
      // Every window hears of the change, those of the one that asked too.
      'backlinks.link': ({ id, sourceId, at }) => ({
        undoId: backlinks.link(id, sourceId, at),
      }),
      'backlinks.undoLink': ({ undoId }) => ({
        undone: backlinks.undoLink(undoId),
      }),
    },
    close() {
      stop();
      clearTimeout(timer);
      return Promise.resolve();
    },
    agentTools: { backlinks },
  };
}
