import type {
  CustomField,
  CustomFieldValue,
  PropertyValue,
  Task,
} from '@ariadne/contracts';
import { movedDate } from '@ariadne/database';
import {
  createDatePicker,
  type DatePicker,
} from '../date-picker/date-picker.ts';
import { el } from '../dom.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { findTask, type TasksContext } from '../tasks/tasks-context.ts';
import { fieldValueOf } from './field-filters.ts';

/** Makes the control that edits a task's value for one custom field. */
export interface FieldInputs {
  (
    task: Task,
    field: CustomField,
    prefix: string,
  ): HTMLInputElement | Picker | DatePicker;
  /** Whether a value typed for a task's field waits to be stored. */
  typing(taskId: string, fieldId: string): boolean;
}

/** The value `text` stands for, or undefined when it is not one yet. */
function parse(
  field: CustomField,
  text: string,
): CustomFieldValue | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (field.type === 'number') {
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : undefined;
  }
  return text;
}

/**
 * A value as a task stores it (#1162): a day as a date, which moves a
 * stored range or time to that day rather than dropping them.
 */
const toStored = (
  field: CustomField,
  value: CustomFieldValue | null,
  before: PropertyValue | undefined,
): PropertyValue | null =>
  field.type === 'date' && typeof value === 'string'
    ? movedDate(before, value)
    : value;

/**
 * Controls for custom field values, in the task detail and the table. A
 * choice saves when picked; text, numbers and days save when the field is
 * left or Enter is pressed, and what is typed survives a redraw until then.
 * Days are set with the app's date picker.
 */
export function createFieldInputs(context: TasksContext): FieldInputs {
  /** Values typed but not stored yet, by `<task id>:<field id>`. */
  const typing = new Map<string, string>();

  /** The stored value as the field shows it, from the latest copy of `task`. */
  const stored = (task: Task, field: CustomField) => {
    const latest = findTask(context.tasks, task.id) ?? task;
    const value = fieldValueOf(latest, field);
    return value === undefined ? '' : String(value);
  };

  /** Stores what was typed for `task`'s `field`, if it is a new value. */
  function commit(task: Task, field: CustomField, final: boolean): void {
    const key = `${task.id}:${field.id}`;
    const typed = typing.get(key);
    const current = findTask(context.tasks, task.id) ?? task;
    if (typed === undefined) return;
    const value = parse(field, typed);
    if (value === undefined || String(value ?? '') === stored(task, field)) {
      // Left half-typed or unchanged: the field shows the stored value.
      if (final || value !== undefined) typing.delete(key);
      return;
    }
    const before = current.fieldValues[field.id];
    const fieldValues = { [field.id]: toStored(field, value, before) };
    context.setFields(current, { fieldValues }, () => {
      if (typing.get(key) === typed) typing.delete(key);
    });
  }

  function choicePicker(task: Task, field: CustomField): Picker {
    const select = createPicker({
      choices: [
        { value: '', text: '—' },
        ...field.choices.map((choice) => ({
          value: choice.id,
          text: choice.name,
        })),
      ],
      value: stored(task, field),
    });
    select.addEventListener('change', () =>
      context.setFields(task, {
        fieldValues: { [field.id]: select.value || null },
      }),
    );
    return select;
  }

  /** A day, set when picked; the picked day shows until it is stored. */
  function dayPicker(
    task: Task,
    field: CustomField,
    label: string,
  ): DatePicker {
    const key = `${task.id}:${field.id}`;
    const picker = createDatePicker({
      // Named by the day it shows, then this (axe's label-content-name-mismatch).
      label,
      value: typing.get(key) ?? stored(task, field),
      placeholder: '—',
      today: context.today,
    });
    picker.addEventListener('change', () => {
      typing.set(key, picker.value);
      commit(task, field, true);
    });
    return picker;
  }

  function typedInput(task: Task, field: CustomField): HTMLInputElement {
    const key = `${task.id}:${field.id}`;
    const input = el('input', {
      type: field.type === 'text' ? 'text' : field.type,
      placeholder: '—',
    });
    if (field.type === 'text') input.maxLength = 1000;
    if (field.type === 'number') input.step = 'any';
    input.value = typing.get(key) ?? stored(task, field);
    input.addEventListener('input', () => typing.set(key, input.value));
    const leave = () => {
      // Unreadable text (`1e`) reads as empty: never a clear.
      if (input.validity.badInput) {
        typing.delete(key);
        input.value = stored(task, field);
        return;
      }
      typing.set(key, input.value);
      commit(task, field, true);
      if (!typing.has(key)) input.value = stored(task, field);
    };
    input.addEventListener('blur', () => {
      if (input.isConnected) leave();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        leave();
      }
      if (event.key === 'Escape' && typing.has(key)) {
        // The first Escape undoes the typing; the next one may go back.
        event.preventDefault();
        event.stopPropagation();
        typing.delete(key);
        input.value = stored(task, field);
      }
    });
    return input;
  }

  const input = (task: Task, field: CustomField, prefix: string) => {
    const name = `${task.key} ${field.name}`;
    const control =
      field.type === 'choice'
        ? choicePicker(task, field)
        : field.type === 'date'
          ? dayPicker(task, field, name)
          : typedInput(task, field);
    control.classList.add('task-field-value');
    control.dataset.type = field.type;
    control.dataset.focusKey = `${prefix}:field:${field.id}`;
    // A date picker names itself from its label and the day it shows.
    if (field.type !== 'date') control.setAttribute('aria-label', name);
    return control;
  };
  return Object.assign(input, {
    typing: (taskId: string, fieldId: string) =>
      typing.has(`${taskId}:${fieldId}`),
  });
}
