import { el } from './dom.ts';
import { latestAnswer } from './latest-answer.ts';

export interface SuggestionListOptions<T> {
  /** The field typed in, which becomes the list's combobox. */
  input: HTMLInputElement;
  /** The list under it; it needs an id. */
  list: HTMLUListElement;
  /** What matches the text typed now. */
  suggest(text: string): Promise<readonly T[]> | readonly T[];
  /** What a row shows. */
  draw(row: T): (Node | string)[];
  /** The user picked a suggestion with the mouse. */
  choose(row: T): void;
}

export interface SuggestionList<T> {
  /**
   * Looks for suggestions for what is typed now, after a short pause;
   * `evenEmpty` looks even when nothing is typed (Ctrl+Space).
   */
  update(evenEmpty?: boolean): void;
  /** Hides the list and drops any search on its way. */
  close(): void;
  /** Moves the highlight down (1) or up (-1); false when the list is closed. */
  move(step: 1 | -1): boolean;
  /** The highlighted suggestion, if one is. */
  highlighted(): T | undefined;
}

/** How long typing waits before suggestions are looked for. */
const SUGGEST_DELAY_MS = 80;

/**
 * Suggestions under a field, as a combobox's listbox. Arrows highlight one
 * for Enter; nothing is highlighted until they do, so Enter alone always
 * takes what was typed, whatever the list shows by then. The field keeps
 * the focus throughout.
 */
export function createSuggestionList<T>(
  options: SuggestionListOptions<T>,
): SuggestionList<T> {
  const { input, list } = options;
  list.classList.add('suggestion-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Suggestions');
  list.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  let rows: readonly T[] = [];
  let active = -1;
  const searches = latestAnswer();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function render(): void {
    list.replaceChildren(
      ...rows.map((row, index) => {
        const item = el(
          'li',
          { id: `${list.id}-${index}` },
          ...options.draw(row),
        );
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        // mousedown, so the field keeps the focus.
        item.addEventListener('mousedown', (event) => {
          event.preventDefault();
          close();
          options.choose(row);
        });
        return item;
      }),
    );
    const open = rows.length > 0;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    const current = list.children[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function close(): void {
    clearTimeout(timer);
    searches.drop();
    if (rows.length === 0 && list.hidden) return;
    rows = [];
    active = -1;
    render();
  }

  function update(evenEmpty = false): void {
    const text = input.value.trim();
    // What shows was for the text before: Enter must not take it now.
    close();
    if (!text && !evenEmpty) return;
    const mine = searches.ask();
    timer = setTimeout(() => {
      Promise.resolve(options.suggest(text)).then(
        (found) => {
          if (mine.stale() || document.activeElement !== input) return;
          rows = found;
          active = -1;
          render();
        },
        // Suggestions are a help: typing and Enter work without them.
        () => undefined,
      );
    }, SUGGEST_DELAY_MS);
  }

  return {
    update,
    close,
    move(step) {
      if (rows.length === 0) return false;
      // Past either end goes back to what was typed.
      const next = active + step;
      active = next < -1 ? rows.length - 1 : next >= rows.length ? -1 : next;
      render();
      return true;
    },
    highlighted: () => rows[active],
  };
}
