import type {
  BrowserWindow,
  ContextMenuParams,
  Event,
  MenuItemConstructorOptions,
  Input,
  WebContents,
  WebContentsView,
} from 'electron';
import { addressUrl, webUrl } from './address.ts';
import type {
  BrowserAction,
  BrowserState,
  BrowserTab,
  ClipMode,
  PageClip,
  ViewBounds,
} from './browser-state.ts';
import { withTimeout } from '../with-timeout.ts';
import { ClosedTabs } from './closed-tabs.ts';
import { menuTemplate, pageMenu, type PageMenuAction } from './context-menu.ts';
import {
  browserShortcut,
  isTabMove,
  isTabSwitch,
  isZoomKey,
  passWindowKey,
  TAB_MOVES,
  ZOOM_KEYS,
  type BrowserShortcut,
  type TabSwitch,
} from './shortcuts.ts';
import {
  PermissionPrompts,
  type PermissionRequest,
} from './permission-prompts.ts';
import { MAX_TABS, TabList } from './tab-list.ts';
import { TabPage } from './tab-page.ts';
import { tabMenu, TabPins, type PinStore } from './tab-pins.ts';
import { TabZoom } from './tab-zoom.ts';
import type { SiteZoom } from './zoom.ts';

/** How long after opening a window a page must wait to open another. */
const OPEN_INTERVAL_MS = 1000;
type TabStep = 'back' | 'forward' | 'reload' | 'stop';

export interface WindowTabsOptions {
  window: BrowserWindow;
  /** Makes a hidden view for one tab's page, in its profile's session. */
  createView(profile: string): WebContentsView;
  /** Sends the tabs to the window after every change. */
  send(state: BrowserState): void;
  /** Asks the window to put the cursor in its address bar. */
  focusAddress(): void;
  /** Asks the window to open its find bar (Ctrl+F). */
  openFind(): void;
  /**
   * The back or forward key found no page left that way in the tab (or no
   * tab): the window steps through the places it showed instead.
   */
  stepWindow(step: 'back' | 'forward'): void;
  /**
   * Shows a right-click menu over the window: at the pointer, or at `at`
   * (window coordinates) when the menu key opened it.
   */
  showMenu(
    template: MenuItemConstructorOptions[],
    at?: { x: number; y: number },
  ): void;
  /** Puts text on the clipboard. */
  copyText(text: string): void;
  /** Saves a page as a PDF in the downloads folder (`tab-print.ts`). */
  savePdf(contents: WebContents): void;
  /** How far each site is zoomed, shared by every window. */
  zoom: SiteZoom;
  /**
   * Told what a tab shows: a new page (`navigated`) or a new title, for
   * history. Called for agents' tabs too; history leaves them out.
   */
  onPage?(tab: BrowserTab, navigated: boolean): void;
  /** The profile agents' tabs open in, read at each open (Settings › Browser). */
  agentProfile(): string;
  /** Where pinned tabs are kept, to open again in the next window. */
  pins?: PinStore;
  /** Used to space out pop-ups; tests pass a fixed clock. */
  now?(): number;
}

/**
 * One window's web tabs. Each tab with a page has its own `TabPage`, whose
 * view is laid over the window where the browser view's page area is.
 * Pages get no Node, the browsing session and only the preload that watches
 * their notifications (`web-tab-preload.ts`).
 */
