import type { BrowserState, BrowserTab } from './browser-state.ts';
import { profileForNewTab } from './profiles.ts';
import type { TabSwitch } from './shortcuts.ts';

/** Most tabs one window keeps open; opening more is refused. */
export const MAX_TABS = 50;

/** How far the next and previous tab keys move. */
const STEPS: Partial<Record<TabSwitch, 1 | -1>> = {
  'next-tab': 1,
  'previous-tab': -1,
};

/**
 * One window's tabs in order and which one shows. Pure, so the rules for
 * where a tab opens and which one shows after a close are tested on their own.
 */
export class TabList {
  #tabs: BrowserTab[] = [];
  #activeId: string | undefined;
  #version = 0;
  #nextId = 1;

  get activeId(): string | undefined {
    return this.#activeId;
  }

  get size(): number {
    return this.#tabs.length;
  }

  get(id: string): BrowserTab | undefined {
    return this.#tabs.find((tab) => tab.id === id);
  }

  /** Where a tab is in the row, from 0; -1 when there is no such tab. */
  indexOf(id: string): number {
    return this.#tabs.findIndex((tab) => tab.id === id);
  }

  /**
   * Adds a tab right after the active one, or at place `at`, and returns
   * it, or undefined when the window has `MAX_TABS` already. A background
   * tab leaves the active one showing.
   */
  open(
    options: {
      url?: string;
      background?: boolean;
      byAgent?: boolean;
      /** The tab's profile; by default the one `profileForNewTab` picks. */
      profile?: string;
      /** Its place in the row, from 0; past the end means last. */
      at?: number;
    } = {},
  ): BrowserTab | undefined {
    if (this.#tabs.length >= MAX_TABS) return undefined;
    const tab: BrowserTab = {
      id: `tab-${this.#nextId++}`,
      url: options.url ?? '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: undefined,
      byAgent: options.byAgent ?? false,
      profile: options.profile ?? profileForNewTab(this.#activeProfile()),
      zoom: 100,
      found: undefined,
      permission: undefined,
    };
    const active = this.#tabs.findIndex((t) => t.id === this.#activeId);
    const at = options.at ?? (active < 0 ? this.#tabs.length : active + 1);
    this.#tabs.splice(Math.max(0, at), 0, tab);
    if (!options.background || !this.#activeId) this.#activeId = tab.id;
    this.#version++;
    return tab;
  }

  /**
   * Removes a tab. When it was the active one, the tab to its right shows,
   * or the one to its left when it was last. False when there is no such tab.
   */
  close(id: string): boolean {
    const at = this.#tabs.findIndex((tab) => tab.id === id);
    if (at < 0) return false;
    this.#tabs.splice(at, 1);
    if (this.#activeId === id) {
      this.#activeId = (this.#tabs[at] ?? this.#tabs[at - 1])?.id;
    }
    this.#version++;
    return true;
  }

  /** Shows a tab; false when there is no such tab. */
  select(id: string): boolean {
    if (!this.get(id)) return false;
    if (this.#activeId !== id) {
      this.#activeId = id;
      this.#version++;
    }
    return true;
  }

  /**
   * Shows the tab a key asks for: the next or previous one, going round
   * from the last to the first, the one at a place (from 1) or the last
   * one. False when there is no tab there.
   */
  switchTo(key: TabSwitch): boolean {
    const tabs = this.#tabs;
    const step = STEPS[key];
    const at = this.indexOf(this.#activeId ?? '');
    let place: number;
    if (step) place = at < 0 ? -1 : (at + step + tabs.length) % tabs.length;
    else if (key === 'last-tab') place = tabs.length - 1;
    else place = Number(key.slice('tab-'.length)) - 1;
    const tab = tabs[place];
    return tab ? this.select(tab.id) : false;
  }

  /** Changes a tab's fields; false when nothing changed. */
  update(id: string, change: Partial<Omit<BrowserTab, 'id'>>): boolean {
    const at = this.#tabs.findIndex((tab) => tab.id === id);
    const tab = this.#tabs[at];
    if (!tab) return false;
    const next = { ...tab, ...change };
    const keys = Object.keys(change) as (keyof typeof change)[];
    if (keys.every((key) => next[key] === tab[key])) return false;
    this.#tabs[at] = next;
    this.#version++;
    return true;
  }

  #activeProfile(): string | undefined {
    return this.#tabs.find((tab) => tab.id === this.#activeId)?.profile;
  }

  state(): BrowserState {
    return {
      version: this.#version,
      tabs: this.#tabs.map((tab) => ({ ...tab })),
      activeId: this.#activeId,
    };
  }
}
