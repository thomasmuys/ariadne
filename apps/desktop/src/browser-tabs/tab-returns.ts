import type {
  BrowserAction,
  BrowserTab,
  ClosedTabEntry,
  TabActionType,
} from './browser-state.ts';
import { ClosedTabs, type TabHistory } from './closed-tabs.ts';
import { ASLEEP } from './tab-sleep.ts';
import type { TabList } from './tab-list.ts';
import { restoredFields, type Restored } from './tab-session.ts';

/** What bringing tabs back needs of their window (`WindowTabs`). */
export interface ReturningTabs {
  list: TabList;
  /** What a tab's page has of its history, or what it sleeps on. */
  historyOf: (id: string) => TabHistory | undefined;
  /** Gives a tab a page that loads `history`, Back and Forward included. */
  load: (tab: BrowserTab, history: TabHistory) => void;
  /** Lets a tab with no page sleep on `history` until it shows. */
  sleep: (id: string, history: TabHistory) => void;
  close: (id: string) => void;
  /** The tab's page takes the keyboard once it shows. */
  focusOnShow: (id: string) => void;
}

/**
 * Tabs that come back: the ones the user closed, with Ctrl+Shift+T, and a
 * window's tabs at the next start.
 */
export class TabReturns {
  readonly #tabs: ReturningTabs;
  /** Tabs the user closed, to reopen with Ctrl+Shift+T. */
  readonly #closed = new ClosedTabs();

  constructor(tabs: ReturningTabs) {
    this.#tabs = tabs;
  }

  /** A window's reopen of a closed tab, or else its close of tab `id`. */
  act(
    action:
      | Extract<BrowserAction, { type: 'reopen' }>
      | { type: TabActionType; id: string },
  ): void {
    if (action.type === 'reopen') this.reopen(action.closed, action.id);
    else this.closeByUser(action.id);
  }

  /** Closes a tab the user closed, keeping it to reopen. */
  closeByUser(id: string): void {
    const { list, historyOf, close } = this.#tabs;
    const tab = list.get(id);
    if (tab) this.#closed.remember(tab, list.indexOf(id), historyOf(id));
    close(id);
  }

  /**
   * Opens a closed tab again in its profile: the one closed last
   * (Ctrl+Shift+T) at its place, or the one named `id`. In place of tab
   * `replace` when that is a new tab that shows nothing yet, as a new tab's
   * Recently closed list does.
   */
  reopen(id?: string, replace?: string): void {
    const closed =
      id === undefined ? this.#closed.takeLast() : this.#closed.take(id);
    if (!closed) return;
    const { list } = this.#tabs;
    const blank = replace === undefined ? undefined : list.get(replace);
    const inPlace = blank && !blank.url && !blank.pinned ? blank : undefined;
    const { profile, pinned, history } = closed;
    const at = inPlace ? list.indexOf(inPlace.id) : closed.place;
    // The user opens it again, so it is theirs now, even if an agent's before.
    const tab = list.open({ profile, at, pinned });
    if (!tab) {
      this.#closed.putBack(closed);
      return;
    }
    const url = history.entries[history.index]?.url ?? '';
    list.update(tab.id, { url });
    this.#tabs.load(tab, history);
    this.#tabs.focusOnShow(tab.id);
    if (inPlace) this.#tabs.close(inPlace.id);
  }

  /** The closed tabs that can open again, the newest first. */
  closed(): ClosedTabEntry[] {
    return this.#closed.list();
  }

  /** Forgets the closed tabs of a profile that is being deleted. */
  dropProfile(profile: string): void {
    this.#closed.dropProfile(profile);
  }

  /**
   * Opens the tabs kept from the last start in their order and profile:
   * pinned tabs load, as they never sleep, and the others sleep on their
   * history until they show.
   */
  restore({ tabs, active, newTab }: Restored): void {
    const { list } = this.#tabs;
    const ids = tabs.map((saved) => {
      const { profile, pinned, history } = saved;
      const at = list.size;
      const tab = list.open({ profile, pinned, at, background: true });
      if (!tab) return undefined;
      list.update(tab.id, restoredFields(saved));
      if (pinned) this.#tabs.load(tab, history);
      else {
        this.#tabs.sleep(tab.id, history);
        list.update(tab.id, ASLEEP);
      }
      return tab.id;
    });
    const shown = ids[active];
    if (newTab) list.open({});
    else if (shown) list.select(shown);
  }
}
