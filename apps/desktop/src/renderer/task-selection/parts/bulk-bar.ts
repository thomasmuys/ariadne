import type { BulkTaskChange, Project, TaskLabel } from '@ariadne/contracts';
import { deleteButton } from '../../armed-button.ts';
import { el } from '../../dom.ts';
import {
  createDatePicker,
  type DatePicker,
} from '../../date-picker/date-picker.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { bulkChoices, changeOf, tasksWord } from './selection.ts';

export interface BulkBarOptions {
  /** Today as `YYYY-MM-DD`, for the due date's words and quick days. */
  today(): string;
  change(change: BulkTaskChange): void;
  delete(): void;
  undo(): void;
  clear(): void;
}

/** What the bar shows. */
export interface BulkBarState {
  /** How many tasks are selected; none hides the bar. */
  count: number;
  /** A change is on its way: the bar's controls wait. */
  busy: boolean;
  /** The last change can be undone. */
  canUndo: boolean;
  labels: readonly TaskLabel[];
  projects: readonly Project[];
}

export interface BulkBar {
  readonly element: HTMLElement;
  draw(state: BulkBarState): void;
}

/**
 * The bar that changes the selected tasks: their count, a picker per field
 * (status, priority, Today, project, labels), a date picker for the due
 * date, Delete (on a second press), Undo and Clear selection.
 */
export function createBulkBar(options: BulkBarOptions): BulkBar {
  const count = el('span', { className: 'task-bulk-count' });
  count.setAttribute('role', 'status');
  const picker = (label: string): Picker => {
    const element = createPicker({ className: 'field small' });
    element.setAttribute('aria-label', label);
    element.addEventListener('change', () => {
      const change = changeOf(element.value, options.today());
      element.value = '';
      if (change) options.change(change);
    });
    return element;
  };
  const pickers = {
    status: picker('Set the status of the selected tasks'),
    priority: picker('Set the priority of the selected tasks'),
    today: picker('Add the selected tasks to Today, or remove them'),
    project: picker('Move the selected tasks to a project'),
    label: picker('Add or take off a label on the selected tasks'),
  };
  const due = dueField(options);
  const remove = deleteButton('the selected tasks', () => options.delete());
  const undo = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Undo',
    title: 'Undo the last change (Ctrl+Z)',
  });
  undo.setAttribute('aria-keyshortcuts', 'Control+Z');
  undo.addEventListener('click', () => options.undo());
  const clear = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Clear selection',
  });
  clear.setAttribute('aria-keyshortcuts', 'Escape');
  clear.addEventListener('click', () => options.clear());
  const element = el('div', { className: 'task-bulk-bar', hidden: true });
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Selected tasks');
  const { status, priority, project, label } = pickers;
  element.append(
    count,
    status,
    priority,
    due,
    project,
    label,
    remove,
    undo,
    clear,
  );

  return {
    element,
    draw(state) {
      element.hidden = state.count === 0;
      if (state.count === 0) return;
      const text = `${tasksWord(state.count)} selected`;
      if (count.textContent !== text) count.textContent = text;
      const choices = bulkChoices(state);
      // Busy controls keep the focus: `disabled` would drop it to the body.
      // A press meanwhile does nothing (the selection's `waiting`).
      const busy = String(state.busy);
      for (const [field, each] of Object.entries(pickers)) {
        each.setAttribute('aria-disabled', busy);
        // An open menu keeps its choices until it closes.
        if (each.open) continue;
        each.setChoices(choices[field as keyof typeof choices]);
        each.value = '';
      }
      pickers.label.hidden = state.labels.length === 0;
      due.setAttribute('aria-disabled', busy);
      remove.setAttribute('aria-disabled', busy);
      if (!state.canUndo && document.activeElement === undo)
        pickers.status.focus();
      undo.hidden = !state.canUndo;
    },
  };
}

/**
 * The due date for every selected task: a date picker that always shows
 * its placeholder, since the tasks may have different days. A press while
 * a change is on its way does nothing (the selection's `waiting`).
 */
function dueField(options: BulkBarOptions): DatePicker {
  const field = createDatePicker({
    className: 'field small',
    label: 'Set the due date of the selected tasks',
    placeholder: 'Due date',
    today: options.today,
    mixed: true,
  });
  field.addEventListener('change', () => {
    const day = field.value;
    field.value = '';
    options.change({ field: 'dueDate', dueDate: day || null });
  });
  return field;
}
