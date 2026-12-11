import type { CustomField, CustomFieldValue, Task } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import type { FieldInputs } from './field-input.ts';

/** Days as a date field writes them; one formatter for every cell drawn. */
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * A custom field's value as its control shows it: a choice by name, a day
 * as the date field writes it, anything else as typed. Empty is ''.
 */
export function fieldText(
  field: CustomField,
  value: CustomFieldValue | undefined,
): string {
  if (value === undefined || value === '') return '';
  if (field.type === 'choice') {
    return field.choices.find((choice) => choice.id === value)?.name ?? '';
  }
  if (field.type === 'date' && typeof value === 'string') {
    const [y, m, d] = value.split('-').map(Number) as [number, number, number];
    return dayFormat.format(Date.UTC(y, m - 1, d));
  }
  return String(value);
}

/**
 * A table cell's value for a custom field, drawn as a plain button that
 * becomes the field's control when it is focused or pressed. A long table
 * draws a row per task and a column per field, and the controls (date and
 * number fields above all) cost most of each frame while it scrolls (#799).
 * A value still being typed keeps its control.
 */
export function fieldCell(
  inputs: FieldInputs,
  task: Task,
  field: CustomField,
): HTMLElement {
  if (inputs.typing(task.id, field.id)) return inputs(task, field, task.id);
  const shown = fieldText(field, task.fieldValues[field.id]);
  const cell = el('button', {
    type: 'button',
    className: 'task-field-cell',
    textContent: shown || '—',
  });
  cell.dataset.type = field.type;
  if (!shown) cell.dataset.empty = 'true';
  // A choice looks like the menu it opens.
  if (field.type === 'choice') cell.append(icon('chevronDown'));
  // Focus comes back here by the control's key after a redraw.
  cell.dataset.focusKey = `${task.id}:field:${field.id}`;
  cell.setAttribute(
    'aria-label',
    `${task.key} ${field.name}: ${shown || 'empty'}`,
  );
  const use = () => {
    const control = inputs(task, field, task.id);
    cell.replaceWith(control);
    control.focus();
    return control;
  };
  /** A press goes straight to the control: a menu or calendar opens. */
  const press = () => {
    const control = use();
    if (!(control instanceof HTMLInputElement)) control.click();
    else if (field.type === 'date') {
      try {
        control.showPicker();
      } catch {
        // No calendar here (no user gesture): the focused field will do.
      }
    }
  };
  // Tabbing in, or focus put back by a redraw.
  cell.addEventListener('focus', use);
  cell.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    press();
  });
  // A click without focus first (a screen reader, voice control).
  cell.addEventListener('click', press);
  return cell;
}
