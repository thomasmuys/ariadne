import type { BrowserState, BrowserTab } from './browser-state.ts';
import { ChoiceFile } from './choice-file.ts';
import {
  closedHistory,
  MAX_CLOSED_ENTRIES,
  MAX_ENTRY_URL_LENGTH,
  type HistoryEntry,
  type TabHistory,
} from './closed-tabs.ts';
import { isProfileId } from './profiles.ts';
import { MAX_TABS } from './tab-list.ts';

/**
 * What the browser shows when Ariadne starts (Settings › Browser): the tabs
 * it had, or a new tab after the pinned ones.
 */
export type OnStart = 'continue' | 'new-tab';

/** Continue where you left off, unless the user chose otherwise. */
export const DEFAULT_ON_START: OnStart = 'continue';

export const isOnStart = (value: unknown): value is OnStart =>
  value === 'continue' || value === 'new-tab';

/** The choice of what the browser shows at start, kept in a file. */
export class OnStartStore extends ChoiceFile<OnStart> {
  constructor(file: string) {
    super({ file, key: 'onStart', is: isOnStart, fallback: DEFAULT_ON_START });
  }
}

/**
 * Most page state (scroll, form values) kept per tab for the next start, so
 * a window of `MAX_TABS` tabs stays a few megabytes.
 */
export const MAX_SESSION_STATE_LENGTH = 64 * 1024;
/** Longest file of tabs read: `MAX_TABS` tabs of long histories fit. */
export const MAX_SESSION_FILE_CHARS = 32 * 1024 * 1024;
/**
 * How long changes gather before the tabs are saved: a page sends several
 * as it loads. A crash loses at most this much.
 */
export const SESSION_SAVE_DELAY_MS = 1000;
/** Longest tab title kept, as for closed tabs. */
const MAX_TITLE_LENGTH = 500;

/** A tab kept for the next start. */
export interface SessionTab {
  profile: string;
  pinned: boolean;
  title: string;
  /** Never empty: at least the page the tab showed. */
  history: TabHistory;
}

/** A window's tabs kept for the next start, in order. */
export interface Session {
  tabs: SessionTab[];
  /** Which of `tabs` was shown, or -1. */
  active: number;
}

/** What a window restores at start. */
export interface Restored extends Session {
  /** Open a new tab after the pinned ones and show it (Open a new tab). */
  newTab: boolean;
}

