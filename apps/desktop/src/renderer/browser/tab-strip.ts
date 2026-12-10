import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { tabLabel } from './tab-display.ts';

export interface TabStripOptions {
  /** The `role="tablist"` element. */
  root: HTMLElement;
  /** The id of the page area the tabs control. */
  panelId: string;
  select(id: string): void;
  close(id: string): void;
}

interface TabItem {
  item: HTMLElement;
  tab: HTMLButtonElement;
  /** In the tab while an agent's: says so, so the user can find and watch it. */
  agent: HTMLElement;
  /** In the tab while there are profiles to tell apart: the tab's. */
  profile: HTMLElement;
  label: HTMLElement;
  close: HTMLButtonElement;
}

/**
 * The row of tabs. Items are kept per tab and changed in place, so a title
 * that changes while a page loads never replaces the button being pressed.
 * Left and Right move between tabs.
 */
export function createTabStrip(options: TabStripOptions): {
  /** Draws the tabs; `profileOf` names a tab's profile, if it shows one. */
  render(
    state: BrowserState,
    profileOf: (tab: BrowserTab) => string | undefined,
  ): void;
} {
  const { root } = options;
  const items = new Map<string, TabItem>();
  let order: string[] = [];

  function makeItem(id: string): TabItem {
    const item = document.createElement('div');
    item.className = 'browser-tab';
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
    tab.addEventListener('click', () => options.select(id));
    tab.addEventListener('keydown', (event) => moveFocus(event, id));
    // A middle click closes, as in other browsers.
    tab.addEventListener('auxclick', (event) => {
      if (event.button === 1) options.close(id);
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon small';
    close.tabIndex = -1;
    close.textContent = '×';
    close.addEventListener('click', () => options.close(id));
    item.append(tab, close);
    return { item, tab, agent, profile, label, close };
  }

  function moveFocus(event: KeyboardEvent, id: string): void {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = order.indexOf(id);
    const next = order[(at + step + order.length) % order.length];
    if (next === undefined) return;
    items.get(next)?.tab.focus();
    options.select(next);
  }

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

  function render(
    state: BrowserState,
    profileOf: (tab: BrowserTab) => string | undefined,
  ): void {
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
        entry = makeItem(tab.id);
        items.set(tab.id, entry);
      }
      const label = tabLabel(tab);
      const active = tab.id === state.activeId;
      if (entry.label.textContent !== label) entry.label.textContent = label;
      if (tab.byAgent !== entry.agent.isConnected) {
        if (tab.byAgent) entry.tab.prepend(entry.agent);
        else entry.agent.remove();
      }
      const profile = profileOf(tab);
      showProfile(entry, profile);
      entry.tab.title = [
        tab.byAgent ? `Opened by an agent: ${label}` : label,
        profile && `${profile} profile`,
        tab.url,
      ]
        .filter(Boolean)
        .join('\n');
      entry.tab.setAttribute('aria-selected', String(active));
      entry.tab.tabIndex = active ? 0 : -1;
      entry.tab.setAttribute('aria-busy', String(tab.loading));
      entry.close.setAttribute('aria-label', `Close tab, ${label}`);
      entry.close.title = `Close tab, ${label}`;
    }
    // Moving a node ends a press on it: only reorder when the order changed.
    if (ids.join() !== order.join()) {
      root.append(...ids.map((id) => items.get(id)!.item));
      order = ids;
    }
  }

  return { render };
}
