import type { SuggestMenu, SuggestQuery } from '@ariadne/editor';

/** How one row of a menu looks. */
export interface ChoiceRow {
  text: string;
  /** A few quieter words after the text. */
  hint?: string;
  /** Extra class for the row, such as `create`. */
  className?: string;
}

export interface ChoiceMenuOptions<C> {
  root: HTMLElement;
  /** What the list is for, read out by screen readers. */
  label: string;
  /** The rows for what was typed. */
  choices: (query: string) => C[];
  row: (choice: C) => ChoiceRow;
  /** Shown when there is nothing to choose; without it, the list hides. */
  emptyText?: string;
  /** Inserts the chosen item in place of the typed trigger and query. */
  choose: (choice: C, query: SuggestQuery) => void;
}

/**
 * A list of choices that opens under a trigger typed in the editor, such as
 * `[[` or `/task`. The editor keeps focus; arrow keys, Enter and Tab reach
 * the list through `onKey`.
 */
export function createChoiceMenu<C>(
  options: ChoiceMenuOptions<C>,
): SuggestMenu & { hide(): void } {
  const { root } = options;
  root.setAttribute('role', 'listbox');
  root.setAttribute('aria-label', options.label);
  root.classList.add('suggest-menu');
  // The editor keeps focus, even when the list's scrollbar is dragged.
  root.addEventListener('mousedown', (event) => event.preventDefault());
  let query: SuggestQuery | undefined;
  let choices: C[] = [];
  let active = 0;

  const hide = () => {
    query = undefined;
    choices = [];
    root.hidden = true;
    root.replaceChildren();
  };

  const choose = (index: number) => {
    const choice = choices[index];
    const at = query;
    if (choice === undefined || !at) return;
    hide();
    options.choose(choice, at);
  };

  const render = () => {
    root.replaceChildren(
      ...choices.map((choice, index) => {
        const item = document.createElement('li');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        const { text, hint, className } = options.row(choice);
        item.textContent = text;
        if (hint) {
          const quiet = document.createElement('span');
          quiet.className = 'hint';
          quiet.textContent = hint;
          item.append(' ', quiet);
        }
        if (className) item.classList.add(className);
        // mousedown, not click: the editor must keep focus and selection.
        item.addEventListener('mousedown', () => choose(index));
        return item;
      }),
    );
    if (choices.length === 0 && options.emptyText) {
      const none = document.createElement('li');
      none.className = 'none';
      none.textContent = options.emptyText;
      root.append(none);
    }
    root.querySelector('[aria-selected="true"]')?.scrollIntoView?.({
      block: 'nearest',
    });
  };

  const place = (rect: SuggestQuery['rect']) => {
    // Under the trigger, kept inside the window.
    const width = Math.min(320, window.innerWidth - 16);
    root.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    root.style.top = `${rect.bottom + 4}px`;
    root.style.width = `${width}px`;
  };

  return {
    hide,
    onQuery(next) {
      if (!next) return hide();
      const changed = next.query !== query?.query;
      query = next;
      choices = options.choices(next.query);
      if (changed || active >= choices.length) active = 0;
      root.hidden = choices.length === 0 && !options.emptyText;
      place(next.rect);
      render();
    },
    onKey(event) {
      if (!query) return false;
      switch (event.key) {
        case 'ArrowDown':
          active = choices.length ? (active + 1) % choices.length : 0;
          render();
          return true;
        case 'ArrowUp':
          active = choices.length
            ? (active - 1 + choices.length) % choices.length
            : 0;
          render();
          return true;
        case 'Enter':
        case 'Tab':
          if (choices.length === 0) return false;
          choose(active);
          return true;
        default:
          return false;
      }
    },
  };
}
