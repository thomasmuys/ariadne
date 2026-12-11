import type {
  ContextMenuParams,
  Event,
  Input,
  WebContents,
  WebContentsView,
} from 'electron';
import { MAX_CLIP_MARKDOWN } from '@ariadne/contracts';
import { webUrl } from './address.ts';
import type {
  BrowserAction,
  BrowserTab,
  ClipMode,
  PageClip,
} from './browser-state.ts';
import type { PermissionPrompts } from './permission-prompts.ts';
import { certificateError } from './certificate-error.ts';
import { clipScript, parseClipText } from './clip-reader.ts';
import { printPage } from './tab-print.ts';
import type { TabHistory } from './closed-tabs.ts';
import type { PageMenuAction } from './context-menu.ts';
import {
  signInQuestion,
  SignInQueue,
  type Credentials,
} from './site-sign-in.ts';
import { withTimeout } from '../with-timeout.ts';

/** Chromium's code for a load that was cut short by another one. */
const ERR_ABORTED = -3;
/** Longest page title kept; pages choose their own. */
const MAX_TITLE_LENGTH = 500;
/**
 * The JavaScript world clips are read in: apart from the page's own (0) and
 * from Electron's for preloads (999), so the page's scripts can't change
 * what the reader calls.
 */
const CLIP_WORLD = 1047;
/** How long a page may take to give a clip; a busy page may never answer. */
const CLIP_TIMEOUT_MS = 10_000;

/** What a tab's page tells the window it lies in. */
export interface TabPageEvents {
  /** The tab's fields as the page now shows them; may change nothing. */
  update(change: Partial<BrowserTab>): void;
  /** The current load ended or failed, or the page stopped. */
  settled(): void;
  /** A new document: it takes its site's zoom. */
  newDocument(): void;
  /**
   * The page shows something new: another address (`navigated`) or a new
   * title, for history.
   */
  seen(navigated: boolean): void;
  /** Ctrl with the mouse wheel. */
  zoom(direction: 'in' | 'out'): void;
  /** The page asked to open a web address in a new window. */
  openWindow(url: string, background: boolean): void;
  /** A key pressed in the page, before the page sees it. */
  key(event: Event, input: Input): void;
  /** The page was right-clicked (or its menu key pressed). */
  contextMenu(params: ContextMenuParams): void;
}

/** Menu actions the page runs itself, on the spot or field right-clicked. */
export type PageAction = Extract<
  PageMenuAction,
  {
    type:
      | 'copy-image'
      | 'save-image'
      | 'edit'
      | 'replace-misspelling'
      | 'add-to-dictionary'
      | 'go'
      | 'print'
      | 'inspect';
  }
>;

/**
 * One tab's page: its `WebContentsView`, what it loads and finds, and its
 * events turned into changes to the tab. Pages may only go to web
 * addresses and open new windows as tabs, never outside the app.
 */
export class TabPage {
  readonly view: WebContentsView;
  readonly #events: TabPageEvents;
  /** The latest find, so results of older ones are dropped. */
  #latestFind: { request: number; text: string } | undefined;
  /** Sites asking for a user name and password, shown on the tab's bar. */
  readonly #signIns: SignInQueue;

  /** An agent's page (`byAgent`) never asks the user to sign in. */
  constructor(view: WebContentsView, events: TabPageEvents, byAgent = false) {
    this.view = view;
    this.#events = events;
    this.#signIns = new SignInQueue((signIn) => events.update({ signIn }));
    this.#watch();
    this.#watchSignIns(byAgent);
  }

  get contents(): WebContents {
    return this.view.webContents;
  }

  /** False once the page closed or its process is gone for good. */
  get alive(): boolean {
    return !this.contents.isDestroyed();
  }

  /** True while the page is open but has never shown an address. */
  get blank(): boolean {
    return this.alive && !this.contents.getURL();
  }

  /** True while the page is in use unseen: playing sound, or with DevTools open. */
  get busy(): boolean {
    if (!this.alive) return false;
    return (
      this.contents.isCurrentlyAudible() || this.contents.isDevToolsOpened()
    );
  }

  /** True when `contents` is this page's. */
  shows(contents: WebContents): boolean {
    return this.contents === contents;
  }

  /** Loads a checked web address; failures show as the tab's error. */
  load(url: string): void {
    if (this.alive) this.contents.loadURL(url).catch(() => undefined);
  }

  /** The page's history, to reopen the tab later; empty once it closed. */
  history(): TabHistory {
    if (!this.alive) return { entries: [], index: 0 };
    const history = this.contents.navigationHistory;
    return {
      entries: history.getAllEntries(),
      index: history.getActiveIndex(),
    };
  }

