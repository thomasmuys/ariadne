import type { Property } from '@ariadne/contracts';
import { deleteButton } from '../../armed-button.ts';
import { button, el } from '../../dom.ts';
import { createMenuButton, type MenuChoice } from '../../menu-button.ts';
import { plural } from '../../plural.ts';

/*
 * The bar under a database's table while rows are selected (#998), as the
 * task list has one: how many, Set a property (a menu of the properties,
 * then the property's own editor on all of them), Duplicate, Delete (on a
 * second press), Undo and Clear selection.
 */

export interface RowBulkBarOptions {
  /** Opens property `property`'s editor for every selected row. */
  set(property: Property): void;
  duplicate(): void;
  delete(): void;
  undo(): void;
  clear(): void;
}

/** What the bar shows. */
interface RowBulkBarState {
  /** How many rows are selected; none hides the bar. */
  count: number;
  /** A change is on its way: the bar's controls wait. */
  busy: boolean;
  /** The last change can be undone. */
  canUndo: boolean;
  /** Whether the host is there to take a change. */
  connected: boolean;
}

export interface RowBulkBar {
  readonly element: HTMLElement;
  /** Set a property's button, where its editor opens. */
  readonly setButton: HTMLButtonElement;
  draw(state: RowBulkBarState): void;
}

/** A property in the Set menu. */
interface PropertyChoice extends MenuChoice {
  property: Property;
}

/** What Set offers: the properties people set, Ariadne's own left out. */
export type SettableProperties = () => readonly Property[];

export function createRowBulkBar(
  options: RowBulkBarOptions,
  settable: SettableProperties,
): RowBulkBar {
  const count = el('span', { className: 'task-bulk-count' });
  count.setAttribute('role', 'status');
  const setButton = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Set property',
    title: 'Set a property on every selected row',
  });
  const menu = el('div', { className: 'menu', hidden: true });
  const setMenu = createMenuButton<PropertyChoice>({
    button: setButton,
    menu,
    label: 'Property to set',
    floating: true,
    choices: () =>
      settable().map((property) => ({ label: property.name, property })),
    choose: (choice) => options.set(choice.property),
  });
  const duplicate = button('Duplicate', () => options.duplicate(), {
    className: 'quiet small',
    title: 'Copy every selected row, each right after itself',
  });
  const remove = deleteButton('the selected rows', () => options.delete());
  const undo = button('Undo', () => options.undo(), {
    className: 'quiet small',
    title: 'Undo the last change (Ctrl+Z)',
  });
  undo.setAttribute('aria-keyshortcuts', 'Control+Z');
  const clear = button('Clear selection', () => options.clear(), {
    className: 'quiet small',
  });
  clear.setAttribute('aria-keyshortcuts', 'Escape');
  const element = el('div', {
    className: 'task-bulk-bar db-bulk-bar',
    hidden: true,
  });
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Selected rows');
  element.append(count, setButton, menu, duplicate, remove, undo, clear);

  return {
    element,
    setButton,
    draw(state) {
      element.hidden = state.count === 0;
      if (state.count === 0) {
        setMenu.close();
        return;
      }
      // While a change is on its way the bar says so, as its buttons wait.
      const text = state.busy
        ? `Changing ${plural(state.count, 'row')}…`
        : `${plural(state.count, 'row')} selected`;
      element.setAttribute('aria-busy', String(state.busy));
      if (count.textContent !== text) count.textContent = text;
      // Busy controls keep the focus: `disabled` would drop it to the body.
      // A press meanwhile does nothing (the selection's `waiting`).
      const waits = String(state.busy || !state.connected);
      for (const each of [setButton, duplicate, remove]) {
        each.setAttribute('aria-disabled', waits);
      }
      setButton.hidden = settable().length === 0;
      if (!state.canUndo && document.activeElement === undo) clear.focus();
      undo.hidden = !state.canUndo;
    },
  };
}
