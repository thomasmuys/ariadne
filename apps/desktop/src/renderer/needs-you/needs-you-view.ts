import type { NeedsYouItem, Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { MainAreaView } from '../main-view.ts';
import type { ShowNotice } from '../notice.ts';
import { plural } from '../plural.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { didAction } from '../tips/actions.ts';
import { createFilterBar, type FilterBar } from './parts/filter-bar.ts';
import { createItemActions } from './parts/item-actions.ts';
import { createItemPane, type ItemPane } from './parts/item-pane.ts';
import { createLayout, type NeedsYouLayout } from './parts/layout.ts';
import { createListPane, type ListPane } from './parts/list-pane.ts';
import { createPicks, type Picks } from './parts/picks.ts';
import { createSelection, narrow, type Selection } from './parts/selection.ts';
import { filterItems } from './state/filters.ts';
import { listenForKeys, type NeedsYouKey } from './state/keys.ts';
import { itemKeys, listRows, nextAfter } from './state/rows.ts';
import { createWaitingList, type WaitingList } from './state/waiting-list.ts';

/** How often the waits' ages move on while the view shows. */
const TICK_MS = 60_000;

export interface NeedsYouViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** The projects, archived ones too, for names and tiles. */
  projects(): readonly Project[];
  openRun(id: string): void;
  openRuns(): void;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  now?: () => Date;
}

export interface NeedsYouView extends MainAreaView<never> {
  show(): void;
  setConnected(connected: boolean): void;
  /** Loads again: what waits changed. */
  changed(): void;
}

/** What J, K, A, D, O, X, Ctrl+A and Escape do; E and U are the view's. */
function keyHandlers({
  pane,
  selection,
  list,
  picks,
}: Pick<Parts, 'pane' | 'selection' | 'list' | 'picks'>): Omit<
  Record<NeedsYouKey, () => boolean>,
  'unread' | 'done'
> {
  return {
    next: () => selection.step(1),
    previous: () => selection.step(-1),
    allow: () => pane.allow(),
    deny: () => pane.deny(),
    open: () => pane.open(),
    pick() {
      const key = list.focusedKey() ?? selection.key;
      if (key === undefined) return false;
      picks.toggle(key);
      return true;
    },
    pickAll: () => picks.all(),
    back: () => picks.clear() || selection.back(),
  };
}

/** The view's parts, for `draw`. */
interface Parts {
  layout: NeedsYouLayout;
  list: ListPane;
  pane: ItemPane;
  selection: Selection;
  waiting: WaitingList;
  filters: FilterBar;
  picks: Picks;
}

/** What waits now and passes the filters, in the list's order. */
function shownItems(
  { waiting, filters }: Pick<Parts, 'waiting' | 'filters'>,
  at: Date,
): NeedsYouItem[] {
  return filterItems(waiting.shown(at), filters.filters);
}

/** Says how much the filters hide when they hide everything. */
function hiddenWords(count: number): string {
  return `Nothing matches these filters. ${plural(count, 'item')} that ${count === 1 ? 'waits' : 'wait'} on you ${count === 1 ? 'is' : 'are'} hidden.`;
}

/** Draws the list, the chosen item and the view's states. */
function draw(parts: Parts, at: Date, connected: boolean, busy: boolean): void {
  const { layout, list, pane, selection, waiting, picks } = parts;
  const waits = waiting.shown(at).length;
  const items = shownItems(parts, at);
  selection.keepIn(items.map((item) => item.key));
  const empty = waiting.loaded && waits === 0;
  const hidden = waiting.loaded && waits > 0 && items.length === 0;
  layout.loading.hidden = waiting.loaded;
  layout.empty.show(empty);
  layout.filteredEmpty.show(hidden);
  if (hidden) layout.filteredEmpty.say(hiddenWords(waits));
  layout.columns.hidden = empty || hidden;
  list.element.hidden = !waiting.loaded;
  picks.draw(
    items.filter((item) => picks.has(item.key)),
    connected && !busy,
  );
  list.show(listRows(items), selection.key, picks.keys, at);
  pane.setCount(items.length);
  pane.show(
    items.find((item) => item.key === selection.key),
    at,
  );
  pane.setEnabled(connected && !busy);
  layout.markAll.disabled = !connected || items.every((item) => item.read);
  layout.showStatus(connected, waiting.error);
}

