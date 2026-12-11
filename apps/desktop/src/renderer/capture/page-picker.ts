import type { Page } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import {
  pageChoices,
  pickWords,
  withoutPickWords,
  type PageChoice,
} from './capture-target.ts';

export interface PagePickerOptions {
  /** The capture box. */
  input: HTMLInputElement;
  /** The pages to pick from, asked again after each `reset`. */
  loadPages(): Promise<readonly Page[]>;
  /** A project's name, shown beside its top-level pages. */
  projectName?(id: string): string | undefined;
  /** Pages offered first, such as where the last note went. */
  preferred(): readonly (string | undefined)[];
  /** Whether `>` picks a page now: only notes go to a page. */
  enabled(): boolean;
  /** A page was picked; its `>` words are gone from the box. */
  onPick(choice: PageChoice): void;
}

export interface PagePicker {
  /** The list of pages, under the box; hidden while closed. */
  readonly element: HTMLElement;
  /** Takes a key typed in the box; true when the picker used it. */
  key(event: KeyboardEvent): boolean;
  close(): void;
  /** Forgets the pages, so the next `>` asks for them again. */
  reset(): void;
}

/** Numbers the lists, for the box's `aria-controls`. */
let lastId = 0;

type Pages = readonly Page[] | 'loading' | 'failed';

/** A row of the list; a press picks it and leaves the keyboard in the box. */
function row(
  choice: PageChoice,
  id: string,
  selected: boolean,
  pick: (choice: PageChoice) => void,
): HTMLLIElement {
  const item = el('li', {
    id,
    className: 'capture-picker-row',
    textContent: choice.title,
  });
  if (choice.where)
    item.append(
      el('span', {
        className: 'capture-picker-where',
        textContent: choice.where,
      }),
    );
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(selected));
  item.addEventListener('mousedown', (event) => event.preventDefault());
  item.addEventListener('click', () => pick(choice));
  return item;
}

/** A line in place of rows: loading, failed or nothing found. */
function note(text: string): HTMLLIElement {
  const item = el('li', {
    className: 'capture-picker-note',
    textContent: text,
  });
  item.setAttribute('aria-disabled', 'true');
  return item;
}

/** What the list says when it has no rows to show. */
function emptyText(pages: Pages | undefined, query: string): string {
  if (pages === 'failed') return 'Pages could not be loaded. Try again.';
  if (!Array.isArray(pages)) return 'Loading pages…';
  return query ? `No page matches “${query}”.` : 'There are no pages yet.';
}

/**
 * The pages, loaded once per `reset` when the list first opens; only the
 * newest load counts.
 */
function createPageLoad(
  loadPages: () => Promise<readonly Page[]>,
  onLoaded: () => void,
) {
  let pages: Pages | undefined;
  const loads = latestAnswer();
  return {
    get pages() {
      return pages;
    },
    load(): void {
      const asked = loads.ask();
      pages = 'loading';
      const settle = (next: Pages) => {
        if (asked.stale()) return;
        pages = next;
        onLoaded();
      };
      loadPages().then(settle, () => settle('failed'));
    },
    reset(): void {
      loads.drop();
      pages = undefined;
    },
  };
}

/** The list element, tied to the box it serves. */
function listFor(input: HTMLInputElement): HTMLUListElement {
  const id = `capture-picker-${(lastId += 1)}`;
  const element = el('ul', { className: 'capture-picker', id });
  element.setAttribute('role', 'listbox');
  element.setAttribute('aria-label', 'Pages');
  element.hidden = true;
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');
  return element;
}

/**
 * The list `>` opens in a capture box: the pages whose titles hold the
 * words typed after it. Arrows move, Enter or Tab picks, Escape closes it
 * and leaves the words as typed. The box keeps the keyboard throughout.
 */
export function createPagePicker(options: PagePickerOptions): PagePicker {
  const { input } = options;
  const element = listFor(input);
  const { id } = element;
  const pages = createPageLoad(options.loadPages, () => update());
  let choices: PageChoice[] = [];
  let active = 0;
  /** Where the `>` the user closed with Escape starts; it stays closed. */
  let dismissed: number | undefined;

  const words = () => {
    if (!options.enabled() || input.selectionStart !== input.selectionEnd)
      return undefined;
    const found = pickWords(input.value, input.selectionStart ?? 0);
    if (found?.start !== dismissed) dismissed = undefined;
    return found && found.start !== dismissed ? found : undefined;
  };

  function draw(query: string): void {
    element.replaceChildren(
      ...(choices.length > 0
        ? choices.map((choice, index) =>
            row(choice, `${id}-${index}`, index === active, pick),
          )
        : [note(emptyText(pages.pages, query))]),
    );
    if (choices[active])
      input.setAttribute('aria-activedescendant', `${id}-${active}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function update(): void {
    const found = words();
    const wasOpen = !element.hidden;
    if (!found) {
      if (wasOpen) close();
      return;
    }
    if (pages.pages === undefined) pages.load();
    const loaded = pages.pages;
    const before = choices.map((choice) => choice.id).join();
    choices = Array.isArray(loaded)
      ? pageChoices(
          loaded,
          found.query,
          options.preferred(),
          options.projectName,
        )
      : [];
    if (choices.map((choice) => choice.id).join() !== before) active = 0;
    draw(found.query);
    element.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    element.replaceChildren();
    choices = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    // The next `>` asks again: pages may have been added or renamed.
    pages.reset();
  }

  /** Takes the `>` words out of the box and hands the page on. */
  function pick(choice: PageChoice): void {
    const found = words();
    if (found) {
      const left = withoutPickWords(
        input.value,
        found.start,
        input.selectionStart ?? found.start,
      );
      input.value = left.text;
      input.setSelectionRange(left.caret, left.caret);
    }
    close();
    options.onPick(choice);
    // Chips and hints read the text again.
    input.dispatchEvent(new Event('input'));
  }

  function key(event: KeyboardEvent): boolean {
    if (element.hidden || event.isComposing) return false;
    const choice = choices[active];
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (choices.length === 0) return true;
        const by = event.key === 'ArrowDown' ? 1 : -1;
        active = (active + by + choices.length) % choices.length;
        draw('');
        element.children[active]?.scrollIntoView({ block: 'nearest' });
        return true;
      }
      case 'Enter':
      case 'Tab':
        if (!choice || event.shiftKey) return false;
        pick(choice);
        return true;
      case 'Escape':
        dismissed = words()?.start;
        close();
        return true;
      default:
        return false;
    }
  }

  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('keyup', (event) => {
    if (/^(Arrow(Left|Right)|Home|End)$/.test(event.key)) update();
  });
  input.addEventListener('blur', close);

  return {
    element,
    key,
    close,
    reset() {
      pages.reset();
      dismissed = undefined;
      close();
    },
  };
}
