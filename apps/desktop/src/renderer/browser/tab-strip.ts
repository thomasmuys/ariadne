import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { attachTabDrag } from './tab-drag.ts';
import { pinnedMark, tabLabel } from './tab-display.ts';
import { icon, setIcon } from '../icons.ts';

export interface TabStripOptions {
  /** The `role="tablist"` element. */
  root: HTMLElement;
  /** The id of the page area the tabs control. */
  panelId: string;
  select(id: string): void;
  pick(id: string, range: boolean): void;
  close(id: string): void;
  /** Moves a dropped tab before or `after` tab `over`. */
  move(id: string, over: string, after: boolean): void;
  /**
   * Opens a tab's right-click menu: at the pointer, or at `at` (window
   * coordinates) when a key opened it.
   */
  menu(id: string, at?: { x: number; y: number }): void;
  /** Turns a tab's sound off or on. */
  mute(id: string, muted: boolean): void;
}

interface TabItem {
  item: HTMLElement;
  tab: HTMLButtonElement;
  /** In the tab while an agent's: says so, so the user can find and watch it. */
  agent: HTMLElement;
  /** In the tab while there are profiles to tell apart: the tab's. */
  profile: HTMLElement;
  label: HTMLElement;
  /** Shown while the tab plays sound or is muted: pressing it turns it off or on. */
  sound: HTMLButtonElement;
  close: HTMLButtonElement;
  /** As last drawn: a pinned tab is small and has no close button. */
  pinned: boolean;
  /** As last drawn: what pressing `sound` changes. */
  muted: boolean;
}

/**
 * The row of tabs. Items are kept per tab and changed in place, so a title
 * that changes while a page loads never replaces the button being pressed.
 * Left and Right move between tabs. A tab can be dragged along the row,
 * and right-click, the menu key or Shift+F10 open its menu (pin, close).
 * While a tab is dragged, redraws wait, so the row under it stays.
 */
export function createTabStrip(options: TabStripOptions): {
  /** Draws the tabs; `profileOf` names a tab's profile, if it shows one. */
  render(
    state: BrowserState,
    profileOf: (tab: BrowserTab) => string | undefined,
  ): void;
} {
  const { root } = options;
  root.setAttribute('aria-multiselectable', 'true');
  const items = new Map<string, TabItem>();
  let order: string[] = [];
  /** A redraw held back while a tab is dragged. */
  let held: Parameters<typeof render> | undefined;
  const drag = attachTabDrag({
    root,
    tabs: () =>
      order.map((id) => ({ id, pinned: items.get(id)?.pinned ?? false })),
    move: (id, over, after) => options.move(id, over, after),
    ended: () => {
      if (held) render(...held);
    },
  });

  /** Opens a tab's menu under it, as the menu key or Shift+F10 asks. */
  function openMenuByKey(id: string): void {
    const box = items.get(id)?.item.getBoundingClientRect();
    if (box) options.menu(id, { x: box.left, y: box.bottom });
  }

  function onKey(event: KeyboardEvent, id: string): void {
    if (event.key === 'F10' && event.shiftKey) {
      event.preventDefault();
      openMenuByKey(id);
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    if (command && event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) options.pick(id, false);
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = order.indexOf(id);
    const next = event.shiftKey
      ? order[at + step]
      : order[(at + step + order.length) % order.length];
    if (next === undefined) return;
    items.get(next)?.tab.focus();
    if (event.shiftKey) options.pick(next, true);
    else if (!command) options.select(next);
  }

  function render(
    state: BrowserState,
    profileOf: (tab: BrowserTab) => string | undefined,
  ): void {
    if (drag.active) {
      held = [state, profileOf];
      return;
    }
    held = undefined;
    const ids = state.tabs.map((tab) => tab.id);
    for (const [id, { item }] of items) {
      if (!ids.includes(id)) {
        item.remove();
        items.delete(id);
      }
    }
    for (const tab of state.tabs) {
      let entry = items.get(tab.id);
      if (!entry) {
        entry = makeItem(tab.id, options, {
          key: (event) => onKey(event, tab.id),
          pinned: () => items.get(tab.id)?.pinned ?? false,
          muted: () => items.get(tab.id)?.muted ?? false,
          menuByKey: () => openMenuByKey(tab.id),
        });
        items.set(tab.id, entry);
      }
      const active = tab.id === state.activeId;
      entry.tab.setAttribute(
        'aria-selected',
        String(active || !!state.selected?.includes(tab.id)),
      );
      drawItem(entry, tab, active, profileOf(tab));
    }
    // Moving a node ends a press on it: only reorder when the order changed.
    if (ids.join() !== order.join()) {
      // Taking a node out drops its focus: give it back to the moved tab.
      const focused = [...items.values()].find(
        (entry) => entry.tab === document.activeElement,
      );
      root.append(...ids.map((id) => items.get(id)!.item));
      order = ids;
      if (focused && document.activeElement !== focused.tab) {
        focused.tab.focus();
      }
    }
  }

  return { render };
}

/** What a tab's item asks of the row it is in. */
interface ItemParts {
  key(event: KeyboardEvent): void;
  /** Whether the tab is pinned, as last drawn. */
  pinned(): boolean;
  /** Whether the tab is muted, as last drawn. */
  muted(): boolean;
  /** Opens the tab's menu under it. */
  menuByKey(): void;
}

/** A tab's item: its title button, its sound button, then its close button. */
function makeItem(
  id: string,
  options: TabStripOptions,
  parts: ItemParts,
): TabItem {
  const item = document.createElement('div');
  item.className = 'browser-tab';
  item.dataset.id = id;
  item.draggable = true;
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.className = 'browser-tab-title';
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', options.panelId);
  const agent = document.createElement('span');
  agent.className = 'browser-tab-agent';
  agent.textContent = 'Agent';
  const profile = document.createElement('span');
  profile.className = 'browser-tab-profile';
  const label = document.createElement('span');
  label.className = 'browser-tab-label';
  tab.append(label);
  tab.addEventListener('click', (event) => {
    if (event.shiftKey || event.ctrlKey || event.metaKey)
      options.pick(id, event.shiftKey);
    else options.select(id);
  });
  tab.addEventListener('keydown', parts.key);
  // A middle click closes, as in other browsers, but not a pinned tab.
  tab.addEventListener('auxclick', (event) => {
    if (event.button === 1 && !parts.pinned()) options.close(id);
  });
  item.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // The keyboard's menu key fires this too, with no pointer (detail 0).
    if (event.detail === 0) parts.menuByKey();
    else options.menu(id);
  });
  // Off the Tab order like Close: the tab's menu mutes from the keyboard.
  const sound = document.createElement('button');
  sound.type = 'button';
  sound.className = 'icon small browser-tab-sound';
  sound.tabIndex = -1;
  sound.hidden = true;
  sound.addEventListener('click', () => options.mute(id, !parts.muted()));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon small';
  close.tabIndex = -1;
  close.append(icon('close'));
  close.addEventListener('click', () => options.close(id));
  item.append(tab, sound, close);
  const entry = { item, tab, agent, profile, label, sound, close };
  return { ...entry, pinned: false, muted: false };
}

