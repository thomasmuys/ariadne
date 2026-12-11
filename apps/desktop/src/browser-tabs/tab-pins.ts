import type { MenuItemConstructorOptions } from 'electron';
import { webUrl } from './address.ts';
import type { BrowserTab } from './browser-state.ts';
import { MAX_ENTRY_URL_LENGTH } from './closed-tabs.ts';
import { isProfileId } from './profiles.ts';
import { MAX_TABS } from './tab-list.ts';

/** A pinned tab as kept for the next start: its page and its profile. */
export interface PinnedTab {
  url: string;
  profile: string;
}

/** Longest file of pinned tabs read: `MAX_TABS` of the longest addresses fit. */
export const MAX_PINNED_FILE_CHARS = MAX_TABS * (MAX_ENTRY_URL_LENGTH + 100);

/** Where the pinned tabs are kept between starts. */
export interface PinStore {
  load(): unknown;
  save(data: { tabs: PinnedTab[] }): void;
  /** Whether a profile still exists; a deleted one's tabs don't come back. */
  known(profile: string): boolean;
}

/**
 * The pinned tabs of a file that may be old, broken or edited by hand:
 * web pages only, in profiles named the way profiles are, `MAX_TABS` at most.
 */
export function parsePinnedTabs(value: unknown): PinnedTab[] {
  const tabs = (value as { tabs?: unknown } | undefined)?.tabs;
  if (!Array.isArray(tabs)) return [];
  const pinned: PinnedTab[] = [];
  for (const entry of tabs.slice(0, MAX_TABS) as unknown[]) {
    const { url, profile } = (entry ?? {}) as Record<string, unknown>;
    if (typeof url !== 'string' || url.length > MAX_ENTRY_URL_LENGTH) continue;
    const checked = webUrl(url);
    if (checked && isProfileId(profile)) pinned.push({ url: checked, profile });
  }
  return pinned;
}

/** The pinned tabs to keep from a window's tabs, in order; those with no page are left out. */
export function pinnedToKeep(tabs: readonly BrowserTab[]): PinnedTab[] {
  return tabs
    .filter(
      (tab) => tab.pinned && tab.url && tab.url.length <= MAX_ENTRY_URL_LENGTH,
    )
    .map(({ url, profile }) => ({ url, profile }));
}

/**
 * Keeps a window's pinned tabs in their store whenever they change, so they
 * open again at the next start. A failed save is only said in the log: the
 * tabs stay pinned for this session.
 */
export class TabPins {
  readonly #store: PinStore | undefined;
  #kept = '';

  constructor(store: PinStore | undefined) {
    this.#store = store;
  }

  /** The tabs kept at the last start, to open pinned again. */
  load(): PinnedTab[] {
    const store = this.#store;
    if (!store) return [];
    const tabs = parsePinnedTabs(store.load());
    this.#kept = JSON.stringify(tabs);
    return tabs.filter((tab) => store.known(tab.profile));
  }

  /** Saves the pinned tabs among `tabs` when they changed since the last save. */
  keep(tabs: readonly BrowserTab[]): void {
    if (!this.#store) return;
    const pinned = pinnedToKeep(tabs);
    const text = JSON.stringify(pinned);
    if (text === this.#kept) return;
    this.#kept = text;
    try {
      this.#store.save({ tabs: pinned });
    } catch (error) {
      console.warn('Could not save the pinned tabs', error);
    }
  }
}

/** What a tab's right-click menu does. */
export type TabMenuAction = 'pin' | 'unpin' | 'close';

/**
 * A tab's right-click menu: Pin tab or Unpin tab, then Close tab. An
 * agent's tab can't be pinned: it would come back at every start.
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
  if (items.length) items.push({ type: 'separator' });
  items.push({ label: 'Close tab', click: () => run('close') });
  return items;
}
