/**
 * Task rows and board cards in the gallery: open, selected and done, with
 * the row's own controls, each row under its status group's band. The
 * markup follows `tasks-list.ts` and `tasks-board.ts`, which need a whole
 * task view to draw.
 */
import type { TaskStatus } from '@ariadne/contracts';
import { createDatePicker } from '../date-picker/date-picker.ts';
import { el } from '../dom.ts';
import { createPicker } from '../picker/picker.ts';
import { labelChip } from '../tasks/task-fields.ts';
import {
  priorityChoices,
  statusHead,
  statusMark,
} from '../task-marks/task-marks.ts';
import { specimen } from './specimen.ts';

interface SampleTask {
  key: string;
  title: string;
  status: TaskStatus;
  selected?: boolean;
}

function taskRow({ key, title, status, selected }: SampleTask): HTMLElement {
  const done = statusMark({ key, status }, () => {});
  const open = el('button', {
    type: 'button',
    className: 'task-key task-open',
    textContent: key,
  });
  const titleField = el('textarea', {
    className: 'task-title',
    rows: 1,
    value: title,
  });
  titleField.setAttribute('aria-label', `Title of ${key}`);
  const priority = createPicker({
    className: 'task-priority',
    choices: priorityChoices(),
    value: 'high',
    label: 'Priority',
  });
  priority.dataset.priority = 'high';
  const fields = el(
    'div',
    { className: 'task-row-fields' },
    labelChip({ id: 'design', name: 'Design', color: 'purple' }),
    priority,
    createDatePicker({
      className: 'task-due',
      value: '2026-12-14',
      label: 'Due date',
    }),
  );
  const row = el(
    'li',
    { className: 'task' },
    done,
    open,
    el('div', { className: 'task-main' }, titleField),
    fields,
  );
  if (selected) {
    row.dataset.selected = 'true';
    open.setAttribute('aria-description', 'Selected');
  }
  // The section, not the row, marks a done task's title.
  const head = statusHead(status, el('h2'), () => {});
  head.setCount('1');
  const section = el(
    'section',
    { className: 'task-status gallery-task-list' },
    head.element,
    el('ul', {}, row),
  );
  section.dataset.status = status;
  return section;
}

function boardCard({ key, title, selected }: SampleTask): HTMLElement {
  const card = el(
    'li',
    { className: 'task-card' },
    el(
      'button',
      { type: 'button', className: 'task-card-open' },
      el('span', { className: 'task-key', textContent: key }),
      el('span', { className: 'task-card-title', textContent: title }),
    ),
  );
  if (selected) card.dataset.selected = 'true';
  return el('ul', { className: 'gallery-cards' }, card);
}

/** Task rows under their group's band, then board cards, each open,
 * selected and done. */
export function taskSamples(): [rows: HTMLElement[], cards: HTMLElement[]] {
  const samples: [string, SampleTask][] = [
    ['Open', { key: 'T-12', title: 'Sketch level 2 layout', status: 'todo' }],
    [
      'Selected',
      {
        key: 'T-13',
        title: 'Write combat notes',
        status: 'doing',
        selected: true,
      },
    ],
    ['Done', { key: 'T-14', title: 'Pick an art style', status: 'done' }],
  ];
  return [
    samples.map(([state, task]) => specimen(state, taskRow(task))),
    samples.map(([state, task]) => specimen(state, boardCard(task))),
  ];
}
