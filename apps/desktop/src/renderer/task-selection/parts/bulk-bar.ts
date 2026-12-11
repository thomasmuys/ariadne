import type { BulkTaskChange, Project, TaskLabel } from '@ariadne/contracts';
import { deleteButton } from '../../armed-button.ts';
import { el } from '../../dom.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { bulkChoices, changeOf, tasksWord } from './selection.ts';

/** How long a typed due date waits for the next keystroke. */
const DUE_WAIT_MS = 800;

export interface BulkBarOptions {
  /** Today as `YYYY-MM-DD`, for Today, Tomorrow and Next Monday. */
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
 * (status, priority, due date, Today, project, labels), a date field, Delete (on a
 * second press), Undo and Clear selection.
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
    due: picker('Set the due date of the selected tasks'),
    today: picker('Add the selected tasks to Today, or remove them'),
    project: picker('Move the selected tasks to a project'),
    label: picker('Add or take off a label on the selected tasks'),
  };
  const dueOn = dueField(options);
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
  element.append(count, ...Object.values(pickers), dueOn, remove, undo, clear);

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
      dueOn.setAttribute('aria-disabled', busy);
      remove.setAttribute('aria-disabled', busy);
      if (!state.canUndo && document.activeElement === undo)
        pickers.status.focus();
      undo.hidden = !state.canUndo;
    },
  };
}

/**
 * A date field that sets any due date. A typed date waits a moment, since
 * each digit of a year is a valid date on the way (0002, 0020…); Enter or
 * leaving the field sends it at once.
 */
function dueField(options: BulkBarOptions): HTMLInputElement {
  const field = el('input', {
    type: 'date',
    className: 'field small',
    title: 'Due on',
  });
  field.setAttribute('aria-label', 'Due on, for the selected tasks');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => {
    clearTimeout(timer);
    const day = field.value;
    if (!day || field.validity.badInput || !/^(19|2\d)\d\d-/.test(day)) return;
    field.value = '';
    options.change({ field: 'dueDate', dueDate: day });
  };
  field.addEventListener('change', () => {
    clearTimeout(timer);
    timer = setTimeout(send, DUE_WAIT_MS);
  });
  field.addEventListener('blur', send);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') send();
  });
  return field;
}
