import { siteOf, type BrowserState, type BrowserTab } from './browser-state.ts';
import { profileForNewTab } from './profiles.ts';
import type { MutedSites } from './muted-sites.ts';
import type { TabSwitch } from './shortcuts.ts';

/** Most tabs one window keeps open; opening more is refused. */
export const MAX_TABS = 50;

/** How far the next and previous tab keys move. */
const STEPS: Partial<Record<TabSwitch, 1 | -1>> = {
  'next-tab': 1,
  'previous-tab': -1,
};

interface TabSound {
  sites: MutedSites;
  setMuted(id: string, muted: boolean): void;
  sync(): void;
}

/** One window's tabs, their order, selection and sound. */
export class TabList {
  #tabs: BrowserTab[] = [];
  #activeId: string | undefined;
  #version = 0;
  #nextId = 1;
  readonly #selected = new Set<string>();
  readonly #mutedTabs = new Set<string>();
  readonly #sound: TabSound | undefined;
  readonly #stop: (() => void) | undefined;

  constructor(sound?: TabSound) {
    this.#sound = sound;
    this.#stop = sound?.sites.onChange((site) => {
      if (this.#refreshSite(site)) sound.sync();
    });
  }

  dispose(): void {
    this.#stop?.();
  }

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
      /** Pinned tabs stay before the others; the place is kept within them. */
      pinned?: boolean;
    } = {},
  ): BrowserTab | undefined {
    if (this.#tabs.length >= MAX_TABS) return undefined;
    const id = `tab-${this.#nextId++}`;
    const tab: BrowserTab = {
      id,
      url: options.url ?? '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: undefined,
      certificate: undefined,
      byAgent: options.byAgent ?? false,
      profile: options.profile ?? profileForNewTab(this.#activeProfile()),
      zoom: 100,
      found: undefined,
      permission: undefined,
      signIn: undefined,
      pinned: options.pinned ?? false,
      pageId: undefined,
      asleep: false,
      audible: false,
      ...this.#siteSound(id, options.url ? siteOf(options.url) : undefined),
    };
    const active = this.#tabs.findIndex((t) => t.id === this.#activeId);
    const at = options.at ?? (active < 0 ? this.#tabs.length : active + 1);
    this.#tabs.splice(this.#placeFor(tab.pinned, at), 0, tab);
    if (!options.background || !this.#activeId) {
      this.#selected.clear();
      this.#activeId = tab.id;
    }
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
    this.#mutedTabs.delete(id);
    this.#selected.delete(id);
    if (this.#activeId === id) {
      this.#selected.clear();
      this.#activeId = (this.#tabs[at] ?? this.#tabs[at - 1])?.id;
    }
    this.#version++;
    return true;
  }

  /** Shows a tab; false when there is no such tab. */
  select(id: string): boolean {
    if (!this.get(id)) return false;
    if (this.#activeId !== id || this.#selected.size) {
      this.#selected.clear();
      this.#activeId = id;
      this.#version++;
    }
    return true;
  }

  /** Pick extra tabs without loading them or changing the page on screen. */
  pick(id: string, range: boolean): void {
    const active = this.#activeId;
    if (!active || !this.get(id) || (!range && id === active)) return;
    if (range) {
      this.#selected.clear();
      const from = this.indexOf(active);
      const to = this.indexOf(id);
      for (const tab of this.#tabs.slice(
        Math.min(from, to),
        Math.max(from, to) + 1,
      )) {
        if (tab.id !== active) this.#selected.add(tab.id);
      }
    } else if (!this.#selected.delete(id)) this.#selected.add(id);
    this.#version++;
  }

  /** A menu outside the selection acts on its own tab only. */
  selection(id: string): BrowserTab[] {
    const included = (tabId: string) =>
      tabId === this.#activeId || this.#selected.has(tabId);
    return this.#tabs.filter((tab) =>
      included(id) ? included(tab.id) : tab.id === id,
    );
  }

  /** Unmuting a single tab on a muted site lasts until it leaves that host. */
  mute(id: string, muted: boolean): void {
    const tab = this.get(id);
    if (!tab || tab.muted === muted) return;
    if (muted && !tab.siteMuted) this.#mutedTabs.add(id);
    else this.#mutedTabs.delete(id);
    this.update(id, { muted });
  }

  /** A menu or command may still name the site shown before a navigation. */
  muteSite(id: string, site: string, muted: boolean): void {
    const tab = this.get(id);
    if (tab && siteOf(tab.url) === site) this.#sound?.sites.set(site, muted);
  }

  /** A site change never clears an independent tab mute. */
  #refreshSite(site: string): boolean {
    let changed = false;
    for (const tab of this.#tabs) {
      if (siteOf(tab.url) !== site) continue;
      if (this.update(tab.id, this.#siteSound(tab.id, site))) changed = true;
    }
    return changed;
  }

  #siteSound(id: string, site: string | undefined) {
    const siteMuted = !!site && !!this.#sound?.sites.has(site);
    return { siteMuted, muted: siteMuted || this.#mutedTabs.has(id) };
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

  /**
   * Moves a tab to place `to` (from 0), kept among the pinned tabs when it
   * is pinned and after them when not. False when nothing moved.
   */
  move(id: string, to: number): boolean {
    const from = this.indexOf(id);
    const tab = this.#tabs[from];
    if (!tab) return false;
    this.#tabs.splice(from, 1);
    const at = this.#placeFor(tab.pinned, to);
    this.#tabs.splice(at, 0, tab);
    if (at === from) return false;
    this.#version++;
    return true;
  }

  /**
   * Moves a tab before or `after` tab `over`, when both are pinned or both
   * not; false when nothing moved.
   */
  moveBeside(id: string, over: string, after: boolean): boolean {
    const from = this.indexOf(id);
    const target = this.indexOf(over);
    if (from < 0 || target < 0 || from === target) return false;
    if (this.#tabs[from]!.pinned !== this.#tabs[target]!.pinned) return false;
    // Taken out first, the tabs after it move one place left.
    return this.move(id, target + (after ? 1 : 0) - (from < target ? 1 : 0));
  }

  /** Moves a tab one place left or right, within its group. */
  step(id: string, step: 1 | -1): boolean {
    return this.move(id, Math.max(0, this.indexOf(id) + step));
  }

  /**
   * Pins a tab, after the other pinned tabs, or unpins it, first after
   * them. False when it already was, or there is no such tab.
   */
  pin(id: string, pinned: boolean): boolean {
    const tab = this.get(id);
    if (!tab || tab.pinned === pinned) return false;
    const at = this.#tabs.indexOf(tab);
    this.#tabs[at] = { ...tab, pinned };
    // Kept within its group, so last of the pinned or first of the others.
    this.move(id, pinned ? this.#tabs.length : 0);
    this.#version++;
    return true;
  }

  /** How many tabs at the start of the row are pinned. */
  #pinnedCount(): number {
    const first = this.#tabs.findIndex((tab) => !tab.pinned);
    return first < 0 ? this.#tabs.length : first;
  }

  /**
   * Place `at` kept within the tabs a tab belongs with, once it is out of
   * the row: among the pinned tabs, or after them.
   */
  #placeFor(pinned: boolean, at: number): number {
    const pinnedCount = this.#pinnedCount();
    return pinned
      ? Math.max(0, Math.min(at, pinnedCount))
      : Math.max(pinnedCount, Math.min(at, this.#tabs.length));
  }

  /** Changes a tab's fields; false when nothing changed. */
  update(
    id: string,
    change: Partial<Omit<BrowserTab, 'id' | 'pinned'>>,
  ): boolean {
    const at = this.#tabs.findIndex((tab) => tab.id === id);
    const tab = this.#tabs[at];
    if (!tab) return false;
    const next = { ...tab, ...change };
    const keys = Object.keys(change) as (keyof typeof change)[];
    if (keys.every((key) => next[key] === tab[key])) return false;
    if (change.url !== undefined && change.url !== tab.url) {
      const site = siteOf(change.url);
      if (site !== siteOf(tab.url))
        Object.assign(next, this.#siteSound(id, site));
    }
    this.#tabs[at] = next;
    if (tab.muted !== next.muted) this.#sound?.setMuted(id, next.muted);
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
      ...(this.#selected.size && this.#activeId
        ? { selected: [this.#activeId, ...this.#selected] }
        : {}),
    };
  }
}
