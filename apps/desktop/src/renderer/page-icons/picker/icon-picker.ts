import { button, el } from '../../dom.ts';
import { showFieldProblem } from '../../field-problem/field-problem.ts';
import { firstSymbol, SUGGESTED_ICONS } from './symbols.ts';

export interface IconPickerOptions {
  /** Where the picker lives in the page; it is placed under its opener. */
  parent: HTMLElement;
  /** Saves the chosen icon, or `''` to take it away. */
  pick(icon: string): void;
  /** What screen readers call the picker; `Page icon` when left out. */
  label?: string;
}

export interface IconPicker {
  /** Opens under `opener`, offering Remove when there is a `current` icon. */
  open(opener: HTMLElement, current: string): void;
  close(returnFocus: boolean): void;
  readonly isOpen: boolean;
}

/** Suggestions per row; arrow keys move by this much up and down. */
const COLUMNS = 8;
const STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -COLUMNS,
  ArrowDown: COLUMNS,
};

/**
 * A popover to choose a page's or project's icon: a field for any emoji (typed or
 * pasted), a grid of suggestions and Remove. Escape, a click elsewhere or
 * focus leaving it closes it.
 */
export function createIconPicker({
  parent,
  pick,
  label = 'Page icon',
}: IconPickerOptions): IconPicker {
  let opener: HTMLElement | undefined;

  const field = el('input', {
    className: 'field small',
    type: 'text',
    placeholder: 'Type or paste an emoji',
    maxLength: 64,
  });
  field.setAttribute('aria-label', 'Icon');
  const suggestions = SUGGESTED_ICONS.map(([icon, name]) => {
    const choice = button(icon, () => choose(icon), {
      className: 'quiet icon-choice',
      tabIndex: -1,
      title: name,
    });
    choice.setAttribute('aria-label', name);
    return choice;
  });
  const grid = el('div', { className: 'icon-grid' }, ...suggestions);
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Suggestions');
  const remove = button('Remove icon', () => choose(''), {
    className: 'quiet small',
  });
  const root = el('div', { className: 'menu icon-picker', hidden: true });
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', label);
  root.append(field, grid, remove);
  parent.append(root);

  function choose(icon: string): void {
    close(true);
    pick(icon);
  }

  function focusSuggestion(index: number): void {
    const count = suggestions.length;
    const at = Math.min(Math.max(index, 0), count - 1);
    suggestions.forEach((choice, i) => (choice.tabIndex = i === at ? 0 : -1));
    suggestions[at]?.focus();
  }

  function open(from: HTMLElement, current: string): void {
    opener = from;
    field.value = '';
    showFieldProblem(field, '');
    remove.hidden = current === '';
    focusSuggestion(0);
    root.hidden = false;
    place(from);
    from.setAttribute('aria-expanded', 'true');
    field.focus();
  }

  /** Under the opener, kept inside the window. */
  function place(from: HTMLElement): void {
    const box = from.getBoundingClientRect();
    const room = window.innerWidth - root.offsetWidth - 8;
    root.style.left = `${Math.max(8, Math.min(box.left, room))}px`;
    root.style.top = `${box.bottom + 4}px`;
  }

  function close(returnFocus: boolean): void {
    if (root.hidden) return;
    root.hidden = true;
    opener?.setAttribute('aria-expanded', 'false');
    if (returnFocus) opener?.focus();
  }

  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const icon = firstSymbol(field.value);
    if (icon) return choose(icon);
    showFieldProblem(field, 'Type or paste one emoji.');
  });
  field.addEventListener('input', () => showFieldProblem(field, ''));
  grid.addEventListener('keydown', (event) => {
    const at = suggestions.indexOf(document.activeElement as HTMLButtonElement);
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = at + step;
    if (next >= 0 && next < suggestions.length) focusSuggestion(next);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  // Switching apps to copy an emoji must not close it (lessons, PR #367).
  root.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null;
    if (document.hasFocus() && !(next && root.contains(next))) close(false);
  });
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Node;
    if (!root.contains(target) && !opener?.contains(target)) close(false);
  });

  return {
    open,
    close,
    get isOpen() {
      return !root.hidden;
    },
  };
}
