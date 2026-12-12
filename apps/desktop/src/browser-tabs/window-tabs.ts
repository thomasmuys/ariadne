import type {
  BrowserWindow,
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
  TabActionType,
  ViewBounds,
} from './browser-state.ts';
import { withTimeout } from '../with-timeout.ts';
import type { TabHistory } from './closed-tabs.ts';
import { browserShortcut, passWindowKey, type TabSwitch } from './shortcuts.ts';
import {
  PermissionPrompts,
  type PermissionRequest,
} from './permission-prompts.ts';
import { MAX_TABS, TabList } from './tab-list.ts';
import { LoadWaiters } from './load-waiters.ts';
import { PageOpens } from './page-opens.ts';
import { runShortcut, type ShortcutTabs } from './tab-keys.ts';
import { answerBar } from './tab-bars.ts';
import { clipTab, TabPage, type TabPageEvents } from './tab-page.ts';
import type { MutedSites } from './muted-sites.ts';
import { TabMenus } from './tab-menus.ts';
import { TabReturns } from './tab-returns.ts';
import { sessionOf, TabSession, type SessionStore } from './tab-session.ts';
import { ASLEEP, TabSleep } from './tab-sleep.ts';
import { TabZoom } from './tab-zoom.ts';
import type { SiteZoom } from './zoom.ts';

