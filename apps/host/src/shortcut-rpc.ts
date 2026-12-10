import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { ShortcutStore } from './shortcuts.ts';

type ShortcutMethod = Extract<RpcMethodName, `shortcuts.${string}`>;

/** Favourites and recently opened items in the sidebar. */
export function shortcutFeature({
  db,
  clients,
}: HostContext): HostFeature<ShortcutMethod> {
  const shortcuts = new ShortcutStore(db);
  shortcuts.onChange(({ origin }) =>
    clients.broadcast(
      { type: 'event', event: 'shortcuts.changed', data: {} },
      (connection) => connection !== origin,
    ),
  );
  return {
    handlers: {
      'shortcuts.list': () => shortcuts.list(),
      'shortcuts.star': ({ kind, id, starred }, connection) =>
        shortcuts.star({ kind, id }, starred, connection),
      'shortcuts.opened': ({ kind, id }, connection) =>
        shortcuts.opened({ kind, id }, connection),
    },
  };
}
