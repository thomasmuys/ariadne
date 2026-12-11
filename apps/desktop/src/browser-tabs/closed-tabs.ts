import { webUrl } from './address.ts';
import type { BrowserTab, ClosedTabEntry } from './browser-state.ts';

/** Most closed tabs a window keeps to reopen (Ctrl+Shift+T). */
export const MAX_CLOSED_TABS = 20;
/** Most history entries kept per closed tab, around the page it showed. */
export const MAX_CLOSED_ENTRIES = 50;
/**
 * Largest page state kept for one entry (scroll position, form values and
 * the page's own `history.state`, which a page can make large).
 */
export const MAX_PAGE_STATE_LENGTH = 256 * 1024;
/**
 * Most page state kept for one closed tab in all: the shown entry's first,
 * then its nearest neighbours', so 20 closed tabs stay small.
 */
export const MAX_TAB_STATE_LENGTH = 1024 * 1024;
/** Longest address kept; a longer entry is left out (Chromium takes 2 MB). */
export const MAX_ENTRY_URL_LENGTH = 8 * 1024;
/** Longest entry title kept, as for tabs. */
const MAX_TITLE_LENGTH = 500;

/** One page in a tab's history, as Electron's `NavigationEntry` has it. */
export interface HistoryEntry {
  url: string;
  title: string;
  pageState?: string;
}

/** A tab's pages, and which of them it showed. */
export interface TabHistory {
  entries: HistoryEntry[];
  index: number;
}

/** A tab the user closed, kept so it can open again where it was. */
export interface ClosedTab {
  /** Names it while kept, so a window can ask for this one. */
  id: string;
  profile: string;
  /** Its place in the row when it closed, from 0. */
  place: number;
  /** It was pinned, and opens pinned again. */
  pinned: boolean;
  /** Never empty: at least the page the tab showed. */
  history: TabHistory;
}

/**
 * The tabs a window's user closed, newest last, for Ctrl+Shift+T. Kept for
 * the session only, `MAX_CLOSED_TABS` at most.
 */
export class ClosedTabs {
  #tabs: ClosedTab[] = [];
  #next = 1;

  get size(): number {
    return this.#tabs.length;
  }

  /**
   * Keeps a tab the user is closing, at `place` in the row, with what its
   * page has of its history; a tab that showed no web page is not kept.
   */
  remember(tab: BrowserTab, place: number, page: TabHistory | undefined): void {
    const { entries, index } = page ?? { entries: [], index: 0 };
    const history = closedHistory(entries, index, tab.url);
    if (!history) return;
    const { profile, pinned } = tab;
    const id = `closed-${this.#next++}`;
    this.#tabs.push({ id, profile, place, pinned, history });
    if (this.#tabs.length > MAX_CLOSED_TABS) this.#tabs.shift();
  }

  /** The tab closed last, taken off the list. */
  takeLast(): ClosedTab | undefined {
    return this.#tabs.pop();
  }

  /** The closed tab named `id`, taken off the list, if still kept. */
  take(id: string): ClosedTab | undefined {
    const at = this.#tabs.findIndex((tab) => tab.id === id);
    return at === -1 ? undefined : this.#tabs.splice(at, 1)[0];
  }

  /** What each kept tab showed when it closed, the newest first. */
  list(): ClosedTabEntry[] {
    return this.#tabs.toReversed().map(({ id, profile, history }) => {
      const shown = history.entries[history.index] ?? history.entries[0];
      return { id, profile, url: shown?.url ?? '', title: shown?.title ?? '' };
    });
  }

  /** Puts back a tab `takeLast` or `take` gave that could not open. */
  putBack(tab: ClosedTab): void {
    this.#tabs.push(tab);
  }

  /** Forgets the tabs of a profile that is being deleted. */
  dropProfile(profile: string): void {
    this.#tabs = this.#tabs.filter((tab) => tab.profile !== profile);
  }
}

/**
 * The part of a tab's history worth reopening: its web pages only, at most
 * `MAX_CLOSED_ENTRIES` around the one shown, with page state kept within
 * `stateBudget` characters, nearest the shown entry first, and titles cut.
 * Falls back to `url` alone when no entry is left (a page that stopped or
 * never loaded); undefined when that isn't a web page either.
 */
export function closedHistory(
  entries: readonly HistoryEntry[],
  index: number,
  url: string,
  stateBudget = MAX_TAB_STATE_LENGTH,
): TabHistory | undefined {
  const kept: HistoryEntry[] = [];
  let shown = -1;
  entries.forEach((entry, at) => {
    if (entry.url.length > MAX_ENTRY_URL_LENGTH || !webUrl(entry.url)) return;
    if (at <= index) shown = kept.length;
    kept.push(trimEntry(entry));
  });
  if (kept.length === 0) {
    const page = url.length <= MAX_ENTRY_URL_LENGTH ? webUrl(url) : undefined;
    return page ? { entries: [{ url: page, title: '' }], index: 0 } : undefined;
  }
  const shownAt = Math.max(0, shown);
  const start = Math.min(
    Math.max(0, shownAt - Math.floor(MAX_CLOSED_ENTRIES / 2)),
    Math.max(0, kept.length - MAX_CLOSED_ENTRIES),
  );
  const window = kept.slice(start, start + MAX_CLOSED_ENTRIES);
  return {
    entries: withinBudget(window, shownAt - start, stateBudget),
    index: shownAt - start,
  };
}

function trimEntry({ url, title, pageState }: HistoryEntry): HistoryEntry {
  const entry = { url, title: title.slice(0, MAX_TITLE_LENGTH) };
  return pageState && pageState.length <= MAX_PAGE_STATE_LENGTH
    ? { ...entry, pageState }
    : entry;
}

/**
 * Drops page state past `budget` characters, keeping the shown entry's and
 * then the nearest ones' first.
 */
function withinBudget(
  entries: HistoryEntry[],
  shown: number,
  budget: number,
): HistoryEntry[] {
  const byDistance = entries
    .map((entry, at) => ({ at, length: entry.pageState?.length ?? 0 }))
    .sort((a, b) => Math.abs(a.at - shown) - Math.abs(b.at - shown));
  let left = budget;
  const dropped = new Set<number>();
  for (const { at, length } of byDistance) {
    if (length <= left) left -= length;
    else dropped.add(at);
  }
  return entries.map((entry, at) =>
    dropped.has(at) ? { url: entry.url, title: entry.title } : entry,
  );
}