/** What a tab's sound button and tooltip say: playing, muted, or nothing. */
function showSound(entry: TabItem, tab: BrowserTab, label: string): string {
  entry.muted = tab.muted;
  const shown = tab.audible || tab.muted;
  if (!shown && document.activeElement === entry.sound) entry.tab.focus();
  entry.sound.hidden = !shown;
  entry.item.classList.toggle('sounding', shown);
  if (!shown) return '';
  if (tab.muted) setIcon(entry.sound, 'muted', `Unmute tab, ${label}`);
  else setIcon(entry.sound, 'sound', `Mute tab, ${label}`);
  return tab.muted ? 'Muted' : 'Playing sound';
}

/** Shows the tab's profile before its title, or none. */
function showProfile(entry: TabItem, profile: string | undefined): void {
  if (profile === undefined) {
    entry.profile.remove();
    return;
  }
  if (entry.profile.textContent !== profile) {
    entry.profile.textContent = profile;
  }
  if (!entry.profile.isConnected) entry.label.before(entry.profile);
}

/** What a sleeping tab's tooltip and description say. */
const ASLEEP = 'Asleep to save memory: loads again when shown';

/** Draws a tab's item in place: its words, marks and state. */
function drawItem(
  entry: TabItem,
  tab: BrowserTab,
  active: boolean,
  profile: string | undefined,
): void {
  const label = tabLabel(tab);
  const shown = tab.pinned ? pinnedMark(tab) : label;
  if (entry.label.textContent !== shown) entry.label.textContent = shown;
  entry.pinned = tab.pinned;
  entry.item.classList.toggle('pinned', tab.pinned);
  entry.item.classList.toggle('asleep', tab.asleep);
  entry.close.hidden = tab.pinned;
  if (tab.byAgent !== entry.agent.isConnected) {
    if (tab.byAgent) entry.tab.prepend(entry.agent);
    else entry.agent.remove();
  }
  showProfile(entry, profile);
  const sound = showSound(entry, tab, label);
  // A pinned tab shows one letter: its name says the rest.
  if (tab.pinned) {
    const name = [label, profile && `${profile} profile`, 'pinned'];
    entry.tab.setAttribute('aria-label', name.filter(Boolean).join(', '));
  } else entry.tab.removeAttribute('aria-label');
  entry.tab.title = [
    tab.byAgent ? `Opened by an agent: ${label}` : label,
    tab.pinned && 'Pinned',
    sound,
    tab.asleep && ASLEEP,
    profile && `${profile} profile`,
    tab.url,
  ]
    .filter(Boolean)
    .join('\n');
  entry.tab.setAttribute('aria-current', String(active));
  entry.tab.tabIndex = active ? 0 : -1;
  entry.tab.setAttribute('aria-busy', String(tab.loading));
  const described = [sound, tab.asleep && ASLEEP].filter(Boolean).join('. ');
  if (described) entry.tab.setAttribute('aria-description', described);
  else entry.tab.removeAttribute('aria-description');
  entry.close.setAttribute('aria-label', `Close tab, ${label}`);
  entry.close.title = `Close tab, ${label}`;
}
