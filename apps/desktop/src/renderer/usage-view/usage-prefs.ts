import {
  UsageBreakdownBy,
  UsageRange,
  type UsageFilter,
} from '@ariadne/contracts';
import { VIEW_TABS, type UsageTab, type ViewTab } from './usage-figures.ts';
import { parseFilter } from './usage-filters.ts';

/** Where the Usage view keeps what was chosen last, across restarts. */
export const USAGE_RANGE_KEY = 'ariadne.usage.range';
export const USAGE_TAB_KEY = 'ariadne.usage.tab';
export const USAGE_FILTER_KEY = 'ariadne.usage.filter';
export const USAGE_BY_KEY = 'ariadne.usage.breakdown';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

/** What `key` holds, or null when storage can't be read. */
function read(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    // Storage unavailable: start on the default.
    return null;
  }
}

function stored<T extends string>(
  storage: Storage,
  key: string,
  choices: readonly T[],
  fallback: T,
): T {
  const value = read(storage, key);
  return choices.find((choice) => choice === value) ?? fallback;
}

function remember(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice holds until the window closes.
  }
}

/**
 * The Usage view's range, tab, breakdown and filters: the last ones
 * chosen, kept as each changes.
 */
export class UsagePrefs {
  readonly #storage: Storage;
  #range: UsageRange;
  #tab: ViewTab;
  #by: UsageBreakdownBy;
  #filter: UsageFilter;

  constructor(storage: Storage) {
    this.#storage = storage;
    this.#range = stored(storage, USAGE_RANGE_KEY, UsageRange.options, '30d');
    this.#tab = stored(storage, USAGE_TAB_KEY, VIEW_TABS, 'cost');
    this.#by = stored(storage, USAGE_BY_KEY, UsageBreakdownBy.options, 'model');
    this.#filter = parseFilter(read(storage, USAGE_FILTER_KEY));
  }

  get range(): UsageRange {
    return this.#range;
  }

  set range(range: UsageRange) {
    this.#range = range;
    remember(this.#storage, USAGE_RANGE_KEY, range);
  }

  get tab(): ViewTab {
    return this.#tab;
  }

  set tab(tab: ViewTab) {
    this.#tab = tab;
    remember(this.#storage, USAGE_TAB_KEY, tab);
  }

  /** What the figures count in: the tab's, or cost behind the Limits tab. */
  get countIn(): UsageTab {
    return this.#tab === 'limits' ? 'cost' : this.#tab;
  }

  get by(): UsageBreakdownBy {
    return this.#by;
  }

  set by(by: UsageBreakdownBy) {
    this.#by = by;
    remember(this.#storage, USAGE_BY_KEY, by);
  }

  get filter(): UsageFilter {
    return this.#filter;
  }

  set filter(filter: UsageFilter) {
    this.#filter = filter;
    remember(this.#storage, USAGE_FILTER_KEY, JSON.stringify(filter));
  }

  /** What the host is asked for: everything but the tab. */
  get asked() {
    return { range: this.#range, filter: this.#filter, by: this.#by };
  }
}
