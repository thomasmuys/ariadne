import { EventEmitter } from 'node:events';
import type { WebContentsView } from 'electron';

/** Stands in for a tab's `webContents`: records calls, emits events. */
export class FakeContents extends EventEmitter {
  static #made = 0;
  /** Unique, as Electron's `webContents.id` is. */
  readonly id = ++FakeContents.#made;
  url = '';
  destroyed = false;
  loads: string[] = [];
  calls: string[] = [];
  openHandler:
    | ((details: { url: string; disposition: string }) => { action: string })
    | undefined;
  history = { back: false, forward: false };
  readonly navigationHistory = {
    canGoBack: () => this.history.back,
    canGoForward: () => this.history.forward,
    goBack: () => this.calls.push('back'),
    goForward: () => this.calls.push('forward'),
    getActiveIndex: () => this.entries.index,
    getEntryAtIndex: () => ({ url: this.url, title: this.entryTitle }),
    getAllEntries: () => this.entries.list,
    restore: (history: { entries: unknown[]; index?: number }) => {
      this.restored.push(history);
      return Promise.resolve();
    },
  };
  /** The page's whole history, as `getAllEntries` gives it. */
  entries: {
    list: { url: string; title: string; pageState?: string }[];
    index: number;
  } = { list: [], index: 0 };
  /** Histories `restore` was asked to load. */
  restored: { entries: unknown[]; index?: number }[] = [];
  /** The current history entry's title: empty until the page gives one. */
  entryTitle = '';
  loadURL(url: string) {
    this.loads.push(url);
    return Promise.resolve();
  }
  getURL = () => this.url;
  focus = () => this.calls.push('focus');
  sent: { type: string; keyCode: string; modifiers: string[] }[] = [];
  sendInputEvent(input: {
    type: string;
    keyCode: string;
    modifiers: string[];
  }) {
    this.sent.push(input);
  }
  reload = () => this.calls.push('reload');
  stop = () => this.calls.push('stop');
  close = () => {
    this.destroyed = true;
    this.calls.push('close');
  };
  isDestroyed = () => this.destroyed;
  /** What the page's isolated world gives back for a script. */
  scriptAnswer: Promise<unknown> = Promise.resolve(undefined);
  scripts: { world: number; code: string }[] = [];
  executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]) {
    this.scripts.push(...scripts.map(({ code }) => ({ world, code })));
    return this.scriptAnswer;
  }
  setWindowOpenHandler(handler: FakeContents['openHandler']) {
    this.openHandler = handler;
  }
  finds: { text: string; forward: boolean; findNext: boolean }[] = [];
  findInPage(text: string, options: { forward: boolean; findNext: boolean }) {
    this.finds.push({ text, ...options });
    return this.finds.length;
  }
  stopFindInPage = (action: string) => this.calls.push(`stop-find:${action}`);
  /** Right-click menu actions run in the page, as `name:argument`. */
  menuCalls: string[] = [];
  copyImageAt = (x: number, y: number) =>
    this.menuCalls.push(`copy-image:${x},${y}`);
  downloadURL = (url: string) => this.menuCalls.push(`download:${url}`);
  cut = () => this.menuCalls.push('cut');
  copy = () => this.menuCalls.push('copy');
  paste = () => this.menuCalls.push('paste');
  selectAll = () => this.menuCalls.push('selectAll');
  replaceMisspelling = (word: string) => this.menuCalls.push(`replace:${word}`);
  readonly session = {
    addWordToSpellCheckerDictionary: (word: string) =>
      this.menuCalls.push(`dictionary:${word}`),
  };
  /** Playing sound now, as `isCurrentlyAudible` says. */
  audible = false;
  isCurrentlyAudible = () => this.audible;
  /** Muted, as `setAudioMuted` last said. */
  audioMuted = false;
  setAudioMuted = (muted: boolean) => {
    this.audioMuted = muted;
  };
  devToolsOpen = false;
  isDevToolsOpened = () => this.devToolsOpen;
  openDevTools = (options: { mode: string }) => {
    this.devToolsOpen = true;
    this.menuCalls.push(`devtools:${options.mode}`);
  };
  inspectElement = (x: number, y: number) =>
    this.menuCalls.push(`inspect:${x},${y}`);
  /** The page's own title. */
  title = '';
  getTitle = () => this.title;
  /** How the next print dialog ends, as Chromium reports it. */
  printResult: [printed: boolean, reason: string] = [true, ''];
  print = (
    options: { printBackground?: boolean },
    done: (printed: boolean, reason: string) => void,
  ) => {
    this.menuCalls.push(`print:${String(options.printBackground)}`);
    done(...this.printResult);
  };
  /** What `printToPDF` answers; it records its options. */
  pdf: Promise<Uint8Array> = Promise.resolve(new Uint8Array([37, 80, 68, 70]));
  pdfOptions: object[] = [];
  printToPDF = (options: object) => {
    this.pdfOptions.push(options);
    return this.pdf;
  };
  zoomFactor = 1;
  setZoomFactor(factor: number) {
    this.zoomFactor = factor;
  }
}

export class FakeView {
  readonly webContents = new FakeContents();
  readonly profile: string;
  /** Made for an agent's tab, as `createView` was told. */
  readonly byAgent: boolean;
  constructor(profile: string, byAgent = false) {
    this.profile = profile;
    this.byAgent = byAgent;
  }
  visible = true;
  bounds: unknown;
  setVisible(visible: boolean) {
    this.visible = visible;
  }
  setBounds(bounds: unknown) {
    this.bounds = bounds;
  }
}

/** The fake as the `WebContentsView` code under test takes. */
export function asView(view: FakeView): WebContentsView {
  // The fake stands in for the few parts of Electron's types used here.
  return view as unknown as WebContentsView;
}
