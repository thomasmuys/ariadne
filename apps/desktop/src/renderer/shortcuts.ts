import type {
  RecentItem,
  RecentTarget,
  ShortcutKind,
  Shortcuts,
  ShortcutTarget,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { prependIcon } from './page-icons/icon-label.ts';
import { latestAnswer, type Asked } from './latest-answer.ts';
import { icon } from './icons.ts';
import { subjectLine } from './mail/sender.ts';

export interface ShortcutsOptions {
  /** Where Favourites and Recent are drawn. */
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page, task, conversation, message or run the user picked. */
  open(target: RecentTarget): void;
  /** A title typed but not saved yet, shown over the stored one. */
  localTitle?(target: RecentTarget): string | undefined;
  /** A page's icon, shown before its title; empty for none. */
  pageIcon?(id: string): string;
  onError(error: unknown): void;
  /** Called with both lists as drawn, local titles included, on each draw. */
  onChange?(lists: Shortcuts): void;
}

/** A toggle that stars and unstars whatever it is pointed at. */
export interface StarButton {
  readonly element: HTMLButtonElement;
  /** Points the button at an item, or hides it when given none. */
  show(id: string | undefined): void;
}

export interface ShortcutsView {
  /** Fetches both lists again, for example after a reconnect. */
  refresh(): Promise<void>;
  /** Redraws with the latest local titles. */
  render(): void;
  /** Fetches the lists soon, after this window changed pages or tasks. */
  changed(): void;
  /** Records that the user opened a page, task, conversation, message or run. */
  opened(target: RecentTarget): void;
  /** Marks the open page, task, conversation, message or run in both lists. */
  setCurrent(target: RecentTarget | undefined): void;
  /** The item marked open now, if any. */
  current(): RecentTarget | undefined;
  /**
   * What a view that shows one message or run at a time tells Recent: it
   * records each one shown and marks it open, and as the view hides, marks
   * the page behind (`behind`) open again.
   */
  follow(kind: 'mail' | 'run', behind: () => string | undefined): ShownItems;
  /** Recent as last fetched, latest first, with titles typed but not saved. */
  recent(): RecentItem[];
  isStarred(target: ShortcutTarget): boolean;
  /** Stars an item that isn't starred yet, and unstars one that is. */
  toggle(target: ShortcutTarget): Promise<void>;
  /** A star toggle for one kind of item, kept in step with Favourites. */
  starButton(kind: ShortcutKind): StarButton;
}

/** Tells Recent what a view shows; see `ShortcutsView.follow`. */
export interface ShownItems {
  /** The view shows item `id`, or none. */
  shown(id: string | undefined): void;
  /** The view was hidden. */
  hidden(): void;
}

/**
 * How the lists mark a conversation, message or run before its title: with
 * the icon of the sidebar row that opens its view.
 */
const KIND_MARKS = {
  conversation: { icon: 'chat', name: 'conversation' },
  mail: { icon: 'mail', name: 'mail' },
  run: { icon: 'agents', name: 'agent run' },
} as const;

/** The title an item shows when it has none of its own. */
const untitled = (kind: RecentItem['kind']) =>
  kind === 'mail' ? subjectLine('') : 'Untitled';

/** Whether Favourites can hold the item: messages and runs only show in Recent. */
const canStar = (target: RecentTarget): target is ShortcutTarget =>
  target.kind !== 'mail' && target.kind !== 'run';

const same = (a: RecentTarget | undefined, b: RecentTarget) =>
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
  pageIcon = () => '',
  onError,
  onChange,
}: ShortcutsOptions): ShortcutsView {
  let lists: Shortcuts = { favourites: [], recent: [] };
  let current: RecentTarget | undefined;
  /** Requests: an older answer never replaces a newer one. */
  const requests = latestAnswer();
  /** The `order` of the request whose answer shows. */
  let applied = 0;
  const buttons = new Set<{ kind: ShortcutKind; sync(): void }>();
  /**
   * Stars and unstars sent and not answered yet, by item, with the request
   * that sent them. They win over any answer to an earlier request.
   */
  const pending = new Map<string, { starred: boolean; asked: Asked }>();
  const keyOf = (target: RecentTarget) => `${target.kind}:${target.id}`;

  const favourites = section('Favourites', 'shortcuts-favourites');
  const recent = section('Recent', 'shortcuts-recent');
  root.replaceChildren(favourites.element, recent.element);
  // Outside `root`, which hides itself when both lists are empty.
  const announcer = el('div', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  root.after(announcer);

  async function request(
    call: () => Promise<Shortcuts>,
    {
      before,
      asked = requests.ask(),
    }: { before?: () => void; asked?: Asked } = {},
  ): Promise<void> {
    const result = await call();
    before?.();
    if (asked.order < applied) {
      render();
      return;
    }
    applied = asked.order;
    lists = result;
    render();
  }

  /** An item with the title typed but not saved yet, if any. */
  const titled = <Item extends RecentItem>(item: Item): Item => ({
    ...item,
    title: localTitle(item) ?? item.title,
  });

  /** Favourites as the host last said, less the ones being unstarred. */
  function shownFavourites(): Shortcuts['favourites'] {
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
    onChange?.({
      favourites: starred.map(titled),
      recent: lists.recent.map(titled),
    });
  }

  function section(name: string, id: string) {
    const element = el('section', { className: 'shortcuts-section' });
    element.setAttribute('aria-labelledby', id);
    const heading = el('h2', { id, textContent: name });
    const list = el('ul');
    element.append(heading, list);
    return {
      element,
      fill(items: readonly RecentItem[], starred: boolean) {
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

  function entry(item: RecentItem, starred: boolean): HTMLLIElement {
    // The host gives each kind its own form of id.
    const target: RecentTarget = { kind: item.kind, id: item.id };
    const title = localTitle(target) ?? item.title;
    const li = el('li', { className: 'shortcut' });
    li.dataset.kind = item.kind;
    const button = el('button');
    button.type = 'button';
    button.className = 'shortcut-open';
    button.dataset.focusKey = `${item.kind}:${item.id}:open`;
    if (same(current, target)) button.setAttribute('aria-current', 'page');
    if (item.key) {
      const key = el('span');
      key.className = 'task-key';
      key.textContent = item.key;
      button.append(key, ' ');
    }
    const label = el('span');
    label.className = 'label';
    label.textContent = title || untitled(item.kind);
    if (item.kind === 'page') prependIcon(label, pageIcon(item.id));
    button.append(label);
    const mark =
      item.kind === 'page' || item.kind === 'task'
        ? undefined
        : KIND_MARKS[item.kind];
    if (mark) {
      // Marked before the title, and named for screen readers.
      const { icon: glyph, name } = mark;
      button.prepend(el('span', { className: 'item-kind' }, icon(glyph)));
      button.append(
        el('span', { className: 'visually-hidden', textContent: `, ${name}` }),
      );
      button.title = `Open ${name}`;
    }
    button.addEventListener('click', () => open(target));
    li.append(button);
    if (starred && canStar(target)) {
      const unstar = el('button', { type: 'button', className: 'icon' });
      unstar.dataset.focusKey = `${item.kind}:${item.id}:unstar`;
      unstar.append(icon('star', 'filled'));
      const name = item.key
        ? `${item.key} ${title}`
        : title || untitled(item.kind);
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

  function isStarred(target: RecentTarget): boolean {
    const waiting = pending.get(keyOf(target));
    if (waiting) return waiting.starred;
    return lists.favourites.some((item) => same(item, target));
  }

  async function toggle(target: ShortcutTarget): Promise<void> {
    const starred = !isStarred(target);
    const key = keyOf(target);
    // Show the change at once; it holds until the host answers this call.
    const asked = requests.ask();
    pending.set(key, { starred, asked });
    render();
    const settle = () => {
      if (pending.get(key)?.asked === asked) pending.delete(key);
    };
    try {
      await request(() => api.call('shortcuts.star', { ...target, starred }), {
        before: settle,
        asked,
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
  /** Whether either list shows this conversation or run under another title. */
  const retitled = (
    kind: 'conversation' | 'run',
    { id, title }: { id: string; title: string },
  ) =>
    [...lists.favourites, ...lists.recent].some(
      (item) => item.kind === kind && item.id === id && item.title !== title,
    );
  api.onHostEvent((event) => {
    if (
      event.event === 'shortcuts.changed' ||
      event.event === 'pages.changed' ||
      event.event === 'tasks.changed' ||
      event.event === 'conversations.deleted' ||
      // Sent on every reply too; only a new title matters here.
      (event.event === 'conversations.changed' &&
        retitled('conversation', event.data.conversation)) ||
      (event.event === 'runs.changed' && retitled('run', event.data.run)) ||
      // Sent on every check too; only a message gone from Recent matters.
      (event.event === 'mail.changed' &&
        lists.recent.some((item) => item.kind === 'mail'))
    ) {
      changed();
    }
  });

  function refresh(): Promise<void> {
    return request(() => api.call('shortcuts.list'));
  }

  function opened(target: RecentTarget): void {
    // Recent is a convenience: a host that is away must not raise errors.
    void request(() => api.call('shortcuts.opened', target)).catch(
      () => undefined,
    );
  }

  return {
    refresh,
    render,
    changed,
    opened,
    setCurrent(target) {
      current = target;
      render();
    },
    current: () => current,
    follow(kind, behind) {
      return {
        shown(id) {
          const target: RecentTarget | undefined =
            id === undefined ? undefined : { kind, id };
          if (target ? same(current, target) : current === undefined) return;
          current = target;
          render();
          if (target) opened(target);
        },
        hidden() {
          if (current?.kind !== kind) return;
          const page = behind();
          current = page ? { kind: 'page', id: page } : undefined;
          render();
        },
      };
    },
    recent: () => lists.recent.map(titled),
    isStarred,
    toggle,
    starButton(kind) {
      const element = el(
        'button',
        { type: 'button', className: 'star', hidden: true },
        icon('star'),
      );
      let id: string | undefined;
      const sync = () => {
        const on = id !== undefined && isStarred({ kind, id });
        element.setAttribute('aria-pressed', String(on));
      };
      const label = `Favourite ${kind}`;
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