/** Where a window's tabs are kept between starts. */
export interface SessionStore {
  load(): unknown;
  save(session: Session): void;
  /** Whether a profile still exists; a deleted one's tabs don't come back. */
  known(profile: string): boolean;
  /** What Settings › Browser says to show at start. */
  onStart(): OnStart;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** History entries of a file, without the ones that aren't entries at all. */
function parseEntries(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: HistoryEntry[] = [];
  for (const entry of value.slice(0, MAX_CLOSED_ENTRIES) as unknown[]) {
    if (!isRecord(entry) || typeof entry.url !== 'string') continue;
    const { url, title, pageState } = entry;
    entries.push({
      url,
      title: typeof title === 'string' ? title : '',
      ...(typeof pageState === 'string' ? { pageState } : {}),
    });
  }
  return entries;
}

/**
 * A saved tab, checked as a closed tab's history is. An entry without
 * `pinned` comes from the pinned tabs' file of older builds, which kept
 * only `url` and `profile`.
 */
function parseTab(value: unknown): SessionTab | undefined {
  if (!isRecord(value) || !isProfileId(value.profile)) return undefined;
  const { profile, title, history, pinned } = value;
  const url = typeof value.url === 'string' ? value.url : '';
  const kept = isRecord(history)
    ? closedHistory(
        parseEntries(history.entries),
        typeof history.index === 'number' ? Math.floor(history.index) : 0,
        url,
        MAX_SESSION_STATE_LENGTH,
      )
    : closedHistory([], 0, url);
  if (!kept) return undefined;
  return {
    profile,
    pinned: typeof pinned === 'boolean' ? pinned : true,
    title: typeof title === 'string' ? title.slice(0, MAX_TITLE_LENGTH) : '',
    history: kept,
  };
}

/**
 * The tabs of a file that may be old, broken or edited by hand: web pages
 * only, in profiles named the way profiles are, `MAX_TABS` at most, pinned
 * ones first.
 */
export function parseSession(value: unknown): Session {
  if (!isRecord(value) || !Array.isArray(value.tabs)) {
    return { tabs: [], active: -1 };
  }
  const shown = typeof value.active === 'number' ? value.active : -1;
  const tabs: SessionTab[] = [];
  let active = -1;
  (value.tabs.slice(0, MAX_TABS) as unknown[]).forEach((entry, at) => {
    const tab = parseTab(entry);
    if (!tab) return;
    if (at === shown) active = tabs.length;
    tabs.push(tab);
  });
  return keepOrder(tabs, active);
}

/** Pinned tabs first, as a window keeps them; `active` follows its tab. */
function keepOrder(tabs: SessionTab[], active: number): Session {
  const shown = tabs[active];
  const ordered = [
    ...tabs.filter((tab) => tab.pinned),
    ...tabs.filter((tab) => !tab.pinned),
  ];
  return { tabs: ordered, active: shown ? ordered.indexOf(shown) : -1 };
}

/**
 * A window's tabs to keep: each of the user's tabs that shows a web page,
 * with its history (`historyOf`, which a sleeping tab keeps too). Agents'
 * tabs and new tabs are left out.
 */
export function sessionOf(
  { tabs, activeId }: BrowserState,
  historyOf: (id: string) => TabHistory | undefined,
): Session {
  const kept: SessionTab[] = [];
  let active = -1;
  for (const tab of tabs) {
    if (tab.byAgent || !tab.url || tab.url.length > MAX_ENTRY_URL_LENGTH) {
      continue;
    }
    const { entries, index } = historyOf(tab.id) ?? { entries: [], index: 0 };
    const history = closedHistory(
      entries,
      index,
      tab.url,
      MAX_SESSION_STATE_LENGTH,
    );
    if (!history) continue;
    if (tab.id === activeId) active = kept.length;
    const { profile, pinned, title } = tab;
    kept.push({ profile, pinned, title, history });
  }
  return { tabs: kept, active };
}

/** What a restored tab shows before its page loads: its page, title and history buttons. */
export function restoredFields({
  title,
  history,
}: SessionTab): Partial<BrowserTab> {
  const { entries, index } = history;
  return {
    url: entries[index]?.url ?? '',
    title: title || (entries[index]?.title ?? ''),
    canGoBack: index > 0,
    canGoForward: index < entries.length - 1,
  };
}

/**
 * Keeps a window's tabs in their store, a moment after they change, so they
 * open again at the next start, after an update or a crash too. A failed
 * save is only said in the log: the tabs stay open for this session.
 */
export class TabSession {
  readonly #store: SessionStore | undefined;
  readonly #read: () => Session;
  #kept = '';
  #timer: NodeJS.Timeout | undefined;

  /** `read` gives the window's tabs to keep (`sessionOf`). */
  constructor(store: SessionStore | undefined, read: () => Session) {
    this.#store = store;
    this.#read = read;
  }

  /**
   * The tabs to open at start: all of them, or only the pinned ones and a
   * new tab when Settings › Browser says Open a new tab. Tabs of deleted
   * profiles stay closed.
   */
  load(): Restored {
    const store = this.#store;
    if (!store) return { tabs: [], active: -1, newTab: false };
    const saved = parseSession(store.load());
    const continued = store.onStart() === 'continue';
    const shown = saved.tabs[saved.active];
    const tabs = saved.tabs.filter(
      (tab) => (continued || tab.pinned) && store.known(tab.profile),
    );
    return {
      tabs,
      active: shown ? tabs.indexOf(shown) : -1,
      newTab: !continued && tabs.length > 0,
    };
  }

  /** The tabs changed: saves them a moment later. */
  changed(): void {
    if (!this.#store || this.#timer) return;
    this.#timer = setTimeout(() => this.save(), SESSION_SAVE_DELAY_MS);
    // A pending save never keeps the app (or a test) running.
    this.#timer.unref();
  }

  /** Saves the tabs now, when they changed since the last save. */
  save(): void {
    this.stop();
    if (!this.#store) return;
    const session = this.#read();
    const text = JSON.stringify(session);
    if (text === this.#kept) return;
    this.#kept = text;
    try {
      this.#store.save(session);
    } catch (error) {
      console.warn('Could not save the browser tabs', error);
    }
  }

  /** Drops a pending save; the window is gone. */
  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