/** What the view's parts call back into it for. */
interface PartHooks {
  visible(): boolean;
  connected(): boolean;
  render(): void;
  load(): void;
  /** Items were answered or done here. */
  leave(keys: readonly string[]): void;
  /** Undo brought items marked done back. */
  back(keys: readonly string[]): void;
  /** The items listed, top to bottom. */
  keys(): string[];
  /** The items selected for the bar, as listed. */
  picked(): NeedsYouItem[];
}

/**
 * Marks `items` read, or unread when all are read already, and says so.
 * False when there is nothing to mark or the host is away.
 */
function toggleRead(
  items: readonly NeedsYouItem[],
  {
    waiting,
    announce,
    hooks,
  }: {
    waiting: WaitingList;
    announce(text: string): void;
    hooks: Pick<PartHooks, 'connected' | 'render'>;
  },
): boolean {
  if (items.length === 0 || !hooks.connected()) return false;
  const read = items.some((item) => !item.read);
  waiting.markRead(
    items.map((item) => item.key),
    read,
  );
  announce(
    `${plural(items.length, 'item')} marked ${read ? 'read' : 'unread'}.`,
  );
  hooks.render();
  return true;
}

/** Makes the view's parts and wires them to each other. */
function mountParts(options: NeedsYouViewOptions, hooks: PartHooks) {
  const { root, api } = options;
  const now = options.now ?? (() => new Date());
  const waiting = createWaitingList({
    api,
    isOpen: hooks.visible,
    onError: options.onError,
  });
  const projectOf = (id: string | null) =>
    id === null ? undefined : options.projects().find((p) => p.id === id);
  const actions = createItemActions({
    api,
    changed: hooks.render,
    left: hooks.leave,
    back: hooks.back,
    stale: hooks.load,
    showNotice: options.showNotice,
    onError: options.onError,
  });
  const announce = (text: string) => layout.announce(text);
  const togglePicked = () =>
    toggleRead(hooks.picked(), { waiting, announce, hooks });
  const picks = createPicks({
    order: hooks.keys,
    changed: hooks.render,
    markDone: () => actions.markDone(hooks.picked()),
    toggleRead: togglePicked,
    announce,
  });
  const list = createListPane({
    projectOf,
    choose: (key) => {
      didAction('needs-you-row-clicked');
      // A narrow window swaps the list for the item: the keyboard follows.
      // A wide one keeps it on the row, whose redraw would otherwise drop it.
      selection.choose(key, narrow() ? 'pane' : 'row');
    },
    pick: (key, keys) => {
      picks.click(key, keys);
      // The click kept focus where it was: bring it to the row, so the
      // keys (E, U, Escape) act on the selection.
      list.focusRow(key);
    },
  });
  const pane = createItemPane({
    api,
    projectName: (id) => projectOf(id)?.name,
    openRun: options.openRun,
    ...actions,
    markDone: (item) => {
      didAction('needs-you-marked-done');
      actions.markDone([item]);
    },
    back: () => selection.showList(),
  });
  const filters = createFilterBar({
    projects: options.projects,
    changed: hooks.render,
  });
  const layout = createLayout({
    root,
    orderChanged: hooks.load,
    markAllRead() {
      if (!hooks.connected()) return;
      waiting.markAllRead(shownItems({ waiting, filters }, now()));
      hooks.render();
    },
    retry: hooks.load,
    openRuns: options.openRuns,
    clearFilters() {
      filters.clear();
      selection.focus();
    },
    filters: filters.element,
    pickBar: picks.bar,
    list: list.element,
    pane: pane.element,
  });
  const selection = createSelection({
    root,
    list,
    pane,
    title: layout.title,
    emptyButton: () =>
      [layout.empty, layout.filteredEmpty].find(
        (state) => !state.element.hidden,
      )?.button,
    keys: hooks.keys,
    markRead: (key) => hooks.connected() && waiting.markRead([key], true),
    render: hooks.render,
  });
  return {
    waiting,
    list,
    pane,
    layout,
    selection,
    actions,
    filters,
    picks,
    togglePicked,
  };
}