export interface WindowTabsOptions {
  window: BrowserWindow;
  /**
   * Makes a hidden view for one tab's page, in its profile's session;
   * extensions may act on it unless an agent's tab it is.
   */
  createView(profile: string, byAgent: boolean): WebContentsView;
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
  mutedSites: MutedSites;
  /**
   * Told what a tab shows: a new page (`navigated`) or a new title, for
   * history. Called for agents' tabs too; history leaves them out.
   */
  onPage?(tab: BrowserTab, navigated: boolean): void;
  /**
   * The profile agents' tabs open in, read at each open: `asked` (from the
   * run's identity) while it exists, else Settings › Browser's.
   */
  agentProfile(asked?: string): string;
  /** Where the tabs are kept, to open again in the next window. */
  session?: SessionStore;
  /** Used to space out pop-ups and time unused tabs; tests pass a fixed clock. */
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
  readonly #list: TabList;
  readonly #pages = new Map<string, TabPage>();
  #shown = false;
  #bounds: ViewBounds | undefined;
  readonly #pageOpens = new PageOpens();
  /** A tab whose page takes focus once it shows, after an address was sent. */
  #focusOnShow: string | undefined;
  readonly #loads = new LoadWaiters();
  readonly #zoom: TabZoom;
  /** Tabs closed by the user or kept from the last start, to open again. */
  readonly #returns: TabReturns;
  readonly #session: TabSession;
  readonly #menus: TabMenus;
  /** Frees the pages of tabs left unused. */
  readonly #sleep: TabSleep;
  /** Questions pages ask the user, on their tab's bar. */
  readonly #prompts = new PermissionPrompts((id, permission) => {
    if (this.#list.update(id, { permission })) this.#sync();
  });
  #disposed = false;
  /** What the browser's keys do here (`tab-keys.ts`). */
  readonly #keys: ShortcutTabs = {
    stepHistory: (step) => this.stepHistory(step),
    stepWindow: (step) => this.#options.stepWindow(step),
    newTab: () => {
      this.#open();
      this.#focusAddress();
    },
    focusAddress: () => this.#focusAddress(),
    reopen: () => this.#returns.reopen(),
    // A pinned tab stays open; its menu still closes it.
    close: (id) => {
      if (!this.#list.get(id)?.pinned) this.#returns.closeByUser(id);
    },
    move: (id, by) => this.#list.step(id, by),
    switchTo: (key) => this.#switchTo(key),
    find: (id) => this.#openFind(id),
    zoom: (id, change) => this.#zoom.step(id, change),
    run: (type, id) => this.#onTab(type, id),
  };
  readonly #mac = process.platform === 'darwin';
  readonly #onWindowKey = (event: Event, input: Input) => {
    // The window's own keys only count while it shows the browser.
    if (this.#shown) this.#onKey(event, input);
  };

  constructor(options: WindowTabsOptions) {
    this.#options = options;
    this.#list = new TabList({
      sites: options.mutedSites,
      setMuted: (id, muted) => this.#pages.get(id)?.setMuted(muted),
      sync: () => this.#sync(),
    });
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
    this.#menus = new TabMenus({
      showMenu: (template, at) => options.showMenu(template, at),
      copyText: (text) => options.copyText(text),
      list: this.#list,
      page: (id) => this.#pages.get(id),
      shown: () => (this.#shown ? { bounds: this.#bounds } : undefined),
      savePdf: (page) => options.savePdf(page.contents),
      openBeside: (id, url, background) =>
        this.#openBeside(id, url, background),
      closeByUser: (id) => this.#returns.closeByUser(id),
      sync: () => this.#sync(),
    });
    this.#sleep = new TabSleep({
      tabs: () => this.#list.state().tabs,
      activeId: () => this.#list.activeId,
      busy: (id) => this.#pages.get(id)?.busy ?? false,
      history: (id) => this.#pages.get(id)?.history(),
      free: (id) => this.#free(id),
      wake: (tab, history) => this.#pageFor(tab).restore(history),
      now: () => (options.now ?? Date.now)(),
    });
    this.#session = new TabSession(options.session, () =>
      sessionOf(this.#list.state(), (id) => this.#historyOf(id)),
    );
    this.#returns = new TabReturns({
      list: this.#list,
      historyOf: (id) => this.#historyOf(id),
      load: (tab, history) => this.#pageFor(tab).restore(history),
      sleep: (id, history) => this.#sleep.restored(id, history),
      close: (id) => this.#close(id),
      focusOnShow: (id) => (this.#focusOnShow = id),
    });
    this.#returns.restore(this.#session.load());
  }

  /** What a tab's page has of its history, or what it sleeps on. */
  #historyOf(id: string): TabHistory | undefined {
    const page = this.#pages.get(id);
    return page?.alive ? page.history() : this.#sleep.history(id);
  }

  /** Saves the tabs for the next start now: the window is closing. */
  keepSession(): void {
    if (!this.#isDisposed()) this.#session.save();
  }

  state(): BrowserState {
    return { ...this.#list.state(), closed: this.#returns.closed() };
  }

  act(action: BrowserAction): void {
    if (isSiteMute(action)) {
      this.#list.muteSite(action.id, action.site, action.type === 'mute-site');
      return;
    }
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
    } else if (action.type === 'close' || action.type === 'reopen') {
      this.#returns.act(action);
    } else if (action.type === 'find') {
      this.#pageOf(action.id)?.find(action.text, action);
    } else if (action.type === 'stop-find') {
      this.#stopFind(action.id, action.focusPage);
    } else if (action.type === 'zoom') {
      this.#zoom.step(action.id, action.change);
    } else if (action.type === 'move') {
      this.#list.moveBeside(action.id, action.over, action.after);
    } else if (action.type === 'tab-menu')
      this.#menus.tab(action.id, action.at);
    else if ('prompt' in action) {
      answerBar(action, this.#pages.get(action.id), this.#prompts);
    } else this.#onTab(action.type, action.id);
    this.#sync();
  }

  /** Whether the browser shows in the window. */
  get shown(): boolean {
    return this.#shown;
  }

  /** Reads the text selected in a tab's page, or its article, for a clip. */
  clip(id: string, mode: ClipMode): Promise<PageClip> {
    return clipTab(this.#list.get(id), this.#pageOf(id), mode);
  }

  /**
   * Opens a web page in a new tab for an agent, behind the one showing so
   * the user's page stays, and waits up to `waitMs` for it to load.
   */
  async openForAgent(
    url: string,
    waitMs: number,
    profile?: string,
  ): Promise<BrowserTab> {
    const checked = webUrl(url);
    if (!checked) throw new Error('Agents may only open web pages.');
    const tab = this.#list.open({
      background: true,
      byAgent: true,
      profile: this.#options.agentProfile(profile),
    });
    if (!tab) {
      throw new Error(
        `The window has ${MAX_TABS} tabs open, the most it keeps.`,
      );
    }
    const settled = this.#loads.wait(tab.id);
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
    if (this.#pageOpens.fromPage(id)) this.#close(id);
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

  /** Tab `id`'s page got the camera, microphone or screen: it stays awake. */
  inCall(id: string): void {
    this.#sleep.inCall(id);
  }

  /** Shows tab `id`, as a click on its page's notification asks. */
  showTab(id: string): void {
    if (this.#list.select(id)) this.#sync();
  }

  /** Closes every tab in a profile, which is being deleted or cleared. */
  closeProfile(profile: string): void {
    const { tabs } = this.#list.state();
    const ids = tabs.filter((t) => t.profile === profile).map((t) => t.id);
    this.#returns.dropProfile(profile);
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
    this.#list.dispose();
    this.#sleep.stop();
    this.#session.stop();
    this.#prompts.dropAll();
    if (!this.#windowContents.isDestroyed()) {
      this.#windowContents.off('before-input-event', this.#onWindowKey);
    }
    for (const page of this.#pages.values()) page.close();
    this.#pages.clear();
    this.#loads.settleAll();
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
    if (!this.#shown || opener !== this.#list.activeId) return;
    if (!this.#pageOpens.mayOpen(opener, now)) return;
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
    this.#pageOpens.opened(tab.id);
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
    this.#list.update(id, { url, error: undefined, certificate: undefined });
    page.load(url);
    if (focus && id === this.#list.activeId) this.#focusOnShow = id;
  }

  #onTab(type: Exclude<TabActionType, 'close'> | 'print', id: string): void {
    if (type === 'select' || type === 'show') {
      if (this.#list.select(id) && type === 'show') this.#focusShown();
    } else if (type === 'mute' || type === 'unmute') {
      this.#list.mute(id, type === 'mute');
    } else if (type === 'toggle-tab' || type === 'select-range') {
      this.#list.pick(id, type === 'select-range');
    } else if (type !== 'print') this.#pages.get(id)?.go(type);
    else this.#pageOf(id)?.run({ type });
  }

  #close(id: string): void {
    if (!this.#list.close(id)) return;
    this.#loads.settle(id);
    this.#prompts.drop(id);
    this.#pageOpens.forget(id);
    this.#sleep.forget(id);
    this.#dropPage(id);
  }

  /** Puts a tab to sleep: its page closes, and the tab stays in the row. */
  #free(id: string): void {
    this.#dropPage(id);
    this.#list.update(id, ASLEEP);
    this.#sync();
  }

  #dropPage(id: string): void {
    const page = this.#pages.get(id);
    if (!page) return;
    this.#pages.delete(id);
    this.#options.window.contentView.removeChildView(page.view);
    page.close();
  }

  #pageFor({ id, profile, byAgent }: BrowserTab): TabPage {
    const existing = this.#pages.get(id);
    if (existing) return existing;
    const view = this.#options.createView(profile, byAgent);
    view.setVisible(false);
    // A new page: what the tab slept on, if it did, is left behind.
    this.#sleep.forget(id);
    this.#list.update(id, { pageId: view.webContents.id, asleep: false });
    const events: TabPageEvents = {
      update: (change) => {
        if (!this.#list.update(id, change)) return;
        // A site that asks to sign in gets the keyboard, as in other browsers.
        if (
          change.signIn?.opening &&
          this.#shown &&
          id === this.#list.activeId
        ) {
          this.#focusWindow();
        }
        this.#sync();
      },
      settled: () => this.#loads.settle(id),
      newDocument: () => {
        // A question belongs to the page that asked it.
        this.#prompts.drop(id);
        this.#sleep.newDocument(id);
        if (this.#zoom.apply(id)) this.#sync();
      },
      seen: (navigated) => this.#seen(id, navigated),
      zoom: (direction) => this.#zoom.step(id, direction),
      openWindow: (url, background) => this.#openFromPage(id, url, background),
      key: (event, input) => {
        if (!this.#shown || this.#onKey(event, input)) return;
        passWindowKey(this.#windowContents, event, input, this.#mac);
      },
      contextMenu: (params) => this.#menus.page(id, params),
    };
    const page = new TabPage(view, events, byAgent);
    if (this.#list.get(id)?.muted) page.setMuted(true);
    this.#pages.set(id, page);
    this.#options.window.contentView.addChildView(view);
    return page;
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
    runShortcut(this.#keys, shortcut, active, input.isAutoRepeat);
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

  /**
   * Shows the tab a key asks for and gives it the keyboard, as other
   * browsers do: its page, or the address bar of a new tab.
   */
  #switchTo(key: TabSwitch): void {
    if (this.#list.switchTo(key)) this.#focusShown();
  }

  /** Gives the shown tab's page the keyboard, or a new tab's address bar. */
  #focusShown(): void {
    const id = this.#list.activeId;
    // A sleeping tab wakes as it shows (`#sync`), and its page takes the keys.
    if (id && (this.#pageOf(id) || this.#list.get(id)?.asleep))
      this.#focusOnShow = id;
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
    if (this.#pageOf(id) && this.#focusWindow()) this.#options.openFind();
  }

  #stopFind(id: string, focusPage: boolean): void {
    this.#list.update(id, { found: undefined });
    this.#pages.get(id)?.stopFind();
    if (focusPage && this.#shown && id === this.#list.activeId) {
      this.#pageOf(id)?.focus();
    }
  }

  #focusAddress(): void {
    if (this.#focusWindow()) this.#options.focusAddress();
  }

  /** Gives the window's own page the keyboard; false once it closed. */
  #focusWindow(): boolean {
    if (this.#windowContents.isDestroyed()) return false;
    this.#windowContents.focus();
    return true;
  }

  /** Sends the tabs to the window and shows the active tab's page, if any. */
  #sync(): void {
    const { window } = this.#options;
    if (window.isDestroyed()) return;
    const active = this.#list.activeId;
    // The tab the user looks at is in use, and wakes if it slept.
    if (this.#shown && active) this.#sleep.shown(active);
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
    this.#session.changed();
    this.#options.send(this.state());
  }
}

/** A site mute names its host; no other action does. */
function isSiteMute(
  action: BrowserAction,
): action is Extract<BrowserAction, { type: 'mute-site' | 'unmute-site' }> {
  return action.type === 'mute-site' || action.type === 'unmute-site';
}
