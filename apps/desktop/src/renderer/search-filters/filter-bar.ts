import { button, el } from '../dom.ts';
import { icon } from '../icons.ts';
import { isMac } from '../shell.ts';
import { didAction } from '../tips/actions.ts';
import { ChipSet } from './chip-set.ts';
import {
  chipLabel,
  filterSuggestions,
  type FilterSuggestion,
} from './filter-words.ts';
import {
  FILTER_NAMES,
  readSearchFilters,
  withFound,
  withoutSettled,
  type FilterName,
  type FilterProject,
  type SearchFilters,
} from './read-search-filters.ts';

/** What to search for: the words typed and what the search keeps to. */
export interface FilteredQuery {
  words: string;
  filters: SearchFilters;
}

export interface FilterBarOptions {
  /** The search box. */
  input: HTMLInputElement;
  /** Projects `#Name` can pick; read each time the box is. */
  projects(): readonly FilterProject[];
  /** After a chip changed the filters: search again. */
  onChange(): void;
  now?: () => Date;
}

export interface FilterBar {
  /** The chips under the box. */
  readonly element: HTMLElement;
  /**
   * Reads the box: filters typed in full move out of it into chips.
   * Returns what to search for. Text after `>` is a command, never read.
   */
  read(): FilteredQuery;
  /**
   * Backspace at the start of the box takes the last chip off, Ctrl+Z
   * puts it back, and Tab picks the first project or day offered. True
   * when the key did one of those; the caller then searches again.
   */
  key(event: KeyboardEvent): boolean;
  /** Takes every chip off, for a palette opened anew, then puts `filters` on. */
  reset(filters?: SearchFilters): void;
}

/** The chips' DOM: chips and offers, and a line screen readers hear. */
function barElements() {
  const chips = el('div', { className: 'palette-chips' });
  const status = el('div', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  const element = el('div', { className: 'palette-filters' }, chips, status);
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Filters');
  element.hidden = true;
  return { element, chips, status };
}

/** A filter still being typed: it narrows, and the box holds its words. */
function typedChip(label: string): HTMLElement {
  const chip = el('span', { className: 'filter-chip', textContent: label });
  chip.dataset['pending'] = 'true';
  return chip;
}

/** A filter in use; pressing it takes it off. */
function removableChip(
  name: FilterName,
  label: string,
  remove: () => void,
): HTMLButtonElement {
  const chip = button('', remove);
  chip.className = 'filter-chip';
  chip.dataset['filter'] = name;
  chip.title = 'Remove filter';
  chip.setAttribute('aria-label', `Remove filter ${label}`);
  chip.append(el('span', { textContent: label }), icon('close'));
  return chip;
}

/** A kind, project or day offered; picking it keeps focus in the box. */
function offerChip(label: string, pick: () => void): HTMLButtonElement {
  const offer = button(label, pick);
  offer.className = 'palette-suggestion';
  offer.addEventListener('mousedown', (event) => event.preventDefault());
  return offer;
}

/**
 * The filter chips under the search box: the filters in use, each with a
 * ×, then the kinds to pick from, or the projects or days offered while
 * `#`, `after:` or `before:` is typed.
 */
export function createFilterBar(options: FilterBarOptions): FilterBar {
  const { input } = options;
  const now = () => options.now?.() ?? new Date();
  const { element, chips, status } = barElements();
  const set = new ChipSet();
  /** Read from the box but still being typed: shown, not yet chips. */
  let pending: SearchFilters = {};
  let suggestions: FilterSuggestion[] = [];
  const undoKey = () => (isMac() ? 'Cmd+Z' : 'Ctrl+Z');
  const label = (name: FilterName, filters = set.filters) =>
    chipLabel(name, filters, now());

  function take(name: FilterName): void {
    status.textContent = `${label(name)} filter removed. Press ${undoKey()} to put it back.`;
    set.take(name, input.value);
  }

  function pick(suggestion: FilterSuggestion): void {
    if (suggestion.from !== undefined) {
      const kept = input.value.slice(0, suggestion.from).trimEnd();
      input.value = kept ? `${kept} ` : '';
    }
    set.set(suggestion.filters);
    didAction('search-chip-picked');
    input.focus();
    options.onChange();
  }

  function render(): void {
    const inUse = set.order.map((name) =>
      removableChip(name, label(name), () => {
        take(name);
        input.focus();
        options.onChange();
      }),
    );
    const typing = FILTER_NAMES.filter(
      (name) => pending[name] !== undefined,
    ).map((name) => typedChip(label(name, pending)));
    const offered = suggestions.map((offer) =>
      offerChip(offer.label, () => pick(offer)),
    );
    chips.replaceChildren(...inUse, ...typing, ...offered);
    element.hidden = chips.childElementCount === 0;
  }

  function read(): FilteredQuery {
    const text = input.value;
    if (text.trimStart().startsWith('>')) {
      pending = {};
      suggestions = [];
      element.hidden = true;
      return { words: text, filters: {} };
    }
    const projects = options.projects();
    const found = readSearchFilters(text, { projects, now: now() });
    const settled = found.found.filter((each) => each.settled);
    if (settled.length > 0) {
      // In the order typed, so Backspace takes the last one typed.
      for (const each of settled) set.set(each.filters);
      didAction('search-filter-typed');
      const caret = input.selectionEnd ?? text.length;
      const left = withoutSettled(text, found.found, caret);
      input.value = left.text;
      input.setSelectionRange(left.caret, left.caret);
    }
    pending = withFound(
      {},
      found.found.filter((each) => !each.settled),
    );
    const filters = { ...set.filters, ...pending };
    suggestions = filterSuggestions(input.value, {
      projects,
      filters,
      now: now(),
    });
    render();
    return { words: found.words, filters };
  }

  /** Backspace at the very start of the box takes the last chip off. */
  function removeLast(event: KeyboardEvent): boolean {
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const last = set.order.at(-1);
    if (event.key !== 'Backspace' || !atStart || last === undefined) {
      return false;
    }
    take(last);
    return true;
  }

  /** Ctrl+Z (Cmd+Z) puts back the chip taken off last. */
  function undo(event: KeyboardEvent): boolean {
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    if (!mod || event.shiftKey || event.key.toLowerCase() !== 'z') return false;
    const name = set.undo(input.value);
    if (name === undefined) return false;
    status.textContent = `${label(name)} filter back.`;
    return true;
  }

  /** Tab picks the first project or day offered for what is typed. */
  function pickFirst(event: KeyboardEvent): boolean {
    const first = suggestions[0];
    if (event.key !== 'Tab' || event.shiftKey || first?.from === undefined) {
      return false;
    }
    pick(first);
    return true;
  }

  return {
    element,
    read,
    key: (event) =>
      !event.altKey && (removeLast(event) || undo(event) || pickFirst(event)),
    reset(filters) {
      set.clear();
      if (filters) set.set(filters);
      pending = {};
      status.textContent = '';
    },
  };
}
