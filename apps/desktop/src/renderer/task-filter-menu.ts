import type { TaskFilters } from './task-fields.ts';
import { button, el } from './dom.ts';
import { icon } from './icons.ts';
import type { Picker } from './picker/picker.ts';
import { createPopoverMenu } from './popover-menu.ts';

/** The filters the Filter button holds; each is `any` when off. */
export type FilterKey =
  'priority' | 'due' | 'label' | 'epic' | 'sprint' | 'field';

export interface FilterControl {
  key: FilterKey;
  /** The filter's name, shown above its menu in the popover. */
  name: string;
  picker: Picker;
  /**
   * Whether a chip says the name before the choice ("Label: Bug"). Choices
   * that name themselves ("Due this week", "Engine: Godot") go without.
   */
  named: boolean;
}

export interface TaskFilterMenu {
  /** The Filter button with its popover, the chips and Clear. */
  readonly element: HTMLElement;
  /** Shows the count, a chip per filter in use and Clear, from the menus' values. */
  render(filters: TaskFilters): void;
}

/**
 * One Filter button that opens the filter menus in a popover. Filters in use
 * show as chips beside it, each removing its filter, and Clear removes them all.
 */
export function createTaskFilterMenu(
  controls: readonly FilterControl[],
  change: (filters: Partial<TaskFilters>) => void,
): TaskFilterMenu {
  const toggle = el('button', { type: 'button', className: 'small' });
  const count = el('span', { className: 'filter-count' });
  count.setAttribute('aria-hidden', 'true');
  toggle.append('Filter', count);
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  const panel = el('div', {
    className: 'menu task-filter-panel',
    hidden: true,
  });
  panel.id = 'task-filter-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Filters');
  toggle.setAttribute('aria-controls', panel.id);
  const rows = controls.map(({ name, picker }) => {
    const row = el('div', { className: 'task-filter-row' });
    // A span, not a label: a label's clicks would open the menu again.
    row.append(
      el('span', { className: 'task-filter-name', textContent: name }),
      picker,
    );
    return row;
  });
  panel.append(...rows);
  createPopoverMenu({ button: toggle, panel });
  const group = el('div', { className: 'task-filter-group' }, toggle, panel);

  const chips = el('div', { className: 'filter-chips' });
  const clear = button('Clear', () => {
    const off: Partial<Record<FilterKey, 'any'>> = {};
    for (const { key } of controls) off[key] = 'any';
    change(off);
    toggle.focus();
  });
  clear.className = 'clear-filters';
  clear.title = 'Clear all filters';
  const element = el(
    'div',
    { className: 'task-filter-menu' },
    group,
    chips,
    clear,
  );

  /** What the chips show, so they redraw only when it changes. */
  let drawn = '';

  function chip({
    key,
    name,
    picker,
    named,
  }: FilterControl): HTMLButtonElement {
    const text =
      picker.choices.find((choice) => choice.value === picker.value)?.text ??
      name;
    const words = named && picker.value !== 'none' ? `${name}: ${text}` : text;
    const remove = button(words, () => {
      const at = [...chips.children].indexOf(remove);
      change({ [key]: 'any' });
      // The chips redrew: keep the keyboard on the one now in this place.
      const next = chips.children[at] ?? chips.lastElementChild;
      (next instanceof HTMLElement ? next : toggle).focus();
    });
    remove.className = 'filter-chip';
    remove.dataset['filter'] = key;
    remove.setAttribute('aria-label', `Remove filter ${words}`);
    remove.title = 'Remove filter';
    remove.append(icon('close'));
    return remove;
  }

  function render(filters: TaskFilters): void {
    controls.forEach(({ picker }, i) => {
      const row = rows[i];
      if (row) row.hidden = picker.hidden;
    });
    const active = controls.filter(({ key }) => filters[key] !== 'any');
    count.textContent = active.length ? String(active.length) : '';
    count.hidden = active.length === 0;
    if (active.length) {
      toggle.setAttribute(
        'aria-description',
        active.length === 1 ? '1 filter on' : `${active.length} filters on`,
      );
    } else toggle.removeAttribute('aria-description');
    clear.hidden = active.length === 0;
    const made = active.map(chip);
    const shown = made
      .map((c) => `${c.dataset['filter']}=${c.textContent}`)
      .join('\n');
    // Redrawing would drop the keyboard from a chip the user is on.
    if (shown === drawn) return;
    drawn = shown;
    chips.replaceChildren(...made);
  }

  return { element, render };
}