/** E and U: on the items selected for the bar, else on the item shown. */
function itemKeyHandlers(
  parts: ReturnType<typeof mountParts>,
  hooks: Pick<PartHooks, 'connected' | 'render' | 'picked'> & { now(): Date },
): Pick<Record<NeedsYouKey, () => boolean>, 'unread' | 'done'> {
  const { pane, picks, waiting, selection, actions } = parts;
  return {
    done() {
      if (picks.keys.size === 0) return pane.done();
      if (actions.busy || !hooks.connected()) return false;
      actions.markDone(hooks.picked());
      return true;
    },
    unread() {
      if (picks.keys.size > 0) return parts.togglePicked();
      const key = selection.key;
      if (
        key === undefined ||
        !hooks.connected() ||
        !waiting.toggleRead(key, hooks.now())
      )
        return false;
      hooks.render();
      return true;
    },
  };
}

/**
 * Needs you (epic #898, layout A): everything that waits on the user across
 * all projects, in groups, beside the chosen item, which is answered in
 * place. Filters narrow it by project, kind and agent, and several items can
 * be selected to mark them done, read or unread at once. Offline it keeps
 * the last list, read-only.
 */
export function createNeedsYouView(options: NeedsYouViewOptions): NeedsYouView {
  const { root } = options;
  const now = options.now ?? (() => new Date());
  let visible = false;
  let connected = false;
  let ticker: ReturnType<typeof setInterval> | undefined;
  const hooks: PartHooks = {
    visible: () => visible,
    connected: () => connected,
    render: () => render(),
    load: () => load(),
    leave: (keys) => leave(keys),
    back: (keys) => {
      waiting.restore(keys);
      render();
      load();
    },
    keys: () => keysShown(),
    picked: () =>
      shownItems(parts, now()).filter((item) => picks.has(item.key)),
  };
  const parts = mountParts(options, hooks);
  const { waiting, list, pane, layout, selection, actions, picks } = parts;
  const guard = holdWhilePressed(root, render);
  const keysShown = () => itemKeys(listRows(shownItems(parts, now())));

  function render(): void {
    if (guard.held()) return;
    const barFocused = picks.bar.contains(document.activeElement);
    draw(parts, now(), connected, actions.busy);
    // The bar went with the items it acted on: back to the list.
    if (barFocused && picks.bar.hidden) selection.focus();
  }

  function load(): void {
    if (!visible || !connected) return;
    const before = keysShown();
    waiting.load(layout.order, () => {
      selection.moveOn(before);
      render();
    });
  }

  /** Takes `keys` out of the list at once, after an answer or Done here. */
  function leave(keys: readonly string[]): void {
    const before = keysShown();
    const focused = list.focusedKey();
    waiting.leave(keys);
    if (selection.key !== undefined && keys.includes(selection.key))
      selection.moveOn(before);
    else {
      render();
      // A selected row with the keyboard left: the next row takes it.
      if (focused !== undefined && keys.includes(focused)) {
        const next = nextAfter(before, focused, keysShown());
        if (next === undefined || !list.focusRow(next)) selection.focus();
      }
    }
    load();
  }

  listenForKeys(root, () => list.hasFocus(), {
    ...keyHandlers(parts),
    ...itemKeyHandlers(parts, { ...hooks, now }),
  });

  return {
    get visible() {
      return visible;
    },
    show() {
      visible = true;
      root.hidden = false;
      root.dataset.showing = 'list';
      ticker = setInterval(render, TICK_MS);
      render();
      load();
      selection.focus();
    },
    hide() {
      visible = false;
      root.hidden = true;
      clearInterval(ticker);
      waiting.drop();
      pane.cancel();
    },
    setConnected(value) {
      connected = value;
      if (visible) render();
      if (value) load();
    },
    dataChanged() {
      parts.filters.render();
      if (visible) render();
    },
    changed: load,
  };
}
