import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import type { BrowserTab, ViewBounds } from './browser-state.ts';
import { menuTemplate, pageMenu, type PageMenuAction } from './context-menu.ts';
import type { TabPage } from './tab-page.ts';

/** What `TabMenus` reads and changes of one window's tabs. */
export interface MenuTabs {
  tab(id: string): BrowserTab | undefined;
  /** The tab's page, if it has one, alive or not. */
  page(id: string): TabPage | undefined;
  activeId(): string | undefined;
  /** Where the page area is while the browser shows, else undefined. */
  shown(): { bounds: ViewBounds | undefined } | undefined;
  /** Shows a menu over the window, at the pointer or at `at`. */
  showMenu(
    template: MenuItemConstructorOptions[],
    at?: { x: number; y: number },
  ): void;
  copyText(text: string): void;
  savePdf(page: TabPage): void;
  /** Opens `url` in a new tab after tab `opener`. */
  openBeside(opener: string, url: string, background: boolean): void;
  /** Closes a tab as the user does, keeping it to reopen. */
  closeByUser(id: string): void;
  pin(id: string, pinned: boolean): void;
  /** Turns a tab's sound off or on. */
  mute(id: string, muted: boolean): void;
  /** Sends the tabs to the window. */
  sync(): void;
}

/** The right-click menus of one window's tabs and of their pages. */
export class TabMenus {
  readonly #tabs: MenuTabs;

  constructor(tabs: MenuTabs) {
    this.#tabs = tabs;
  }

  /** Shows the right-click menu for a spot in the shown tab's page. */
  page(id: string, params: ContextMenuParams): void {
    const tab = this.#tabs.tab(id);
    const shown = this.#tabs.shown();
    if (!shown || !tab || id !== this.#tabs.activeId()) return;
    const run = (action: PageMenuAction) => this.#run(id, tab.url, action);
    const template = menuTemplate(pageMenu(params, tab), run);
    // The menu key has no pointer: open where the page says, in its view.
    const { bounds } = shown;
    const byKey = params.menuSourceType === 'keyboard' && bounds;
    this.#tabs.showMenu(
      template,
      byKey ? { x: bounds.x + params.x, y: bounds.y + params.y } : undefined,
    );
  }

  /** Shows a tab's right-click menu: pin, mute or close it. */
  tab(id: string, at?: { x: number; y: number }): void {
    const tab = this.#tabs.tab(id);
    if (!this.#tabs.shown() || !tab) return;
    const template = tabMenu(tab, (action) => {
      if (action === 'close') this.#tabs.closeByUser(id);
      else if (action === 'mute' || action === 'unmute') {
        this.#tabs.mute(id, action === 'mute');
      } else this.#tabs.pin(id, action === 'pin');
      this.#tabs.sync();
    });
    this.#tabs.showMenu(template, at);
  }

  /**
   * Runs a right-click menu item, if its tab still shows the page it was
   * opened on (`url`) in the shown browser: the spot it names is gone otherwise.
   */
  #run(id: string, url: string, action: PageMenuAction): void {
    const page = this.#tabs.page(id);
    if (!this.#tabs.shown() || !page?.alive) return;
    if (this.#tabs.tab(id)?.url !== url) return;
    if (action.type === 'open-tab') {
      this.#tabs.openBeside(id, action.url, action.background);
    } else if (action.type === 'copy-text') this.#tabs.copyText(action.text);
    else if (action.type === 'save-pdf') this.#tabs.savePdf(page);
    else page.run(action);
    this.#tabs.sync();
  }
}

/** What a tab's right-click menu does. */
export type TabMenuAction = 'pin' | 'unpin' | 'mute' | 'unmute' | 'close';

/**
 * A tab's right-click menu: Pin tab or Unpin tab, Mute tab or Unmute tab,
 * then Close tab. An agent's tab can't be pinned: it would come back at
 * every start.
 */
export function tabMenu(
  tab: BrowserTab,
  run: (action: TabMenuAction) => void,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (tab.pinned) items.push({ label: 'Unpin tab', click: () => run('unpin') });
  else if (!tab.byAgent) {
    items.push({ label: 'Pin tab', click: () => run('pin') });
  }
  items.push(
    tab.muted
      ? { label: 'Unmute tab', click: () => run('unmute') }
      : { label: 'Mute tab', click: () => run('mute') },
  );
  items.push({ type: 'separator' });
  items.push({ label: 'Close tab', click: () => run('close') });
  return items;
}
