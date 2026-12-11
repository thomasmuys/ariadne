import type { TaskFilters } from './task-fields.ts';
import { button, el } from '../dom.ts';
import { icon } from '../icons.ts';
import type { Picker } from '../picker/picker.ts';
import { createPopoverMenu } from '../popover-menu.ts';

/** The filters the Filter button holds; each is `any` when off. */
export type FilterKey =
  'priority' | 'due' | 'label' | 'epic' | 'sprint' | 'field';

export interface FilterControl<K extends string = FilterKey> {
  key: K;
  /** The filter's name, shown above its menu in the popover. */
  name: string;
  picker: Picker;
  /**
   * Whether a chip says the name before the choice ("Label: Bug"). Choices
   * that name themselves ("Due this week", "Engine: Godot") go without.
   */
  named: boolean;
}

export interface TaskFilterMenu<F = TaskFilters> {
  /** The Filter button with its popover, the chips and Clear. */
  readonly element: HTMLElement;
  /** Shows the count, a chip per filter in use and Clear, from the menus' values. */
  render(filters: F): void;
}

/**
 * One Filter button that opens the filter menus in a popover. Filters in use
 * show as chips beside it, each removing its filter, and Clear removes them all.
 * The tasks view's filters by default; another view (Agent runs) passes its
 * own keys, and a `panelId` of its own so the two popovers' ids differ.
 */
export function createTaskFilterMenu<
  K extends string = FilterKey,
  F = TaskFilters,
>(
  controls: readonly FilterControl<K>[],
  change: (filters: Partial<F>) => void,
  { panelId = 'task-filter-panel' }: { panelId?: string } = {},
): TaskFilterMenu<F> {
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
  panel.id = panelId;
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
    const off: Partial<Record<K, 'any'>> = {};
    for (const { key } of controls) off[key] = 'any';
    change(off as Partial<F>);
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

  /** The chip of each filter in use, kept and changed in place. */
  const shown = new Map<K, HTMLButtonElement>();

  /** Puts the keyboard on the chip now at `at`, or the button if none is left. */
  function focusChip(at: number): void {
    const next = chips.children[at] ?? chips.lastElementChild;
    (next instanceof HTMLElement ? next : toggle).focus();
  }

  function makeChip(key: K): HTMLButtonElement {
    const remove = button('', () => {
      const at = [...chips.children].indexOf(remove);
      change({ [key]: 'any' } as Partial<F>);
      focusChip(at);
    });
    remove.className = 'filter-chip';
    remove.dataset['filter'] = key;
    remove.title = 'Remove filter';
    remove.append(el('span'), icon('close'));
    return remove;
  }

  /** The words of a filter's chip. */
  function words({ name, picker, named }: FilterControl<K>): string {
    const text =
      picker.choices.find((choice) => choice.value === picker.value)?.text ??
      name;
    return named && picker.value !== 'none' ? `${name}: ${text}` : text;
  }

  function renderChips(active: readonly FilterControl<K>[]): void {
    for (const [key, chip] of shown) {
      if (active.some((control) => control.key === key)) continue;
      // Gone without a click (a host event): keep the keyboard nearby.
      const at = [...chips.children].indexOf(chip);
      const hadFocus = chip === document.activeElement;
      chip.remove();
      shown.delete(key);
      if (hadFocus) focusChip(at);
    }
    active.forEach((control, at) => {
      let chip = shown.get(control.key);
      if (!chip) {
        chip = makeChip(control.key);
        shown.set(control.key, chip);
      }
      // Only new chips move, so a focused one keeps the keyboard.
      if (chips.children[at] !== chip) {
        chips.insertBefore(chip, chips.children[at] ?? null);
      }
      const text = words(control);
      const label = chip.firstElementChild!;
      if (label.textContent !== text) label.textContent = text;
      chip.setAttribute('aria-label', `Remove filter ${text}`);
    });
  }

  function render(filters: F): void {
    controls.forEach(({ picker }, i) => {
      const row = rows[i];
      if (!row) return;
      // A row that hides under the keyboard hands it to the first menu.
      if (picker.hidden && row.contains(document.activeElement)) {
        controls[0]?.picker.focus();
      }
      row.hidden = picker.hidden;
    });
    const values = filters as Readonly<Record<K, string>>;
    const active = controls.filter(({ key }) => values[key] !== 'any');
    count.textContent = active.length ? String(active.length) : '';
    count.hidden = active.length === 0;
    if (active.length) {
      toggle.setAttribute(
        'aria-description',
        active.length === 1 ? '1 filter on' : `${active.length} filters on`,
      );
    } else toggle.removeAttribute('aria-description');
    clear.hidden = active.length === 0;
    renderChips(active);
  }

  return { element, render };
}
