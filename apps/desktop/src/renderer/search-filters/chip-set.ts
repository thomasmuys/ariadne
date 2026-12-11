import {
  FILTER_NAMES,
  type FilterName,
  type SearchFilters,
} from './read-search-filters.ts';

/** A chip taken off, kept so undo can put it back. */
interface Removed {
  name: FilterName;
  filters: SearchFilters;
  /** The box as it was then: once it changes, undo is the box's again. */
  text: string;
}

/**
 * The filters in use as chips, in the order they were set (the last is
 * the one Backspace takes), and the one taken off last, for undo.
 */
export class ChipSet {
  #filters: SearchFilters = {};
  #order: FilterName[] = [];
  #removed: Removed | undefined;

  get filters(): SearchFilters {
    return this.#filters;
  }

  /** The names in use, the one set first first. */
  get order(): readonly FilterName[] {
    return this.#order;
  }

  /** Sets each filter `next` has, each moving to the end of the order. */
  set(next: SearchFilters): void {
    for (const name of FILTER_NAMES) {
      if (next[name] === undefined) continue;
      this.#filters = { ...this.#filters, [name]: next[name] };
      this.#order = [...this.#order.filter((each) => each !== name), name];
    }
  }

  /** Takes filter `name` off, keeping it for `undo` while `text` stays. */
  take(name: FilterName, text: string): void {
    const kept: SearchFilters = {};
    for (const each of this.#order) {
      if (each !== name) Object.assign(kept, { [each]: this.#filters[each] });
    }
    this.#removed = { name, filters: { [name]: this.#filters[name] }, text };
    this.#filters = kept;
    this.#order = this.#order.filter((each) => each !== name);
  }

  /**
   * Puts back the filter taken off last, if the box still holds `text`
   * as it did then. Returns its name, or undefined when there is none.
   */
  undo(text: string): FilterName | undefined {
    const removed = this.#removed;
    if (removed?.text !== text) return undefined;
    this.set(removed.filters);
    this.#removed = undefined;
    return removed.name;
  }

  clear(): void {
    this.#filters = {};
    this.#order = [];
    this.#removed = undefined;
  }
}