  /**
   * Loads a closed tab's pages again, with Back and Forward, scroll
   * positions and form values; failures show as the tab's error.
   */
  restore(history: TabHistory): void {
    if (!this.alive) return;
    this.contents.navigationHistory.restore(history).catch(() => undefined);
  }

  focus(): void {
    if (this.alive) this.contents.focus();
  }

  go(step: 'back' | 'forward' | 'reload' | 'stop'): void {
    if (!this.alive) return;
    const history = this.contents.navigationHistory;
    if (step === 'back' && history.canGoBack()) history.goBack();
    else if (step === 'forward' && history.canGoForward()) history.goForward();
    else if (step === 'reload') this.contents.reload();
    else if (step === 'stop') {
      // Stopping ends the load that asked to sign in.
      this.#signIns.drop();
      this.contents.stop();
    }
  }

  /** Signs in to the site's request `prompt` with `credentials`, or cancels it. */
  signIn(prompt: string, credentials?: Credentials): void {
    this.#signIns.answer(prompt, credentials);
  }

  /** True when the page has an entry that way to step to. */
  canGo(step: 'back' | 'forward'): boolean {
    if (!this.alive) return false;
    const history = this.contents.navigationHistory;
    return step === 'back' ? history.canGoBack() : history.canGoForward();
  }

  /** Starts a find, or steps to the next match of the one going on (`again`). */
  find(
    text: string,
    { forward, again }: { forward: boolean; again: boolean },
  ): void {
    if (!this.alive) return;
    // Electron's `findNext` means "start a new find", despite its name.
    const request = this.contents.findInPage(text, {
      forward,
      findNext: !again,
    });
    this.#latestFind = { request, text };
  }

  /** Ends the find, keeping the match it stopped on selected. */
  stopFind(): void {
    this.#latestFind = undefined;
    if (this.alive) this.contents.stopFindInPage('keepSelection');
  }

  /** Turns the page's sound off or on; it stays so across its pages. */
  setMuted(muted: boolean): void {
    if (this.alive) this.contents.setAudioMuted(muted);
  }

  setZoom(factor: number): void {
    if (this.alive) this.contents.setZoomFactor(factor);
  }

  /** Reads the text selected in the page, or its article, for a clip. */
  async clip(mode: ClipMode): Promise<Omit<PageClip, 'url' | 'title'>> {
    if (!this.alive) throw new Error('This tab shows no page to clip.');
    const read = this.contents.executeJavaScriptInIsolatedWorld(CLIP_WORLD, [
      { code: clipScript(mode) },
    ]) as Promise<unknown>;
    const text = parseClipText(
      await withTimeout(read, CLIP_TIMEOUT_MS),
      MAX_CLIP_MARKDOWN,
    );
    if (!text) throw new Error('The page did not answer. Try again.');
    return text;
  }

  /** Runs a right-click menu action on the page. */
  run(action: PageAction): void {
    if (!this.alive) return;
    const { contents } = this;
    if (action.type === 'go') this.go(action.step);
    else if (action.type === 'copy-image') {
      contents.copyImageAt(action.x, action.y);
    }
    // A download like any other: profiles' sessions save it to the folder.
    else if (action.type === 'save-image') contents.downloadURL(action.url);
    else if (action.type === 'edit') contents[action.command]();
    else if (action.type === 'replace-misspelling') {
      contents.replaceMisspelling(action.word);
    } else if (action.type === 'add-to-dictionary') {
      contents.session.addWordToSpellCheckerDictionary(action.word);
    } else if (action.type === 'print') printPage(contents);
    else {
      // Docked DevTools don't show beside a view laid over a window.
      if (!contents.isDevToolsOpened())
        contents.openDevTools({ mode: 'detach' });
      contents.inspectElement(action.x, action.y);
    }
  }

  close(): void {
    this.#signIns.drop();
    if (this.alive) this.contents.close();
  }

