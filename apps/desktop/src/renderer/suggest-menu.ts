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
  /**
   * With nothing typed after the trigger, Enter and Tab pick only once an
   * arrow key has moved through the list, so a trigger followed by Enter
   * still starts a new line.
   */
  needsQueryOrArrow?: boolean;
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
  root.classList.add('suggest-menu', 'menu');
  // The editor keeps focus, even when the list's scrollbar is dragged.
  root.addEventListener('mousedown', (event) => event.preventDefault());
  // A long list scrolls, and a scrolling region must be reachable by
  // keyboard. Arrow keys in the editor move through it; while open, the
  // editor takes Tab to choose, so focus only lands here by Shift+Tab or a
  // script. Then arrows scroll it and `aria-activedescendant` names the
  // highlighted choice.
  root.tabIndex = 0;
  const idPrefix = `${root.id || 'suggest'}-option-`;
  let query: SuggestQuery | undefined;
  let choices: C[] = [];
  let active = 0;
  /** An arrow key moved through the list since it last changed. */
  let browsed = false;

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
        item.className = 'menu-item';
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        item.id = `${idPrefix}${index}`;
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
      none.className = 'menu-item none';
      none.textContent = options.emptyText;
      root.append(none);
    }
    if (choices.length > 0) {
      root.setAttribute('aria-activedescendant', `${idPrefix}${active}`);
    } else root.removeAttribute('aria-activedescendant');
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
      if (changed || active >= choices.length) {
        active = 0;
        browsed = false;
      }
      root.hidden = choices.length === 0 && !options.emptyText;
      place(next.rect);
      render();
    },
    shown: () => !root.hidden,
    onKey(event) {
      // Nothing listed (and nothing shown): every key is the editor's.
      if (!query || choices.length === 0) return false;
      switch (event.key) {
        case 'ArrowDown':
          active = (active + 1) % choices.length;
          browsed = true;
          render();
          return true;
        case 'ArrowUp':
          active = (active - 1 + choices.length) % choices.length;
          browsed = true;
          render();
          return true;
        case 'Enter':
        case 'Tab':
          if (options.needsQueryOrArrow && !query.query && !browsed) {
            return false;
          }
          choose(active);
          return true;
        default:
          return false;
      }
    },
  };
}
