import {
  hasChoices,
  isLinkType,
  isSetByAriadne,
  parsePropertyText,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { cellOf } from './property-display.ts';
import { TYPED, valueOf } from './property-state.ts';
import { openChip } from './link-names.ts';

/*
 * One property of a row page (#933): its name, and its value as a quiet
 * button that edits it. Text, numbers, links, emails and phones are typed
 * in a field that takes the button's place.
 */

export interface LineOptions {
  /** Whether its value holds the block's tab stop. */
  roving: boolean;
  connected: boolean;
  edit(): void;
  /** Opens the property's menu (rename, type, move, delete). */
  menu(): void;
  openLink(url: string): void;
}

/** The property's name: a button that opens its menu, and drags it. */
function nameButton(property: Property, menu: () => void): HTMLButtonElement {
  const name = el(
    'button',
    { type: 'button', className: 'property-name', draggable: true },
    el('span', { className: 'property-name-icon' }),
    el('span', { className: 'property-name-text', textContent: property.name }),
  );
  // The value holds the block's tab stop; Shift+F10 there opens this menu.
  name.tabIndex = -1;
  name.title =
    'Rename, change the type, move or delete (Shift+F10 on the value); drag to move';
  name.setAttribute('aria-haspopup', 'dialog');
  name.dataset.name = property.id;
  name.addEventListener('click', menu);
  return name;
}

/** Marks a value button for what it does: a tick, a menu, or nothing. */
export function markRole(
  value: HTMLButtonElement,
  property: Property,
  ticked: boolean,
): void {
  if (isSetByAriadne(property.type)) {
    value.setAttribute('aria-disabled', 'true');
    value.title =
      property.type === 'rollup'
        ? 'Rolled up from the related rows'
        : property.type === 'formula'
          ? (property.options.formula?.problem ?? 'Worked out by its formula')
          : 'Set by Ariadne';
  } else if (property.type === 'checkbox') {
    value.setAttribute('role', 'checkbox');
    value.setAttribute('aria-checked', String(ticked));
    value.setAttribute('aria-label', property.name);
  } else if (!TYPED.has(property.type)) {
    value.setAttribute(
      'aria-haspopup',
      hasChoices(property.type) || isLinkType(property.type)
        ? 'listbox'
        : 'dialog',
    );
    value.setAttribute('aria-expanded', 'false');
  }
}

/** The line for `property` of `row`. */
export function propertyLine(
  property: Property,
  row: RowProperties,
  options: LineOptions,
): HTMLLIElement {
  const value = valueOf(property, row);
  const { nodes, words } = cellOf(property, value);
  const name = nameButton(property, options.menu);
  const valueButton = el(
    'button',
    { type: 'button', className: 'property-value' },
    ...nodes,
  );
  valueButton.dataset.property = property.id;
  valueButton.dataset.empty = String(words === 'Empty');
  valueButton.tabIndex = options.roving ? 0 : -1;
  // The name first, then the value: "Stage: In progress".
  valueButton.setAttribute('aria-label', `${property.name}: ${words}`);
  markRole(valueButton, property, value === true);
  // aria-disabled, not disabled: a host restart must not drop the focus.
  if (!options.connected && !isSetByAriadne(property.type)) {
    valueButton.setAttribute('aria-disabled', 'true');
    valueButton.dataset.offline = 'true';
  }
  // A relation's chip opens what it links; anywhere else edits.
  valueButton.addEventListener('click', (event) => {
    if (!openChip(event)) options.edit();
  });
  const line = el('li', { className: 'property' }, name, valueButton);
  line.dataset.line = property.id;
  if (property.type === 'url' && typeof value === 'string') {
    line.append(
      button('Open', () => options.openLink(value), {
        className: 'quiet small property-open',
        title: `Open ${value} in a tab`,
      }),
    );
  }
  return line;
}

export interface TextEditOptions {
  /** The value button the field takes the place of. */
  cell: HTMLElement;
  property: Property;
  text: string;
  /** The value stored now, to skip a save that changes nothing. */
  stored(): PropertyValue | undefined;
  save(value: PropertyValue | null): void;
  /** Leaving the field threw away words that can't be a value. */
  dropped(problem: string): void;
  /**
   * The field is gone and the button back; `byKey` when Enter or Escape
   * ended it, so the keyboard goes back to the button.
   */
  closed(byKey: boolean): void;
}

/** A text edit in progress; `end` saves (if the words can be kept) or not. */
export interface TextEdit {
  end(save: boolean): void;
}

/**
 * Puts a field in place of `cell` with `text` and the caret at its end.
 * Enter saves, Escape leaves it as it was, and leaving the field saves
 * what can be saved.
 */
export function editInPlace(options: TextEditOptions): TextEdit {
  const { cell, property } = options;
  const field = el('input', {
    className: 'field small property-field',
    type: 'text',
    value: options.text,
  });
  field.setAttribute('aria-label', property.name);
  const problem = el('p', { className: 'property-problem' });
  problem.setAttribute('role', 'alert');
  let done = false;

  /** Ends the edit; false while the words can't be saved. */
  function end(save: boolean, byKey = false): boolean {
    if (done) return true;
    if (save) {
      const parsed = parsePropertyText(property, field.value);
      if (parsed.problem !== undefined) {
        problem.textContent = parsed.problem;
        return false;
      }
      const before = options.stored() ?? null;
      if (JSON.stringify(parsed.value) !== JSON.stringify(before)) {
        options.save(parsed.value);
      }
    }
    done = true;
    field.replaceWith(cell);
    problem.remove();
    options.closed(byKey);
    return true;
  }

  cell.replaceWith(field);
  field.after(problem);
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      end(true, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      end(false, true);
    }
  });
  // Leaving the field keeps what was typed, if it can be kept.
  const edit: TextEdit = {
    end(save) {
      if (end(save)) return;
      options.dropped(problem.textContent);
      end(false);
    },
  };
  field.addEventListener('blur', () => edit.end(true));
  return edit;
}
