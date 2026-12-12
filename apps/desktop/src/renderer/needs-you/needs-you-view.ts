import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { MainAreaView } from '../main-view.ts';
import type { ShowNotice } from '../notice.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { didAction } from '../tips/actions.ts';
import { createItemActions } from './parts/item-actions.ts';
import { createItemPane, type ItemPane } from './parts/item-pane.ts';
import { createLayout, type NeedsYouLayout } from './parts/layout.ts';
import { createListPane, type ListPane } from './parts/list-pane.ts';
import { createSelection, narrow, type Selection } from './parts/selection.ts';
import { listenForKeys, type NeedsYouKey } from './state/keys.ts';
import { itemKeys, listRows } from './state/rows.ts';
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

/** What J, K, A, D, O, E and Escape do. */
function keyHandlers(
  pane: ItemPane,
  selection: Selection,
): Omit<Record<NeedsYouKey, () => boolean>, 'unread'> {
  return {
    next: () => selection.step(1),
    previous: () => selection.step(-1),
    allow: () => pane.allow(),
    deny: () => pane.deny(),
    open: () => pane.open(),
    done: () => pane.done(),
    back: () => selection.back(),
  };
}

/** The view's parts, for `draw`. */
interface Parts {
  layout: NeedsYouLayout;
  list: ListPane;
  pane: ItemPane;
  selection: Selection;
  waiting: WaitingList;
}

/** Draws the list, the chosen item and the view's states. */
function draw(
  { layout, list, pane, selection, waiting }: Parts,
  at: Date,
  connected: boolean,
  busy: boolean,
): void {
  const items = waiting.shown(at);
  selection.keepIn(items.map((item) => item.key));
  const empty = waiting.loaded && items.length === 0;
  layout.loading.hidden = waiting.loaded;
  layout.empty.show(empty);
  layout.columns.hidden = empty;
  list.element.hidden = !waiting.loaded;
  list.show(listRows(items), selection.key, at);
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
  /** An item was answered or done here. */
  leave(key: string): void;
  /** The items listed, top to bottom. */
  keys(): string[];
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
  const list = createListPane({
    projectOf,
    choose: (key) => {
      didAction('needs-you-row-clicked');
      // A narrow window swaps the list for the item: the keyboard follows.
      // A wide one keeps it on the row, whose redraw would otherwise drop it.
      selection.choose(key, narrow() ? 'pane' : 'row');
    },
  });
  const actions = createItemActions({
    api,
    changed: hooks.render,
    left: hooks.leave,
    stale: hooks.load,
    showNotice: options.showNotice,
    onError: options.onError,
  });
  const pane = createItemPane({
    api,
    projectName: (id) => projectOf(id)?.name,
    openRun: options.openRun,
    ...actions,
    back: () => selection.showList(),
  });
  const layout = createLayout({
    root,
    orderChanged: hooks.load,
    markAllRead() {
      if (!hooks.connected()) return;
      waiting.markAllRead(now());
      hooks.render();
    },
    retry: hooks.load,
    openRuns: options.openRuns,
    list: list.element,
    pane: pane.element,
  });
  const selection = createSelection({
    root,
    list,
    pane,
    title: layout.title,
    emptyButton: () => layout.empty.button,
    keys: hooks.keys,
    markRead: (key) => hooks.connected() && waiting.markRead([key], true),
    render: hooks.render,
  });
  return { waiting, list, pane, layout, selection, actions };
}

/**
 * Needs you (epic #898, layout A): everything that waits on the user across
 * all projects, in groups, beside the chosen item, which is answered in
 * place. Offline it keeps the last list, read-only.
 */
export function createNeedsYouView(options: NeedsYouViewOptions): NeedsYouView {
  const { root } = options;
  const now = options.now ?? (() => new Date());
  let visible = false;
  let connected = false;
  let ticker: ReturnType<typeof setInterval> | undefined;
  const parts = mountParts(options, {
    visible: () => visible,
    connected: () => connected,
    render: () => render(),
    load: () => load(),
    leave: (key) => leave(key),
    keys: () => keysShown(),
  });
  const { waiting, list, pane, layout, selection, actions } = parts;
  const guard = holdWhilePressed(root, render);
  const keysShown = () => itemKeys(listRows(waiting.shown(now())));

  function render(): void {
    if (guard.held()) return;
    draw(
      { layout, list, pane, selection, waiting },
      now(),
      connected,
      actions.busy,
    );
  }

  function load(): void {
    if (!visible || !connected) return;
    const before = keysShown();
    waiting.load(layout.order, () => {
      selection.moveOn(before);
      render();
    });
  }

  /** Takes `key` out of the list at once, after an answer or Done here. */
  function leave(key: string): void {
    const before = keysShown();
    waiting.leave(key);
    if (selection.key === key) selection.moveOn(before);
    else render();
    load();
  }

  listenForKeys(root, () => list.hasFocus(), {
    ...keyHandlers(pane, selection),
    unread() {
      const key = selection.key;
      if (key === undefined || !connected || !waiting.toggleRead(key, now()))
        return false;
      render();
      return true;
    },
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
      if (visible) render();
    },
    changed: load,
  };
}
