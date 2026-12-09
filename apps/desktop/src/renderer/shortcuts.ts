import type {
  Shortcut,
  ShortcutKind,
  Shortcuts,
  ShortcutTarget,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';

export interface ShortcutsOptions {
  /** Where Favourites and Recent are drawn. */
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page or task the user picked. */
  open(target: ShortcutTarget): void;
  /** A title typed but not saved yet, shown over the stored one. */
  localTitle?(target: ShortcutTarget): string | undefined;
  onError(error: unknown): void;
}

/** A toggle that stars and unstars whatever it is pointed at. */
export interface StarButton {
  readonly element: HTMLButtonElement;
  /** Points the button at a page or task, or hides it when given none. */
  show(id: string | undefined): void;
}

export interface ShortcutsView {
  /** Fetches both lists again, for example after a reconnect. */
  refresh(): Promise<void>;
  /** Redraws with the latest local titles. */
  render(): void;
  /** Fetches the lists soon, after this window changed pages or tasks. */
  changed(): void;
  /** Records that the user opened a page or task. */
  opened(target: ShortcutTarget): void;
  /** Marks the open page or task in both lists. */
  setCurrent(target: ShortcutTarget | undefined): void;
  isStarred(target: ShortcutTarget): boolean;
  /** Stars an item that isn't starred yet, and unstars one that is. */
  toggle(target: ShortcutTarget): Promise<void>;
  /** A star toggle for pages or tasks, kept in step with Favourites. */
  starButton(kind: ShortcutKind): StarButton;
}

const same = (a: ShortcutTarget | undefined, b: ShortcutTarget) =>
  a?.kind === b.kind && a.id === b.id;

/**
 * The sidebar's Favourites and Recent sections. Both lists live in the host,
 * so they survive a restart and match in every window; this view fetches them
 * again whenever pages, tasks or the lists change elsewhere.
 */
export function createShortcuts({
  root,
  api,
  open,
  localTitle = () => undefined,
  onError,
}: ShortcutsOptions): ShortcutsView {
  let lists: Shortcuts = { favourites: [], recent: [] };
  let current: ShortcutTarget | undefined;
  /** Counts requests, so an older answer never replaces a newer one. */
  let requested = 0;
  let applied = 0;
  const buttons = new Set<{ kind: ShortcutKind; sync(): void }>();
  /**
   * Stars and unstars sent and not answered yet, by item, with the request
   * that sent them. They win over any answer to an earlier request.
   */
  const pending = new Map<string, { starred: boolean; ticket: number }>();
  const keyOf = (target: ShortcutTarget) => `${target.kind}:${target.id}`;

  const favourites = section('Favourites', 'shortcuts-favourites');
  const recent = section('Recent', 'shortcuts-recent');
  root.replaceChildren(favourites.element, recent.element);
  // Outside `root`, which hides itself when both lists are empty.
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  root.after(announcer);

  async function request(
    call: () => Promise<Shortcuts>,
    { before }: { before?: () => void } = {},
  ): Promise<void> {
    const ticket = ++requested;
    const result = await call();
    before?.();
    if (ticket < applied) {
      render();
      return;
    }
    applied = ticket;
    lists = result;
    render();
  }

  /** Favourites as the host last said, less the ones being unstarred. */
  function shownFavourites(): Shortcut[] {
    return lists.favourites.filter(
      (item) => pending.get(keyOf(item))?.starred !== false,
    );
  }

  function render(): void {
    const starred = shownFavourites();
    favourites.fill(starred, true);
    recent.fill(lists.recent, false);
    root.hidden = starred.length + lists.recent.length === 0;
    for (const button of buttons) button.sync();
  }

  function section(name: string, id: string) {
    const element = document.createElement('section');
    element.className = 'shortcuts-section';
    element.setAttribute('aria-labelledby', id);
    const heading = document.createElement('h2');
    heading.id = id;
    heading.textContent = name;
    const list = document.createElement('ul');
    element.append(heading, list);
    return {
      element,
      fill(items: readonly Shortcut[], starred: boolean) {
        const hadFocus = list.contains(document.activeElement)
          ? (document.activeElement as HTMLElement).dataset.focusKey
          : undefined;
        list.replaceChildren(...items.map((item) => entry(item, starred)));
        element.hidden = items.length === 0;
        if (hadFocus) {
          // The item itself, else a neighbour, else the page tree.
          const again =
            list.querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(hadFocus)}"]`,
            ) ??
            list.querySelector<HTMLElement>('button') ??
            root.querySelector<HTMLElement>('section:not([hidden]) button') ??
            document.querySelector<HTMLElement>(
              '#page-tree [tabindex="0"], #page-tree [role="treeitem"]',
            );
          again?.focus();
        }
      },
    };
  }

  function entry(item: Shortcut, starred: boolean): HTMLLIElement {
    const target = { kind: item.kind, id: item.id };
    const title = localTitle(target) ?? item.title;
    const li = document.createElement('li');
    li.className = 'shortcut';
    li.dataset.kind = item.kind;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shortcut-open';
    button.dataset.focusKey = `${item.kind}:${item.id}:open`;
    if (same(current, target)) button.setAttribute('aria-current', 'page');
    if (item.key) {
      const key = document.createElement('span');
      key.className = 'task-key';
      key.textContent = item.key;
      button.append(key, ' ');
    }
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = title || 'Untitled';
    button.append(label);
    button.addEventListener('click', () => open(target));
    li.append(button);
    if (starred) {
      const unstar = document.createElement('button');
      unstar.type = 'button';
      unstar.className = 'icon';
      unstar.dataset.focusKey = `${item.kind}:${item.id}:unstar`;
      unstar.textContent = '★';
      const name = item.key ? `${item.key} ${title}` : title || 'Untitled';
      unstar.title = 'Remove from favourites';
      unstar.setAttribute('aria-label', `Remove ${name} from favourites`);
      unstar.addEventListener('click', () => {
        announcer.textContent = `Removed ${name} from favourites`;
        void toggle(target);
      });
      li.append(unstar);
    }
    return li;
  }

  function isStarred(target: ShortcutTarget): boolean {
    const waiting = pending.get(keyOf(target));
    if (waiting) return waiting.starred;
    return lists.favourites.some((item) => same(item, target));
  }

  async function toggle(target: ShortcutTarget): Promise<void> {
    const starred = !isStarred(target);
    const key = keyOf(target);
    // Show the change at once; it holds until the host answers this call.
    const ticket = requested + 1;
    pending.set(key, { starred, ticket });
    render();
    const settle = () => {
      if (pending.get(key)?.ticket === ticket) pending.delete(key);
    };
    try {
      await request(() => api.call('shortcuts.star', { ...target, starred }), {
        before: settle,
      });
    } catch (error) {
      settle();
      render();
      announcer.textContent = starred
        ? 'Could not add to favourites'
        : 'Could not remove from favourites';
      onError(error);
      void refresh().catch(() => undefined);
    }
  }

  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Renames, moves and deletes come in bursts; one list is enough. */
  function changed(): void {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh().catch(() => undefined), 100);
  }
  api.onHostEvent((event) => {
    if (
      event.event === 'shortcuts.changed' ||
      event.event === 'pages.changed' ||
      event.event === 'tasks.changed'
    ) {
      changed();
    }
  });

  function refresh(): Promise<void> {
    return request(() => api.call('shortcuts.list'));
  }

  return {
    refresh,
    render,
    changed,
    opened(target) {
      // Recent is a convenience: a host that is away must not raise errors.
      void request(() => api.call('shortcuts.opened', target)).catch(
        () => undefined,
      );
    },
    setCurrent(target) {
      current = target;
      render();
    },
    isStarred,
    toggle,
    starButton(kind) {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'star';
      element.hidden = true;
      let id: string | undefined;
      const sync = () => {
        const on = id !== undefined && isStarred({ kind, id });
        element.textContent = on ? '★' : '☆';
        element.setAttribute('aria-pressed', String(on));
      };
      const label = kind === 'page' ? 'Favourite page' : 'Favourite task';
      element.setAttribute('aria-label', label);
      element.title = label;
      element.addEventListener('click', () => {
        if (id) void toggle({ kind, id });
      });
      buttons.add({ kind, sync });
      sync();
      return {
        element,
        show(next) {
          id = next;
          element.hidden = next === undefined;
          sync();
        },
      };
    },
  };
}
