import type {
  BrowserWindow,
  Event,
  Input,
  WebContents,
  WebContentsView,
} from 'electron';
import { MAX_CLIP_MARKDOWN } from '@ariadne/contracts';
import { addressUrl, webUrl } from './address.ts';
import type {
  BrowserAction,
  BrowserState,
  BrowserTab,
  ClipMode,
  PageClip,
  ViewBounds,
} from './browser-state.ts';
import { clipScript, parseClipText } from './clip-reader.ts';
import { withTimeout } from '../with-timeout.ts';
import {
  browserShortcut,
  windowKey,
  type BrowserShortcut,
  type KeyInput,
} from './shortcuts.ts';
import { AGENT_TABS_PROFILE } from './profiles.ts';
import { MAX_TABS, TabList } from './tab-list.ts';
import {
  siteOf,
  zoomPercent,
  zoomStep,
  type SiteZoom,
  type ZoomChange,
} from './zoom.ts';

/** Chromium's code for a load that was cut short by another one. */
const ERR_ABORTED = -3;
/** Longest page title kept; pages choose their own. */
const MAX_TITLE_LENGTH = 500;
/** How long after opening a window a page must wait to open another. */
const OPEN_INTERVAL_MS = 1000;
/**
 * The JavaScript world clips are read in: apart from the page's own (0) and
 * from Electron's for preloads (999), so the page's scripts can't change
 * what the reader calls.
 */
const CLIP_WORLD = 1047;
/** How long a page may take to give a clip; a busy page may never answer. */
const CLIP_TIMEOUT_MS = 10_000;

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
  /** How far each site is zoomed, shared by every window. */
  zoom: SiteZoom;
  /**
   * Told what a tab shows: a new page (`navigated`) or a new title, for
   * history. Called for agents' tabs too; history leaves them out.
   */
  onPage?(tab: BrowserTab, navigated: boolean): void;
  /** The profile agents' tabs open in; `AGENT_TABS_PROFILE` unless a test says. */
  agentProfile?: string;
  /** Used to space out pop-ups; tests pass a fixed clock. */
  now?(): number;
}

/**
 * One window's web tabs. Each tab with a page has its own `WebContentsView`
 * laid over the window where the browser view's page area is. Pages get no
 * preload, no Node and the browsing session, and may only load http(s).
 */