  /** The address and history buttons as the page now has them. */
  #history(): Partial<BrowserTab> {
    const url = this.contents.getURL();
    return {
      // Empty after a first load that failed: keep the address typed.
      ...(url ? { url } : {}),
      canGoBack: this.contents.navigationHistory.canGoBack(),
      canGoForward: this.contents.navigationHistory.canGoForward(),
    };
  }

  #watch(): void {
    const { contents } = this;
    const events = this.#events;
    // A page opens new windows as tabs here; nothing opens outside the app.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      const checked = webUrl(url);
      if (checked) events.openWindow(checked, disposition === 'background-tab');
      return { action: 'deny' };
    });
    const webOnly = (event: { url: string; preventDefault(): void }) => {
      if (!webUrl(event.url)) event.preventDefault();
    };
    contents.on('will-navigate', webOnly);
    contents.on('will-redirect', webOnly);
    contents.on('before-input-event', (event, input) => {
      events.key(event, input);
    });
    contents.on('context-menu', (_event, params) => {
      events.contextMenu(params);
    });
    // Muted pages count too: the tab shows a crossed-out speaker.
    contents.on('audio-state-changed', ({ audible }) => {
      events.update({ audible });
    });
    // Ctrl with the mouse wheel.
    contents.on('zoom-changed', (_event, direction) => {
      events.zoom(direction);
    });
    this.#watchLoads();
    this.#watchFinds();
  }

  #watchLoads(): void {
    const { contents } = this;
    const events = this.#events;
    contents.on('did-start-loading', () =>
      events.update({
        loading: true,
        error: undefined,
        certificate: undefined,
      }),
    );
    contents.on('did-stop-loading', () => {
      events.update({ loading: false, ...this.#history() });
      events.settled();
    });
    contents.on('did-navigate', () => {
      // A new document ends any find and takes its site's zoom.
      this.#latestFind = undefined;
      // A new entry's title comes later (the one kept is the page before's);
      // a reload or Back keeps its entry's, and Chromium sends no new one.
      const entries = contents.navigationHistory;
      const { title } = entries.getEntryAtIndex(entries.getActiveIndex());
      events.update({ ...this.#history(), found: undefined, title });
      events.newDocument();
      events.seen(true);
    });
    contents.on('did-navigate-in-page', (_event, _url, mainFrame) => {
      if (!mainFrame) return;
      events.update(this.#history());
      events.seen(true);
    });
    contents.on('page-title-updated', (_event, title) => {
      events.update({ title: title.slice(0, MAX_TITLE_LENGTH) });
      events.seen(false);
    });
    contents.on(
      'did-fail-load',
      // eslint-disable-next-line max-params -- Electron's did-fail-load signature
      (_event, code, description, url, mainFrame) => {
        if (mainFrame && code !== ERR_ABORTED) {
          // Electron refuses a bad certificate, and Ariadne never lets it by.
          const certificate = certificateError(code, url);
          events.update({ loading: false, error: description, certificate });
          events.settled();
        }
      },
    );
    contents.on('render-process-gone', (_event, details) => {
      this.#signIns.drop();
      events.update({
        loading: false,
        error: `The page stopped (${details.reason})`,
        certificate: undefined,
      });
      events.settled();
    });
  }

  /**
   * Sites that ask for a user name and password (HTTP sign-in) ask on the
   * tab's bar, if they may (`signInQuestion`); a new page in the tab
   * cancels what the one before asked.
   */
  #watchSignIns(byAgent: boolean): void {
    const { contents } = this;
    contents.on('login', (event, details, auth, callback) => {
      event.preventDefault();
      const question = signInQuestion(details, auth, contents.getURL());
      if (byAgent || !question) {
        callback();
        return;
      }
      const done = (credentials?: Credentials) => {
        if (credentials) callback(credentials.user, credentials.password);
        else callback();
      };
      this.#signIns.ask({ question, done });
    });
    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) this.#signIns.drop();
    });
  }

  #watchFinds(): void {
    this.contents.on('found-in-page', (_event, result) => {
      const find = this.#latestFind;
      if (find?.request !== result.requestId) return;
      const { activeMatchOrdinal: active, matches } = result;
      this.#events.update({ found: { text: find.text, active, matches } });
    });
  }
}

/** A tab's clip: the text selected in its page, or its article. */
export async function clipTab(
  tab: BrowserTab | undefined,
  page: TabPage | undefined,
  mode: ClipMode,
): Promise<PageClip> {
  if (tab?.asleep)
    throw new Error('This tab is asleep until the user shows it again.');
  if (!tab || !page) throw new Error('This tab shows no page to clip.');
  const text = await page.clip(mode);
  return { url: tab.url, title: tab.title, ...text };
}

/** The user's answer on a tab's bar: a permission, or a sign-in. */
export function answerBar(
  action: Extract<BrowserAction, { type: 'permission' | 'sign-in' }>,
  page: TabPage | undefined,
  prompts: Pick<PermissionPrompts, 'answer'>,
): void {
  if (action.type === 'sign-in') {
    page?.signIn(action.prompt, action.credentials);
    return;
  }
  const { id, prompt, answer, source } = action;
  prompts.answer(id, prompt, answer, source);
}
