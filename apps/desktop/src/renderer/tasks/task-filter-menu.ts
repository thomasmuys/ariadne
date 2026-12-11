import type { TaskFilters } from './task-fields.ts';
import { button, el } from '../dom.ts';
import { icon } from '../icons.ts';
import type { Picker } from '../picker/picker.ts';
import { createPopoverMenu, type PopoverMenu } from '../popover-menu.ts';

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

/** The words of a chip, and the filter it removes. */
interface FilterChip<K extends string = string> {
  key: K;
  text: string;
}

export interface FilterChips<K extends string = string> {
  readonly element: HTMLElement;
  /** Shows a chip per item, keeping chips still there (and their focus). */
  render(items: readonly FilterChip<K>[]): void;
}

/**
 * The chips of filters in use, each removing its filter: changed in place,
 * so a focused chip keeps the keyboard, and the keyboard goes to the next
 * chip, or `fallback`, when one goes.
 */
export function createFilterChips<K extends string>(
  remove: (key: K) => void,
  fallback: () => HTMLElement,
): FilterChips<K> {
  const chips = el('div', { className: 'filter-chips' });
  const shown = new Map<K, HTMLButtonElement>();

  /** Puts the keyboard on the chip now at `at`, or the fallback if none is left. */
  function focusChip(at: number): void {
    const next = chips.children[at] ?? chips.lastElementChild;
    (next instanceof HTMLElement ? next : fallback()).focus();
  }

  function makeChip(key: K): HTMLButtonElement {
    const chip = button('', () => {
      const at = [...chips.children].indexOf(chip);
      remove(key);
      focusChip(at);
    });
    chip.className = 'filter-chip';
    chip.dataset['filter'] = key;
    chip.title = 'Remove filter';
    chip.append(el('span'), icon('close'));
    return chip;
  }

  function render(items: readonly FilterChip<K>[]): void {
    for (const [key, chip] of shown) {
      if (items.some((item) => item.key === key)) continue;
      // Gone without a click (a host event): keep the keyboard nearby.
      const at = [...chips.children].indexOf(chip);
      const hadFocus = chip === document.activeElement;
      chip.remove();
      shown.delete(key);
      if (hadFocus) focusChip(at);
    }
    items.forEach(({ key, text }, at) => {
      let chip = shown.get(key);
      if (!chip) {
        chip = makeChip(key);
        shown.set(key, chip);
      }
      // Only new chips move, so a focused one keeps the keyboard.
      if (chips.children[at] !== chip) {
        chips.insertBefore(chip, chips.children[at] ?? null);
      }
      const label = chip.firstElementChild!;
      if (label.textContent !== text) label.textContent = text;
      chip.setAttribute('aria-label', `Remove filter ${text}`);
    });
  }

  return { element: chips, render };
}

/** A toolbar button that opens a popover, with a count of what is on. */
export interface FilterToggle {
  readonly toggle: HTMLButtonElement;
  readonly panel: HTMLElement;
  /** The button and its popover, to place in a toolbar. */
  readonly group: HTMLElement;
  readonly popover: PopoverMenu;
  /** Shows how many are on, on the button and to screen readers. */
  count(on: number): void;
}

/**
 * The Filter button and its popover (`panelId` tells two apart), whose
 * badge counts the filters on. Sort uses the same, as `label`.
 */
export function createFilterToggle({
  label = 'Filter',
  panelId,
  panelLabel = 'Filters',
  onShow,
}: {
  label?: string;
  panelId: string;
  panelLabel?: string;
  onShow?: () => void;
}): FilterToggle {
  const toggle = el('button', { type: 'button', className: 'small' });
  const badge = el('span', { className: 'filter-count' });
  badge.setAttribute('aria-hidden', 'true');
  toggle.append(label, badge);
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  const panel = el('div', {
    className: 'menu task-filter-panel',
    hidden: true,
  });
  panel.id = panelId;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', panelLabel);
  toggle.setAttribute('aria-controls', panel.id);
  const popover = createPopoverMenu({
    button: toggle,
    panel,
    ...(onShow ? { onShow } : {}),
  });
  const group = el('div', { className: 'task-filter-group' }, toggle, panel);
  const noun = label.toLocaleLowerCase();
  return {
    toggle,
    panel,
    group,
    popover,
    count(on) {
      badge.textContent = on ? String(on) : '';
      badge.hidden = on === 0;
      if (on) {
        toggle.setAttribute(
          'aria-description',
          on === 1 ? `1 ${noun} on` : `${on} ${noun}s on`,
        );
      } else toggle.removeAttribute('aria-description');
    },
  };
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
  const { toggle, panel, group, count } = createFilterToggle({ panelId });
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

  const chips = createFilterChips<K>(
    (key) => change({ [key]: 'any' } as Partial<F>),
    () => toggle,
  );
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
    chips.element,
    clear,
  );

  /** The words of a filter's chip. */
  function words({ name, picker, named }: FilterControl<K>): string {
    const text =
      picker.choices.find((choice) => choice.value === picker.value)?.text ??
      name;
    return named && picker.value !== 'none' ? `${name}: ${text}` : text;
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
    count(active.length);
    clear.hidden = active.length === 0;
    chips.render(
      active.map((control) => ({ key: control.key, text: words(control) })),
    );
  }

  return { element, render };
}