export class WindowTabs {
  readonly #options: WindowTabsOptions;
  /** Kept: a closed window's `webContents` getter throws. */
  readonly #windowContents: WebContents;
  readonly #list = new TabList();
  readonly #views = new Map<string, WebContentsView>();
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
  /** Each tab's latest find, so results of older ones are dropped. */
  readonly #finds = new Map<string, { request: number; text: string }>();
  readonly #stopZoomWatch: () => void;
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
    this.#stopZoomWatch = options.zoom.onChange((profile, site) =>
      this.#onZoomChanged(profile, site),
    );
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
    } else if (action.type === 'close') this.#close(action.id);
    else if (action.type === 'select') this.#list.select(action.id);
    else if (action.type === 'find') this.#find(action);
    else if (action.type === 'stop-find') {
      this.#stopFind(action.id, action.focusPage);
    } else if (action.type === 'zoom') this.#zoom(action.id, action.change);
    else this.#onTab(action.type, action.id);
    this.#sync();
  }

  /** Reads the text selected in a tab's page, or its article, for a clip. */
  async clip(id: string, mode: ClipMode): Promise<PageClip> {
    const tab = this.#list.get(id);
    const contents = this.#views.get(id)?.webContents;
    if (!tab?.url || tab.error || !contents || contents.isDestroyed()) {
      throw new Error('This tab shows no page to clip.');
    }
    const read = contents.executeJavaScriptInIsolatedWorld(CLIP_WORLD, [
      { code: clipScript(mode) },
    ]) as Promise<unknown>;
    const text = parseClipText(
      await withTimeout(read, CLIP_TIMEOUT_MS),
      MAX_CLIP_MARKDOWN,
    );
    if (!text) throw new Error('The page did not answer. Try again.');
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
      profile: this.#options.agentProfile ?? AGENT_TABS_PROFILE,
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
    for (const [id, view] of this.#views) {
      if (view.webContents === contents) return this.#list.get(id);
    }
    return undefined;
  }

  /**
   * After a tab's address turned out to be a file to download: a tab that
   * never showed a page closes if a page opened it (a link to a new tab),
   * or becomes a new tab again if the user typed the address in it.
   */
  closeIfBlank(id: string): void {
    const contents = this.#views.get(id)?.webContents;
    if (!contents || contents.isDestroyed() || contents.getURL()) return;
    if (this.#fromPage.has(id)) this.#close(id);
    else this.#list.update(id, { url: '', loading: false });
    this.#sync();
  }

  /** Closes every tab in a profile, which is being deleted. */
  closeProfile(profile: string): void {
    const ids = this.#list
      .state()
      .tabs.filter((tab) => tab.profile === profile)
      .map((tab) => tab.id);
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
    this.#stopZoomWatch();
    if (!this.#windowContents.isDestroyed()) {
      this.#windowContents.off('before-input-event', this.#onWindowKey);
    }
    for (const view of this.#views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    this.#views.clear();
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

  /** Loads a checked web address in a tab; its page takes focus unless `focus` is false. */
  #load(id: string, url: string, { focus = true } = {}): void {
    const tab = this.#list.get(id);
    if (!tab) return;
    const contents = this.#viewFor(tab).webContents;
    this.#list.update(id, { url, error: undefined });
    // Failures arrive as did-fail-load and show in the tab.
    contents.loadURL(url).catch(() => undefined);
    if (focus && id === this.#list.activeId) this.#focusOnShow = id;
  }

  #onTab(type: 'back' | 'forward' | 'reload' | 'stop', id: string): void {
    const contents = this.#views.get(id)?.webContents;
    if (!contents || contents.isDestroyed()) return;
    const history = contents.navigationHistory;
    if (type === 'back' && history.canGoBack()) history.goBack();
    else if (type === 'forward' && history.canGoForward()) history.goForward();
    else if (type === 'reload') contents.reload();
    else if (type === 'stop') contents.stop();
  }

  #close(id: string): void {
    if (!this.#list.close(id)) return;
    this.#settle(id);
    const view = this.#views.get(id);
    if (!view) return;
    this.#views.delete(id);
    this.#lastOpen.delete(id);
    this.#fromPage.delete(id);
    this.#finds.delete(id);
    this.#options.window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  #viewFor({ id, profile }: BrowserTab): WebContentsView {
    const existing = this.#views.get(id);
    if (existing) return existing;
    const view = this.#options.createView(profile);
    view.setVisible(false);
    this.#views.set(id, view);
    this.#options.window.contentView.addChildView(view);
    this.#watch(id, view.webContents);
    return view;
  }

  #watch(id: string, contents: WebContents): void {
    const update = (change: Partial<BrowserTab>) => {
      if (this.#list.update(id, change)) this.#sync();
    };
    const history = () => {
      const url = contents.getURL();
      return {
        // Empty after a first load that failed: keep the address typed.
        ...(url ? { url } : {}),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
      };
    };
    // A page opens new windows as tabs here; nothing opens outside the app.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      const checked = webUrl(url);
      if (checked) {
        this.#openFromPage(id, checked, disposition === 'background-tab');
      }
      return { action: 'deny' };
    });
    const webOnly = (event: { url: string; preventDefault(): void }) => {
      if (!webUrl(event.url)) event.preventDefault();
    };
    contents.on('will-navigate', webOnly);
    contents.on('will-redirect', webOnly);
    contents.on('did-start-loading', () =>
      update({ loading: true, error: undefined }),
    );
    contents.on('did-stop-loading', () => {
      update({ loading: false, ...history() });
      this.#settle(id);
    });
    contents.on('did-navigate', () => {
      // A new document ends any find and takes its site's zoom.
      this.#finds.delete(id);
      // A new entry's title comes later (the one kept is the page before's);
      // a reload or Back keeps its entry's, and Chromium sends no new one.
      const entries = contents.navigationHistory;
      const { title } = entries.getEntryAtIndex(entries.getActiveIndex());
      update({ ...history(), found: undefined, title });
      if (this.#applyZoom(id)) this.#sync();
      this.#seen(id, true);
    });
    contents.on('found-in-page', (_event, result) => {
      const find = this.#finds.get(id);
      if (find?.request !== result.requestId) return;
      const { activeMatchOrdinal: active, matches } = result;
      update({ found: { text: find.text, active, matches } });
    });
    // Ctrl with the mouse wheel.
    contents.on('zoom-changed', (_event, direction) => {
      this.#zoom(id, direction);
    });
    contents.on('did-navigate-in-page', (_event, _url, mainFrame) => {
      if (!mainFrame) return;
      update(history());
      this.#seen(id, true);
    });
    contents.on('page-title-updated', (_event, title) => {
      update({ title: title.slice(0, MAX_TITLE_LENGTH) });
      this.#seen(id, false);
    });
    contents.on(
      'did-fail-load',
      // eslint-disable-next-line max-params -- Electron's did-fail-load signature
      (_event, code, description, _url, mainFrame) => {
        if (mainFrame && code !== ERR_ABORTED) {
          update({ loading: false, error: description });
          this.#settle(id);
        }
      },
    );
    contents.on('render-process-gone', (_event, details) => {
      update({ loading: false, error: `The page stopped (${details.reason})` });
      this.#settle(id);
    });
    contents.on('before-input-event', (event, input) => {
      if (!this.#shown || this.#onKey(event, input)) return;
      this.#passWindowKey(event, input);
    });
  }

  /** Tells `onPage` what a tab shows now. */
  #seen(id: string, navigated: boolean): void {
    const tab = this.#list.get(id);
    if (tab) this.#options.onPage?.(tab, navigated);
  }

  /**
   * Hands the window's own command keys (search, the assistant, Today, the
   * sidebar) from a page to the window, which would otherwise never see
   * them. Each but the sidebar's opens something there, so the window takes
   * focus first; hiding the sidebar leaves the keyboard in the page.
   */
  #passWindowKey(event: Event, input: KeyInput): void {
    const key = windowKey(input, this.#mac);
    if (!key) return;
    event.preventDefault();
    // Holding the keys down would repeat them; once is what was meant.
    if (input.isAutoRepeat || this.#windowContents.isDestroyed()) return;
    if (key !== '\\') this.#windowContents.focus();
    const keyCode = key.toUpperCase();
    const modifiers = [this.#mac ? ('meta' as const) : ('control' as const)];
    for (const type of ['keyDown', 'keyUp'] as const) {
      this.#windowContents.sendInputEvent({ type, keyCode, modifiers });
    }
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
    const contents = active && this.#views.get(active)?.webContents;
    if (!this.#shown || !contents || contents.isDestroyed()) return false;
    const history = contents.navigationHistory;
    if (step === 'back' ? !history.canGoBack() : !history.canGoForward()) {
      return false;
    }
    this.#onTab(step, active);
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
    else if (!active) return;
    else if (shortcut === 'close-tab') this.#close(active);
    else if (shortcut === 'find') this.#openFind(active);
    else if (shortcut === 'zoom-in') this.#zoom(active, 'in');
    else if (shortcut === 'zoom-out') this.#zoom(active, 'out');
    else if (shortcut === 'zoom-reset') this.#zoom(active, 'reset');
    else this.#onTab(shortcut, active);
  }

  /** The page of a tab that shows one, to find in or zoom. */
  #pageOf(id: string): WebContents | undefined {
    const tab = this.#list.get(id);
    const contents = this.#views.get(id)?.webContents;
    if (!tab?.url || tab.error || !contents || contents.isDestroyed()) {
      return undefined;
    }
    return contents;
  }

  /** Ctrl+F: the window opens its find bar, if the tab shows a page. */
  #openFind(id: string): void {
    if (!this.#pageOf(id) || this.#windowContents.isDestroyed()) return;
    this.#windowContents.focus();
    this.#options.openFind();
  }

  #find(action: Extract<BrowserAction, { type: 'find' }>): void {
    const contents = this.#pageOf(action.id);
    if (!contents) return;
    const { text, forward, again } = action;
    // Electron's `findNext` means "start a new find", despite its name.
    const request = contents.findInPage(text, { forward, findNext: !again });
    this.#finds.set(action.id, { request, text });
  }

  #stopFind(id: string, focusPage: boolean): void {
    this.#finds.delete(id);
    this.#list.update(id, { found: undefined });
    const contents = this.#pageOf(id);
    if (!contents) return;
    contents.stopFindInPage('keepSelection');
    if (focusPage && this.#shown && id === this.#list.activeId) {
      contents.focus();
    }
  }

  /** Zooms the tab's site in its profile, in every tab and window showing it. */
  #zoom(id: string, change: ZoomChange): void {
    const tab = this.#list.get(id);
    const site = tab && this.#pageOf(id) ? siteOf(tab.url) : undefined;
    if (!tab || !site) return;
    const { zoom } = this.#options;
    zoom.set(tab.profile, site, zoomStep(zoom.get(tab.profile, site), change));
  }

  #onZoomChanged(profile: string, site: string): void {
    const showing = this.#list
      .state()
      .tabs.filter(
        (tab) => tab.profile === profile && siteOf(tab.url) === site,
      );
    const changed = showing.filter((tab) => this.#applyZoom(tab.id));
    if (changed.length > 0) this.#sync();
  }

  /** Gives a tab's page its site's zoom; true when the bar must show another. */
  #applyZoom(id: string): boolean {
    const tab = this.#list.get(id);
    const contents = this.#views.get(id)?.webContents;
    if (!tab || !contents || contents.isDestroyed()) return false;
    const site = siteOf(tab.url);
    const factor = site ? this.#options.zoom.get(tab.profile, site) : 1;
    contents.setZoomFactor(factor);
    return this.#list.update(id, { zoom: zoomPercent(factor) });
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
    for (const [id, view] of this.#views) {
      const tab = this.#list.get(id);
      const visible =
        !!bounds && id === this.#list.activeId && !!tab?.url && !tab.error;
      if (visible) view.setBounds(bounds);
      view.setVisible(visible);
      if (visible && this.#focusOnShow === id) view.webContents.focus();
    }
    this.#focusOnShow = undefined;
    this.#options.send(this.#list.state());
  }
}
