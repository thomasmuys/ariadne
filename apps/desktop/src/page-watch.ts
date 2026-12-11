import type {
  ConnectionSetup,
  HostEvent,
  IdentitySetup,
} from '@ariadne/contracts';

/** The host accepts at most this many watched pages per connection. */
export const MAX_WATCHED_PAGES = 100;

/**
 * Tracks which pages each window has open, so the main process can tell the
 * host what to watch and pass each change only to the windows that need it.
 * Windows share one host connection, so the host never echoes one window's
 * change to another: `fromWindow` fills that gap.
 */
export class PageWatch<Window> {
  #watching = new Map<Window, ReadonlySet<string>>();

  /** Sets a window's pages. Returns true when the union changed. */
  set(window: Window, ids: readonly string[]): boolean {
    const before = this.ids();
    this.#watching.set(window, new Set(ids));
    return !sameIds(before, this.ids());
  }

  /** Forgets a closed window. Returns true when the union changed. */
  remove(window: Window): boolean {
    const before = this.ids();
    this.#watching.delete(window);
    return !sameIds(before, this.ids());
  }

  /** Every watched page, capped at what the host accepts. */
  ids(): string[] {
    const all = new Set<string>();
    for (const ids of this.#watching.values()) {
      for (const id of ids) all.add(id);
    }
    if (all.size > MAX_WATCHED_PAGES) {
      console.warn(
        `[page-watch] ${all.size} pages open; live updates for ${MAX_WATCHED_PAGES} only`,
      );
    }
    return [...all].slice(0, MAX_WATCHED_PAGES);
  }

  /**
   * The windows that watch pages and should get `event`. Events every window
   * needs, such as `pages.changed`, go to all windows instead (see main).
   */
  targets(event: HostEvent, except?: Window): Window[] {
    return [...this.#watching.keys()].filter(
      (window) =>
        window !== except &&
        (event.event !== 'page.updated' ||
          this.#watching.get(window)?.has(event.data.id) === true),
    );
  }

  /**
   * The event other windows should get after `method` succeeded for one
   * window with `result`, if any.
   */
  static fromWindow(
    method: string,
    params: unknown,
    result?: unknown,
  ): HostEvent | undefined {
    switch (method) {
      case 'pages.restore': {
        // The restore's change comes back in the result, not the params.
        const { id } = params as { id: string };
        const { update } = result as { update: string };
        return { type: 'event', event: 'page.updated', data: { id, update } };
      }
      case 'pages.update': {
        const { id, update } = params as { id: string; update: string };
        return { type: 'event', event: 'page.updated', data: { id, update } };
      }
      case 'pages.create':
      case 'pages.setTemplate':
      case 'pages.setIcon':
      case 'pages.rename':
      case 'pages.move':
      case 'pages.delete':
      case 'pages.untrash':
      case 'pages.deleteForever':
      case 'pages.emptyTrash':
        return { type: 'event', event: 'pages.changed', data: {} };
      case 'tasks.update': {
        const { id, update } = params as { id: string; update: string };
        return { type: 'event', event: 'task.updated', data: { id, update } };
      }
      case 'tasks.create':
      case 'tasks.rename':
      case 'tasks.move':
      case 'tasks.delete':
      case 'tasks.setFields':
      case 'tasks.setBlock':
      case 'tasks.changeMany':
      case 'tasks.undoMany':
      case 'tasks.deleteMany':
      case 'tasks.untrash':
      case 'tasks.deleteForever':
      case 'tasks.emptyTrash':
      case 'taskLabels.create':
      case 'taskLabels.update':
      case 'taskLabels.delete':
      case 'customFields.create':
      case 'customFields.update':
      case 'customFields.delete':
        return { type: 'event', event: 'tasks.changed', data: {} };
      case 'savedViews.create':
      case 'savedViews.update':
      case 'savedViews.delete':
        return { type: 'event', event: 'savedViews.changed', data: {} };
      case 'connections.rename':
      case 'connections.add':
      case 'connections.remove':
        return {
          type: 'event',
          event: 'connections.changed',
          data: result as ConnectionSetup,
        };
      case 'identities.add':
      case 'identities.update':
      case 'identities.setDefault':
      case 'identities.remove':
        return {
          type: 'event',
          event: 'identities.changed',
          data: result as IdentitySetup,
        };
      case 'bookmarks.add':
      case 'bookmarks.remove':
        return { type: 'event', event: 'bookmarks.changed', data: {} };
      case 'shortcuts.star':
      case 'shortcuts.opened':
        return { type: 'event', event: 'shortcuts.changed', data: {} };
      case 'projects.create':
      case 'projects.update':
      case 'projects.move':
      case 'projects.addFolder':
      case 'projects.removeFolder':
      case 'projects.delete':
        return { type: 'event', event: 'projects.changed', data: {} };
      default:
        return undefined;
    }
  }

  /**
   * Every event other windows should get after `method` succeeded for one
   * window. Deleting a project also takes its pages and tasks out of it.
   */
  static eventsFromWindow(
    method: string,
    params: unknown,
    result?: unknown,
  ): HostEvent[] {
    const event = PageWatch.fromWindow(method, params, result);
    if (!event) return [];
    if (method !== 'projects.delete') return [event];
    return [
      { type: 'event', event: 'pages.changed', data: {} },
      { type: 'event', event: 'tasks.changed', data: {} },
      event,
    ];
  }
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
