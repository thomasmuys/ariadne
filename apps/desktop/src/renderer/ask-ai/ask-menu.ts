import type { RewriteAsk } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { askChoices, type AskChoice, type AskLevel } from './choices.ts';

export interface AskMenuOptions {
  /** Runs what was picked. */
  pick(ask: RewriteAsk): void;
  /** Closed without a pick: Escape, or the focus went elsewhere. */
  cancel(): void;
  /** The language translated to last, offered first. */
  lastLanguage(): string | undefined;
}

export interface AskMenu {
  readonly element: HTMLElement;
  readonly open: boolean;
  /** Shows the actions with an empty field, and focuses it. */
  show(): void;
  hide(): void;
}

const PLACEHOLDERS: Record<AskLevel, string> = {
  main: 'Ask AI to edit, or pick an action',
  tone: 'Pick a tone',
  translate: 'Type or pick a language',
};

const TITLES: Record<Exclude<AskLevel, 'main'>, string> = {
  tone: 'Change tone',
  translate: 'Translate to',
};

let menus = 0;

/**
 * The Ask AI menu (docs/design.md, Menu and popover): a field to type an
 * instruction of your own, over the actions it filters, as one combobox.
 * Up and Down move, Enter runs, Right or Enter opens Change tone and
 * Translate to, and Backspace in their empty field goes back.
 */
export function createAskMenu(options: AskMenuOptions): AskMenu {
  menus += 1;
  const listId = `ask-ai-list-${menus}`;
  let level: AskLevel = 'main';
  let rows: AskChoice[] = [];
  let active = 0;

  const input = comboField(listId);
  const list = el('ul', { id: listId, className: 'ask-ai-list' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Ask AI');
  const title = el('span', { className: 'ask-ai-level' });
  const back = button('Back', () => goTo('main'), {
    className: 'quiet small',
    title: 'Back to every action (Backspace)',
  });
  back.addEventListener('mousedown', (event) => event.preventDefault());
  const head = el('div', { className: 'ask-ai-menu-head' }, back, title);
  const element = el(
    'div',
    { className: 'menu ask-ai-menu', hidden: true },
    head,
    input,
    list,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', 'Ask AI');

  function draw(): void {
    rows = askChoices(level, input.value, options.lastLanguage());
    active = Math.min(active, Math.max(0, rows.length - 1));
    list.replaceChildren(
      ...rows.map((choice, index) =>
        choiceItem(choice, `${listId}-${choice.id}`, index === active, () =>
          choose(choice),
        ),
      ),
    );
    const current = list.children[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function goTo(next: AskLevel): void {
    level = next;
    active = 0;
    input.value = '';
    input.placeholder = PLACEHOLDERS[next];
    input.setAttribute('aria-label', PLACEHOLDERS[next]);
    head.hidden = next === 'main';
    title.textContent = next === 'main' ? '' : TITLES[next];
    draw();
    input.focus();
  }

  function choose(choice: AskChoice): void {
    if (choice.opens) return goTo(choice.opens);
    if (!choice.ask) return;
    hide();
    options.pick(choice.ask);
  }

  function hide(): void {
    element.hidden = true;
  }

  input.addEventListener('input', () => {
    active = 0;
    draw();
  });
  input.addEventListener('keydown', (event) => {
    const choice = rows[active];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + rows.length) % rows.length;
      draw();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (choice) choose(choice);
    } else if (
      event.key === 'ArrowRight' &&
      choice?.opens &&
      input.selectionStart === input.value.length
    ) {
      event.preventDefault();
      goTo(choice.opens);
    } else if (
      event.key === 'Backspace' &&
      level !== 'main' &&
      input.value === ''
    ) {
      event.preventDefault();
      goTo('main');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
      options.cancel();
    }
  });
  element.addEventListener('focusout', () => {
    // Where the focus went is known only after the move; switching to
    // another app leaves the menu as it was.
    setTimeout(() => {
      if (element.hidden || !document.hasFocus()) return;
      if (element.contains(document.activeElement)) return;
      hide();
      options.cancel();
    });
  });

  return {
    element,
    get open() {
      return !element.hidden;
    },
    show() {
      element.hidden = false;
      goTo('main');
    },
    hide,
  };
}

/** The menu's field, the combobox over its list `listId`. */
function comboField(listId: string): HTMLInputElement {
  const input = el('input', {
    className: 'field ask-ai-field',
    type: 'text',
    autocomplete: 'off',
    spellcheck: true,
  });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', listId);
  return input;
}

/** One action in the list. */
function choiceItem(
  choice: AskChoice,
  id: string,
  selected: boolean,
  choose: () => void,
): HTMLLIElement {
  const item = el(
    'li',
    { id, className: 'menu-item ask-ai-item' },
    choice.ask?.action === 'custom' ? `Ask: ${choice.label}` : choice.label,
  );
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(selected));
  if (choice.opens) item.setAttribute('aria-haspopup', 'listbox');
  // mousedown, so the field keeps the focus.
  item.addEventListener('mousedown', (event) => event.preventDefault());
  item.addEventListener('click', choose);
  return item;
}
