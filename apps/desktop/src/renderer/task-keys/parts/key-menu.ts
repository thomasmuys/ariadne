import { el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import { placeMenu } from '../../menu-button.ts';
import type { KeyChoice } from './key-choices.ts';

/** The longest search the menu's field takes. */
const MAX_TYPED = 60;

export interface KeyMenuRequest {
  /** What the menu does, such as "Set the priority of T-12". */
  title: string;
  /** The choices that match what is typed now. */
  choices(typed: string): readonly KeyChoice[];
  /** The user picked `choice`; the menu has closed. */
  pick(choice: KeyChoice): void;
  /**
   * The menu closed without a pick: by Escape or Tab (`restore`: put the
   * focus back), or as the focus or a click went elsewhere, which keeps it.
   */
  cancel(restore: boolean): void;
}

export interface KeyMenu {
  readonly element: HTMLElement;
  readonly open: boolean;
  /** Shows the menu beside `anchor`, its search field focused. */
  show(request: KeyMenuRequest, anchor: Element): void;
  /** Closes the menu as if cancelled, if it is open. */
  close(): void;
}

/** One choice of the list, `active` highlighted. */
function option(
  id: string,
  choice: KeyChoice,
  active: boolean,
  pick: () => void,
): HTMLElement {
  const item = el('div', {
    id,
    className: 'menu-item picker-option task-key-menu-item',
  });
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(active));
  if (choice.current) {
    item.dataset.current = 'true';
    item.setAttribute('aria-description', 'Current');
  }
  item.append(icon('check'));
  if (choice.icon) {
    const glyph = icon(choice.icon);
    glyph.classList.add('picker-icon');
    item.append(glyph);
  }
  item.append(choice.text);
  // Keep the focus in the field; the click picks.
  item.addEventListener('mousedown', (event) => event.preventDefault());
  item.addEventListener('click', pick);
  return item;
}

/**
 * The menu's rows: `shown` in their groups (Add, Take off), each a group
 * named by its heading as the picker's are, `active` highlighted.
 */
function rows(
  listId: string,
  shown: readonly KeyChoice[],
  active: number,
  pick: (index: number) => void,
): HTMLElement[] {
  if (shown.length === 0) {
    const empty = el('div', {
      className: 'task-key-menu-empty',
      textContent: 'Nothing matches',
    });
    empty.setAttribute('role', 'presentation');
    return [empty];
  }
  const out: HTMLElement[] = [];
  let group: { name: string; element: HTMLElement } | undefined;
  shown.forEach((choice, index) => {
    const id = `${listId}-${index}`;
    const item = option(id, choice, index === active, () => pick(index));
    if (choice.group === undefined) {
      group = undefined;
      out.push(item);
      return;
    }
    if (group?.name !== choice.group) {
      const heading = el('div', {
        id: `${id}-group`,
        className: 'menu-group',
        textContent: choice.group,
      });
      const element = el('div', {}, heading);
      element.setAttribute('role', 'group');
      element.setAttribute('aria-labelledby', heading.id);
      group = { name: choice.group, element };
      out.push(element);
    }
    group.element.append(item);
  });
  return out;
}

/**
 * The small searchable menu a letter key opens on a task (S, P, D, L, M):
 * a field to type in and the choices that match, as a combobox and its
 * listbox. The field keeps the focus; the arrows move, Enter picks, and
 * Escape, Tab or a click elsewhere closes it.
 */
export function createKeyMenu(): KeyMenu {
  const input = el('input', {
    type: 'text',
    className: 'field small task-key-menu-search',
  });
  input.maxLength = MAX_TYPED;
  input.autocomplete = 'off';
  input.spellcheck = false;
  const list = el('div', {
    id: 'task-key-menu-list',
    className: 'picker-list task-key-menu-list',
  });
  list.setAttribute('role', 'listbox');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  const element = el('div', { className: 'menu task-key-menu', hidden: true });
  element.setAttribute('role', 'dialog');
  element.append(input, list);

  let request: KeyMenuRequest | undefined;
  let shown: readonly KeyChoice[] = [];
  let active = 0;

  function draw(): void {
    if (!request) return;
    shown = request.choices(input.value);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(...rows(list.id, shown, active, pick));
    input.setAttribute('aria-expanded', String(shown.length > 0));
    if (shown.length > 0) {
      input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
      list
        .querySelector(`#${list.id}-${active}`)
        ?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  /** Hides the menu; says so to whoever opened it, once. */
  function hide(): KeyMenuRequest | undefined {
    const was = request;
    request = undefined;
    element.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    list.replaceChildren();
    return was;
  }

  function pick(index: number): void {
    const choice = shown[index];
    if (!choice) return;
    hide()?.pick(choice);
  }

  const cancel = (restore = false) => hide()?.cancel(restore);

  input.addEventListener('input', () => {
    active = 0;
    draw();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (shown.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + shown.length) % shown.length;
      draw();
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      pick(active);
    } else if (event.key === 'Escape') {
      // The task view's own Escape (clear the selection) waits for the next.
      event.preventDefault();
      event.stopPropagation();
      cancel(true);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      cancel(true);
    }
  });
  input.addEventListener('blur', () => {
    // Switching to another app keeps it open.
    setTimeout(() => {
      if (request && document.hasFocus() && document.activeElement !== input)
        cancel();
    });
  });
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (request && !element.contains(event.target as Node)) cancel();
    },
    true,
  );

  return {
    element,
    get open() {
      return request !== undefined;
    },
    show(next, anchor) {
      cancel();
      request = next;
      element.setAttribute('aria-label', next.title);
      input.placeholder = `${next.title}…`;
      input.setAttribute('aria-label', next.title);
      input.value = '';
      active = Math.max(
        0,
        next.choices('').findIndex((choice) => choice.current),
      );
      element.hidden = false;
      draw();
      placeMenu(element, anchor);
      input.focus();
    },
    close: () => cancel(),
  };
}
