/**
 * How a task's status and priority look everywhere tasks show (#925): a
 * status circle (grey to do, amber doing, indigo done) and priority bars,
 * each beside its word, and a status group's heading with its icon, name,
 * count and a + that adds a task there. The list, board, table, the open
 * task, Today, Upcoming and the tasks block in pages all draw them here.
 */
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskStatus,
} from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon, iconButton } from '../icons.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { dueText, PRIORITY_LABELS } from '../tasks/task-fields.ts';
import { STATUS_LABELS } from '../tasks/task-moves.ts';
import { PRIORITY_ICONS, STATUS_ICONS } from './mark-icons.ts';

/** The statuses as a picker's choices, each with its icon. */
function statusChoices(): PickerChoice[] {
  return TASK_STATUSES.map((value) => ({
    value,
    text: STATUS_LABELS[value],
    icon: STATUS_ICONS[value],
  }));
}

/** The priorities as a picker's choices, each with its bars. */
export function priorityChoices(): PickerChoice[] {
  return TASK_PRIORITIES.map((value) => ({
    value,
    text: PRIORITY_LABELS[value],
    icon: PRIORITY_ICONS[value],
  }));
}

/** A status's icon, in its colour; decoration, its word says it. */
export function statusIcon(status: TaskStatus): SVGSVGElement {
  const glyph = icon(STATUS_ICONS[status]);
  glyph.classList.add('task-status-icon');
  return glyph;
}

/** A menu of the statuses with their icons, with `className` after `picker`. */
export function statusPicker(className: string): Picker {
  return createPicker({ className, choices: statusChoices() });
}

/**
 * The status circle at the start of a task's row: a press opens the status
 * menu, Space finishes the task or opens it again, and letters go on to
 * the view's own keys (J, K, S…). Its name says the task and its status.
 */
export function statusMark(
  task: { key: string; status: TaskStatus },
  move: (status: TaskStatus) => void,
): Picker {
  const mark: Picker = createPicker({
    className: 'task-status-mark',
    choices: statusChoices(),
    value: task.status,
    iconOnly: true,
    letters: false,
    onSpace: () => move(mark.value === 'done' ? 'todo' : 'done'),
  });
  mark.setAttribute('aria-label', `${task.key} status`);
  mark.setAttribute('aria-keyshortcuts', 'Space');
  const describe = () => {
    mark.title = `${STATUS_LABELS[mark.value as TaskStatus]}: change status (Space ${
      mark.value === 'done' ? 'reopens' : 'finishes'
    } it)`;
  };
  describe();
  mark.addEventListener('change', () => {
    describe();
    move(mark.value as TaskStatus);
  });
  return mark;
}

/**
 * The status circle where a task can only be finished or opened again
 * (Today, Upcoming, a tasks block): a press or Space toggles it, named
 * Finish or Reopen as the done box it replaces was.
 */
export function statusToggle(
  task: { key: string; status: TaskStatus },
  finish: (done: boolean) => void,
): HTMLButtonElement {
  const done = task.status === 'done';
  const toggle = el('button', {
    type: 'button',
    className: 'task-status-toggle',
  });
  toggle.dataset.status = task.status;
  toggle.append(statusIcon(task.status));
  toggle.setAttribute(
    'aria-label',
    `${done ? 'Reopen' : 'Finish'} ${task.key}`,
  );
  toggle.title = `${STATUS_LABELS[task.status]}: ${done ? 'reopen' : 'finish'} it`;
  toggle.addEventListener('click', () => finish(!done));
  return toggle;
}

/** A status group's heading and its +, in a list section or board column. */
export interface StatusHead {
  readonly element: HTMLElement;
  /** Shows how many tasks the group has (`4`, or `2 of 4` when filtered). */
  setCount(count: string): void;
}

/**
 * The head of a status group: the status icon, its name and count in the
 * heading `title`, and a + that adds a task with that status (`add`).
 */
export function statusHead(
  status: TaskStatus,
  title: HTMLElement,
  add?: (status: TaskStatus) => void,
): StatusHead {
  const count = el('span', { className: 'task-group-count' });
  title.classList.add('task-group-title');
  title.replaceChildren(
    statusIcon(status),
    el('span', { textContent: STATUS_LABELS[status] }),
    ' ',
    count,
  );
  const element = el('div', { className: 'task-group-head' }, title);
  if (add) {
    const plus = iconButton('plus', `Add a task to ${STATUS_LABELS[status]}`);
    plus.classList.add('task-group-add');
    plus.dataset.focusKey = `add:${title.id}`;
    plus.addEventListener('click', () => add(status));
    element.append(plus);
  }
  return {
    element,
    setCount(text) {
      count.textContent = text;
    },
  };
}

/**
 * A due date as a quiet pill with a calendar icon (`16 Dec`, `Tomorrow`),
 * in danger once it has passed; `className` is the view's own.
 */
export function duePill(
  due: string,
  today: string,
  className: string,
): HTMLElement {
  const pill = el('span', { className: `task-due-pill ${className}` });
  pill.append(
    icon('calendar'),
    el('span', { className: 'visually-hidden', textContent: 'Due ' }),
    dueText(due, today),
  );
  if (due < today) pill.dataset.overdue = 'true';
  return pill;
}
