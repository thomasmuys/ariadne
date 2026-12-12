import type { BrowserTab } from './browser-state.ts';
import { closedHistory, type TabHistory } from './closed-tabs.ts';

/** How long a tab goes unused before its page is freed. */
const SLEEP_AFTER_MS = 30 * 60 * 1000;
/** How often tabs are looked at; a tab sleeps at most this late. */
export const SLEEP_CHECK_MS = 60 * 1000;

/** A sleeping tab's fields: no page, so nothing loading or found in it. */
export const ASLEEP: Partial<BrowserTab> = {
  pageId: undefined,
  asleep: true,
  loading: false,
  audible: false,
  found: undefined,
};

/** What `TabSleep` reads and does of one window's tabs. */
export interface SleepingTabs {
  tabs(): readonly BrowserTab[];
  /** The window's active tab, which never sleeps. */
  activeId(): string | undefined;
  /**
   * Whether a tab's page is in use where the user can't see it: playing
   * sound, or with DevTools open. False when it has no page.
   */
  busy(id: string): boolean;
  /** The history of the tab's page; undefined when it has none. */
  history(id: string): TabHistory | undefined;
  /** Frees the tab's page; the tab stays in the row. */
  free(id: string): void;
  /** Gives a sleeping tab a page again, loading `history`. */
  wake(tab: BrowserTab, history: TabHistory): void;
  now(): number;
}

/**
 * Puts tabs nobody used for `SLEEP_AFTER_MS` to sleep: their page is freed
 * and its history kept, to load again when the tab shows. A tab is in use
 * while it is the window's active tab, plays sound or has been given the camera, microphone or
 * screen (a call) since its page loaded. Pinned tabs, agents' tabs and tabs
 * asking the user something never sleep.
 */
export class TabSleep {
  readonly #tabs: SleepingTabs;
  /** When each tab was last in use; tabs not here count from when first seen. */
  readonly #lastUsed = new Map<string, number>();
  /** Tabs whose page got the camera, microphone or screen. */
  readonly #inCall = new Set<string>();
  /** Sleeping tabs' history, to load again when they show. */
  readonly #asleep = new Map<string, TabHistory>();
  readonly #timer: NodeJS.Timeout;

  constructor(tabs: SleepingTabs) {
    this.#tabs = tabs;
    this.#timer = setInterval(() => this.check(), SLEEP_CHECK_MS);
    // The check never keeps the app (or a test) running.
    this.#timer.unref();
  }

  /** True while the tab sleeps. */
  asleep(id: string): boolean {
    return this.#asleep.has(id);
  }

  /** A sleeping tab's history, to reopen it once closed. */
  history(id: string): TabHistory | undefined {
    return this.#asleep.get(id);
  }

  /** A tab restored at start, with no page: it sleeps on `history` until it shows. */
  restored(id: string, history: TabHistory): void {
    this.#asleep.set(id, history);
  }

  /** The tab's page got the camera, microphone or screen: it is in a call. */
  inCall(id: string): void {
    this.#inCall.add(id);
  }

  /** The tab shows a new document, which is in no call yet. */
  newDocument(id: string): void {
    this.#inCall.delete(id);
  }

  /** The tab shows: it is in use, and wakes if it sleeps. */
  shown(id: string): void {
    const history = this.#asleep.get(id);
    const tab = this.#tabs.tabs().find((candidate) => candidate.id === id);
    if (history && tab) {
      this.#asleep.delete(id);
      this.#tabs.wake(tab, history);
    }
    this.#lastUsed.set(id, this.#tabs.now());
  }

  /** The tab closed, or gets a new page of its own (an address typed in it). */
  forget(id: string): void {
    this.#lastUsed.delete(id);
    this.#inCall.delete(id);
    this.#asleep.delete(id);
  }

  /** Puts every tab unused for `SLEEP_AFTER_MS` to sleep. */
  check(): void {
    const now = this.#tabs.now();
    const activeId = this.#tabs.activeId();
    for (const tab of this.#tabs.tabs()) {
      const { id } = tab;
      if (this.#asleep.has(id)) continue;
      // A tab that can't sleep now (pinned, asking) counts from when it can.
      const busy =
        id === activeId ||
        !this.#canSleep(tab) ||
        this.#inCall.has(id) ||
        this.#tabs.busy(id);
      const last = this.#lastUsed.get(id);
      if (busy || last === undefined) this.#lastUsed.set(id, now);
      else if (now - last >= SLEEP_AFTER_MS) this.#sleep(tab);
    }
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  #canSleep(tab: BrowserTab): boolean {
    return (
      !tab.pinned &&
      !tab.byAgent &&
      !tab.permission &&
      !tab.signIn &&
      !tab.error &&
      tab.pageId !== undefined
    );
  }

  /** Frees the tab's page, unless it shows no web page to load again. */
  #sleep({ id, url }: BrowserTab): void {
    const page = this.#tabs.history(id);
    // Kept as a closed tab's is: web pages only, page state capped.
    const history = page && closedHistory(page.entries, page.index, url);
    if (!history) {
      // Nothing to load again: it stays awake, and is looked at later.
      this.#lastUsed.set(id, this.#tabs.now());
      return;
    }
    this.#asleep.set(id, history);
    this.#inCall.delete(id);
    this.#tabs.free(id);
  }
}