export class WindowTabs {
  readonly #options: WindowTabsOptions;
  /** Kept: a closed window's `webContents` getter throws. */
  readonly #windowContents: WebContents;
  readonly #list = new TabList();
  readonly #pages = new Map<string, TabPage>();
  #shown = false;
  #bounds: ViewBounds | undefined;
  /** When each tab's page last opened a window, against pop-up floods. */
  readonly #lastOpen = new Map<string, number>();
  /** Tabs a page opened (links to new tabs, pop-ups). */
  readonly #fromPage = new Set<string>();
  /** A tab whose page takes focus once it shows, after an address was sent. */
  #focusOnShow: string | undefined;
  /** Called once each tab's current load ends, fails or the tab closes. */
  readonly #onSettled = new Map<string, (() => void)[]>();
  readonly #zoom: TabZoom;
  /** Tabs the user closed, to reopen with Ctrl+Shift+T. */
  readonly #closed = new ClosedTabs();
  readonly #pins: TabPins;
  /** Questions pages ask the user, on their tab's bar. */
  readonly #prompts = new PermissionPrompts((id, permission) => {
    if (this.#list.update(id, { permission })) this.#sync();
  });
  #disposed = false;
  readonly #mac = process.platform === 'darwin';
  readonly #onWindowKey = (event: Event, input: Input) => {
    // The window's own keys only count while it shows the browser.
    if (this.#shown) this.#onKey(event, input);
  };

  constructor(options: WindowTabsOptions) {
    this.#options = options;
    this.#windowContents = options.window.webContents;
    this.#windowContents.on('before-input-event', this.#onWindowKey);
    this.#zoom = new TabZoom(options.zoom, {
      tab: (id) => this.#list.get(id),
      tabs: () => this.#list.state().tabs,
      page: (id) => this.#pages.get(id),
      shownPage: (id) => this.#pageOf(id),
      update: (id, change) => this.#list.update(id, change),
      sync: () => this.#sync(),
    });
    this.#pins = new TabPins(options.pins);
    for (const { url, profile } of this.#pins.load()) {
      const tab = this.#list.open({ profile, pinned: true, background: true });
      if (tab) this.#load(tab.id, url, { focus: false });
    }
  }

  state(): BrowserState {
    return this.#list.state();
  }

  act(action: BrowserAction): void {
    if (action.type === 'open') {
      if (!this.#open(action.text, action.profile)) {
        throw new Error(
          `Close a tab first: a window keeps ${MAX_TABS} at most.`,
        );
      }
    } else if (action.type === 'navigate')
      this.#navigate(action.id, action.text);
    else if (action.type === 'layout') {
      this.#shown = action.shown;
      this.#bounds = action.bounds;
    } else if (action.type === 'close') this.#closeByUser(action.id);
    else if (action.type === 'select') this.#list.select(action.id);
    else if (action.type === 'find') this.#find(action);
    else if (action.type === 'stop-find') {
      this.#stopFind(action.id, action.focusPage);
    } else if (action.type === 'zoom') {
      this.#zoom.step(action.id, action.change);
    } else if (action.type === 'move') {
      this.#list.moveBeside(action.id, action.over, action.after);
    } else if (action.type === 'tab-menu') this.#tabMenu(action.id, action.at);
    else if (action.type === 'permission') {
      const { id, prompt, answer, source } = action;
      this.#prompts.answer(id, prompt, answer, source);
    } else this.#onTab(action.type, action.id);
    this.#sync();
  }

  /** Reads the text selected in a tab's page, or its article, for a clip. */
  async clip(id: string, mode: ClipMode): Promise<PageClip> {
    const tab = this.#list.get(id);
    const page = this.#pageOf(id);
    if (!tab || !page) throw new Error('This tab shows no page to clip.');
    const text = await page.clip(mode);
    return { url: tab.url, title: tab.title, ...text };
  }

  /**
   * Opens a web page in a new tab for an agent, behind the one showing so
   * the user's page stays, and waits up to `waitMs` for it to load.
   */
  async openForAgent(url: string, waitMs: number): Promise<BrowserTab> {
    const checked = webUrl(url);
    if (!checked) throw new Error('Agents may only open web pages.');
    const tab = this.#list.open({
      background: true,
      byAgent: true,
      profile: this.#options.agentProfile(),
    });
    if (!tab) {
      throw new Error(
        `The window has ${MAX_TABS} tabs open, the most it keeps.`,
      );
    }
    const settled = this.#settled(tab.id);
    this.#load(tab.id, checked, { focus: false });
    this.#sync();
    await withTimeout(settled, waitMs);
    if (this.#isDisposed()) throw new Error('The window closed.');
    const opened = this.#list.get(tab.id);
    if (!opened) throw new Error('The tab was closed before its page loaded.');
    return opened;
  }

  /** Closes a tab an agent opened; the user's own tabs are not theirs to close. */
  closeForAgent(id: string): void {
    const tab = this.#list.get(id);
    if (!tab) throw new Error('No tab has that id.');
    if (!tab.byAgent)
      throw new Error('Agents may only close tabs they opened.');
    this.#close(id);
    this.#sync();
  }

  /** The tab whose page `contents` is, if it is one of this window's. */
  tabOf(contents: WebContents): BrowserTab | undefined {
    for (const [id, page] of this.#pages) {
      if (page.shows(contents)) return this.#list.get(id);
    }
    return undefined;
  }

  /**
   * After a tab's address turned out to be a file to download: a tab that
   * never showed a page closes if a page opened it (a link to a new tab),
   * or becomes a new tab again if the user typed the address in it.
   */
  closeIfBlank(id: string): void {
    if (!this.#pages.get(id)?.blank) return;
    if (this.#fromPage.has(id)) this.#close(id);
    else this.#list.update(id, { url: '', loading: false });
    this.#sync();
  }

  /**
   * Asks the user, on tab `id`'s bar, whether its page may use what it
   * asked for. Agents' tabs are never asked and get nothing.
   */
  askPermission(id: string, request: PermissionRequest): void {
    const tab = this.#list.get(id);
    if (!tab || tab.byAgent || this.#isDisposed()) request.done(false);
    else this.#prompts.ask(id, request);
  }

  /** Shows tab `id`, as a click on its page's notification asks. */
  showTab(id: string): void {
    if (this.#list.select(id)) this.#sync();
  }

  /** Closes every tab in a profile, which is being deleted. */
  closeProfile(profile: string): void {
    const { tabs } = this.#list.state();
    const ids = tabs.filter((t) => t.profile === profile).map((t) => t.id);
    this.#closed.dropProfile(profile);
    if (ids.length === 0) return;
    for (const id of ids) this.#close(id);
    this.#sync();
  }

  /** A call, so a check after `await` sees `dispose()` (see docs/lessons.md). */
  #isDisposed(): boolean {
    return this.#disposed;
  }

  /** Closes every tab's page; the window is gone or going. */
  dispose(): void {
    this.#disposed = true;
    this.#zoom.stop();
    this.#prompts.dropAll();
    if (!this.#windowContents.isDestroyed()) {
      this.#windowContents.off('before-input-event', this.#onWindowKey);
    }
    for (const page of this.#pages.values()) page.close();
    this.#pages.clear();
    for (const id of [...this.#onSettled.keys()]) this.#settle(id);
  }

  /** Resolves once the tab's current load ends, fails or the tab closes. */
  #settled(id: string): Promise<void> {
    return new Promise((resolve) => {
      this.#onSettled.set(id, [...(this.#onSettled.get(id) ?? []), resolve]);
    });
  }

  #settle(id: string): void {
    const waiting = this.#onSettled.get(id) ?? [];
    this.#onSettled.delete(id);
    for (const resolve of waiting) resolve();
  }

  /** Opens a tab, loading `text` when given; undefined when the window is full. */
  #open(text?: string, profile?: string): BrowserTab | undefined {
    const tab = this.#list.open(profile ? { profile } : {});
    if (tab && text) this.#navigate(tab.id, text);
    return tab;
  }

  /**
   * A page asked for a new window: open it as a tab, at most one a second
   * per page and only from the page that shows, so no page fills the window.
   */
  #openFromPage(opener: string, url: string, background: boolean): void {
    const now = (this.#options.now ?? Date.now)();
    const last = this.#lastOpen.get(opener) ?? -Infinity;
    if (!this.#shown || opener !== this.#list.activeId) return;
    if (now - last < OPEN_INTERVAL_MS) return;
    this.#lastOpen.set(opener, now);
    this.#openBeside(opener, url, background);
  }

  /** Opens `url` in a new tab after the active one, for a page's tab. */
  #openBeside(opener: string, url: string, background: boolean): void {
    // The new page shares its opener's sign-ins, as a pop-up to sign in must,
    // and an agent's page opens agents' tabs, which can't download.
    const from = this.#list.get(opener);
    const tab = this.#list.open({
      background,
      byAgent: from?.byAgent ?? false,
      ...(from ? { profile: from.profile } : {}),
    });
    if (!tab) return;
    this.#fromPage.add(tab.id);
    this.#load(tab.id, url);
    this.#sync();
  }

  #navigate(id: string, text: string): void {
    const url = addressUrl(text);
    if (url) this.#load(id, url);
  }

  /**
   * Loads a checked web address in a tab, or the `view-source:` of one from
   * its menu; its page takes focus unless `focus` is false.
   */
  #load(id: string, url: string, { focus = true } = {}): void {
    const tab = this.#list.get(id);
    if (!tab) return;
    const page = this.#pageFor(tab);
    this.#list.update(id, { url, error: undefined });
    page.load(url);
    if (focus && id === this.#list.activeId) this.#focusOnShow = id;
  }

  #onTab(type: TabStep | 'print', id: string, repeat = false): void {
    if (type !== 'print') this.#pages.get(id)?.go(type);
    // Held down, it would ask for one print job after another.
    else if (!repeat) this.#pageOf(id)?.run({ type });
  }

  /** Closes a tab the user closed, keeping it to reopen. */
  #closeByUser(id: string): void {
    const tab = this.#list.get(id);
    const place = this.#list.indexOf(id);
    if (tab) this.#closed.remember(tab, place, this.#pages.get(id)?.history());
    this.#close(id);
  }

  #closeUnpinned(id: string): void {
    if (!this.#list.get(id)?.pinned) this.#closeByUser(id);
  }

  /** Ctrl+Shift+T: opens the tab closed last again, in its profile and place. */
  #reopen(repeat: boolean): void {
    // Held down, it would reopen every closed tab at once.
    if (repeat) return;
    const closed = this.#closed.takeLast();
    if (!closed) return;
    const { profile, place, pinned, history } = closed;
    // The user opens it again, so it is theirs now, even if an agent's before.
    const tab = this.#list.open({ profile, at: place, pinned });
    if (!tab) {
      this.#closed.putBack(closed);
      return;
    }
    const url = history.entries[history.index]?.url ?? '';
    this.#list.update(tab.id, { url });
    this.#pageFor(tab).restore(history);
    this.#focusOnShow = tab.id;
  }

  #close(id: string): void {
    if (!this.#list.close(id)) return;
    this.#settle(id);
    this.#prompts.drop(id);
    const page = this.#pages.get(id);
    if (!page) return;
    this.#pages.delete(id);
    this.#lastOpen.delete(id);
    this.#fromPage.delete(id);
    this.#options.window.contentView.removeChildView(page.view);
    page.close();
  }

  #pageFor({ id, profile }: BrowserTab): TabPage {
    const existing = this.#pages.get(id);
    if (existing) return existing;
    const view = this.#options.createView(profile);
    view.setVisible(false);
    const page = new TabPage(view, {
      update: (change) => {
        if (this.#list.update(id, change)) this.#sync();
      },
      settled: () => this.#settle(id),
      newDocument: () => {
        // A question belongs to the page that asked it.
        this.#prompts.drop(id);
        if (this.#zoom.apply(id)) this.#sync();
      },
      seen: (navigated) => this.#seen(id, navigated),
      zoom: (direction) => this.#zoom.step(id, direction),
      openWindow: (url, background) => this.#openFromPage(id, url, background),
      key: (event, input) => {
        if (!this.#shown || this.#onKey(event, input)) return;
        passWindowKey(this.#windowContents, event, input, this.#mac);
      },
      contextMenu: (params) => this.#contextMenu(id, params),
    });
    this.#pages.set(id, page);
    this.#options.window.contentView.addChildView(view);
    return page;
  }

  /** Shows the right-click menu for a spot in the shown tab's page. */
  #contextMenu(id: string, params: ContextMenuParams): void {
    const tab = this.#list.get(id);
    if (!this.#shown || !tab || id !== this.#list.activeId) return;
    const run = (action: PageMenuAction) => this.#runMenu(id, tab.url, action);
    const template = menuTemplate(pageMenu(params, tab), run);
    // The menu key has no pointer: open where the page says, in its view.
    const bounds = this.#bounds;
    const byKey = params.menuSourceType === 'keyboard' && bounds;
    this.#options.showMenu(
      template,
      byKey ? { x: bounds.x + params.x, y: bounds.y + params.y } : undefined,
    );
  }

  /** Shows a tab's right-click menu: pin or unpin it, or close it. */
  #tabMenu(id: string, at?: { x: number; y: number }): void {
    const tab = this.#list.get(id);
    if (!this.#shown || !tab) return;
    const template = tabMenu(tab, (action) => {
      if (action === 'close') this.#closeByUser(id);
      else this.#list.pin(id, action === 'pin');
      this.#sync();
    });
    this.#options.showMenu(template, at);
  }

  /**
   * Runs a right-click menu item, if its tab still shows the page it was
   * opened on (`url`) in the shown browser: the spot it names is gone otherwise.
   */
  #runMenu(id: string, url: string, action: PageMenuAction): void {
    const page = this.#pages.get(id);
    if (!this.#shown || !page?.alive || this.#list.get(id)?.url !== url) return;
    if (action.type === 'open-tab') {
      this.#openBeside(id, action.url, action.background);
    } else if (action.type === 'copy-text') this.#options.copyText(action.text);
    else if (action.type === 'save-pdf') this.#options.savePdf(page.contents);
    else page.run(action);
    this.#sync();
  }

  /** Tells `onPage` what a tab shows now. */
  #seen(id: string, navigated: boolean): void {
    const tab = this.#list.get(id);
    if (tab) this.#options.onPage?.(tab, navigated);
  }

  /** Runs a browser shortcut; true when the key was one. */
  #onKey(event: Event, input: Input): boolean {
    const shortcut = browserShortcut(input, this.#mac);
    if (!shortcut) return false;
    const active = this.#list.activeId;
    // Ctrl+W with no tab keeps its usual meaning: close the window.
    if (shortcut === 'close-tab' && !active) return false;
    event.preventDefault();
    this.#run(shortcut, active, input.isAutoRepeat);
    this.#sync();
    return true;
  }

  /**
   * Steps the shown tab back or forward through its pages; false when the
   * browser is hidden or the tab has no page that way.
   */
  stepHistory(step: 'back' | 'forward'): boolean {
    const active = this.#list.activeId;
    const page = active && this.#pages.get(active);
    if (!this.#shown || !page || !page.canGo(step)) return false;
    page.go(step);
    return true;
  }

  #run(
    shortcut: BrowserShortcut,
    active: string | undefined,
    repeat: boolean,
  ): void {
    if (shortcut === 'back' || shortcut === 'forward') {
      // A held key steps the tab, but leaves it only once.
      if (!this.stepHistory(shortcut) && !repeat) {
        this.#options.stepWindow(shortcut);
      }
    } else if (shortcut === 'new-tab') {
      this.#open();
      this.#focusAddress();
    } else if (shortcut === 'focus-address') this.#focusAddress();
    else if (shortcut === 'reopen-tab') this.#reopen(repeat);
    else if (!active) return;
    // A pinned tab stays open; its menu still closes it.
    else if (shortcut === 'close-tab') this.#closeUnpinned(active);
    else if (isTabMove(shortcut)) this.#list.step(active, TAB_MOVES[shortcut]);
    else if (isTabSwitch(shortcut)) this.#switchTo(shortcut);
    else if (shortcut === 'find') this.#openFind(active);
    else if (isZoomKey(shortcut)) this.#zoom.step(active, ZOOM_KEYS[shortcut]);
    else this.#onTab(shortcut, active, repeat);
  }

  /**
   * Shows the tab a key asks for and gives it the keyboard, as other
   * browsers do: its page, or the address bar of a new tab.
   */
  #switchTo(key: TabSwitch): void {
    if (!this.#list.switchTo(key)) return;
    const id = this.#list.activeId;
    if (id && this.#pageOf(id)) this.#focusOnShow = id;
    else this.#focusAddress();
  }

  /** The page of a tab that shows one, to clip, find in or zoom. */
  #pageOf(id: string): TabPage | undefined {
    const tab = this.#list.get(id);
    const page = this.#pages.get(id);
    if (!tab?.url || tab.error || !page?.alive) return undefined;
    return page;
  }

  /** Ctrl+F: the window opens its find bar, if the tab shows a page. */
  #openFind(id: string): void {
    if (!this.#pageOf(id) || this.#windowContents.isDestroyed()) return;
    this.#windowContents.focus();
    this.#options.openFind();
  }

  #find(action: Extract<BrowserAction, { type: 'find' }>): void {
    const { id, text, forward, again } = action;
    this.#pageOf(id)?.find(text, { forward, again });
  }

  #stopFind(id: string, focusPage: boolean): void {
    this.#list.update(id, { found: undefined });
    this.#pages.get(id)?.stopFind();
    if (focusPage && this.#shown && id === this.#list.activeId) {
      this.#pageOf(id)?.focus();
    }
  }

  #focusAddress(): void {
    if (this.#windowContents.isDestroyed()) return;
    this.#windowContents.focus();
    this.#options.focusAddress();
  }

  /** Sends the tabs to the window and shows the active tab's page, if any. */
  #sync(): void {
    const { window } = this.#options;
    if (window.isDestroyed()) return;
    const bounds = this.#shown ? this.#bounds : undefined;
    for (const [id, { view }] of this.#pages) {
      const tab = this.#list.get(id);
      const visible =
        !!bounds && id === this.#list.activeId && !!tab?.url && !tab.error;
      if (visible) view.setBounds(bounds);
      view.setVisible(visible);
      if (visible && this.#focusOnShow === id) view.webContents.focus();
    }
    this.#focusOnShow = undefined;
    const state = this.#list.state();
    this.#pins.keep(state.tabs);
    this.#options.send(state);
  }
}
