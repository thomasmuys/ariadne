import type { CustomField, CustomFieldValue, Task } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { findTask, type TasksContext } from '../tasks-context.ts';

/** Makes the control that edits a task's value for one custom field. */
export interface FieldInputs {
  (task: Task, field: CustomField, prefix: string): HTMLInputElement | Picker;
  /** Whether a value typed for a task's field waits to be stored. */
  typing(taskId: string, fieldId: string): boolean;
}

/** How long a picked or typed day waits for the next keystroke. */
const DATE_SETTLE_MS = 800;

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
  // A year still being typed (0002, 0020...) is not a day anyone means.
  if (field.type === 'date') {
    return /^(19|2\d)\d\d-\d\d-\d\d$/.test(trimmed) ? trimmed : undefined;
  }
  return text;
}

/**
 * Controls for custom field values, in the task detail and the table. A
 * choice saves when picked; text, numbers and days save when the field is
 * left or Enter is pressed, and what is typed survives a redraw until then.
 */
export function createFieldInputs(context: TasksContext): FieldInputs {
  /** Values typed but not stored yet, by `<task id>:<field id>`. */
  const typing = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** The stored value as the field shows it, from the latest copy of `task`. */
  const stored = (task: Task, field: CustomField) => {
    const latest = findTask(context.tasks, task.id) ?? task;
    const value = latest.fieldValues[field.id];
    return value === undefined ? '' : String(value);
  };

  /** Stores what was typed for `task`'s `field`, if it is a new value. */
  function commit(task: Task, field: CustomField, final: boolean): void {
    const key = `${task.id}:${field.id}`;
    clearTimeout(timers.get(key));
    timers.delete(key);
    const typed = typing.get(key);
    const current = findTask(context.tasks, task.id) ?? task;
    if (typed === undefined) return;
    const value = parse(field, typed);
    if (value === undefined || String(value ?? '') === stored(task, field)) {
      // Left half-typed or unchanged: the field shows the stored value.
      if (final || value !== undefined) typing.delete(key);
      return;
    }
    context.setFields(current, { fieldValues: { [field.id]: value } }, () => {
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
    if (field.type === 'date') {
      // A picked day lands while the field keeps focus; typed digits fire
      // this on every valid step, so wait a moment for the next one.
      input.addEventListener('change', () => {
        typing.set(key, input.value);
        clearTimeout(timers.get(key));
        timers.set(
          key,
          setTimeout(() => commit(task, field, false), DATE_SETTLE_MS),
        );
      });
    }
    const leave = () => {
      // Unreadable text (`1e`, half a date) reads as empty: never a clear.
      if (input.validity.badInput) {
        clearTimeout(timers.get(key));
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
        clearTimeout(timers.get(key));
        typing.delete(key);
        input.value = stored(task, field);
      }
    });
    return input;
  }

  const input = (task: Task, field: CustomField, prefix: string) => {
    const control =
      field.type === 'choice'
        ? choicePicker(task, field)
        : typedInput(task, field);
    control.classList.add('task-field-value');
    control.dataset.type = field.type;
    control.dataset.focusKey = `${prefix}:field:${field.id}`;
    control.setAttribute('aria-label', `${task.key} ${field.name}`);
    return control;
  };
  return Object.assign(input, {
    typing: (taskId: string, fieldId: string) =>
      typing.has(`${taskId}:${fieldId}`),
  });
}
