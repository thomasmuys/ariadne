import { localDay, type TimeEntry } from '@ariadne/contracts';
import { createDatePicker } from '../date-picker/date-picker.ts';
import {
  editedTimes,
  inputsFromEntry,
  newEntryInputs,
  timesFromInputs,
} from './time-text.ts';
import { latestAnswer } from '../latest-answer.ts';

export interface EntryForm {
  readonly element: HTMLFormElement;
  /** The entry being edited, or undefined for a new one or when closed. */
  readonly editing: string | undefined;
  /** Opens the form for `entry`, or for a new entry ending now. */
  open(entry: TimeEntry | undefined): void;
  close(): void;
}

/**
 * The form that adds or edits a time entry: a day, a start and an end, in
 * local time. An end before the start is on the next day. Saving waits for
 * the host and shows its answer when it refuses.
 */
export function createEntryForm({
  now,
  save,
}: {
  now: () => Date;
  /** Saves the times; resolves with why it could not, or undefined. */
  save(
    editing: string | undefined,
    times: { startedAt: string; endedAt: string | null },
  ): Promise<string | undefined>;
}): EntryForm {
  const form = document.createElement('form');
  form.className = 'task-time-form';
  form.hidden = true;
  const labelled = <T extends HTMLElement>(name: string, input: T): T => {
    const label = document.createElement('label');
    const text = document.createElement('span');
    text.textContent = name;
    label.append(text, input);
    form.append(label);
    return input;
  };
  const field = (name: string) => {
    const input = document.createElement('input');
    input.type = 'time';
    input.required = name === 'From';
    return labelled(name, input);
  };
  const legend = document.createElement('p');
  legend.className = 'task-time-form-title';
  legend.id = 'task-time-form-title';
  form.setAttribute('aria-labelledby', legend.id);
  form.append(legend);
  const day = labelled(
    'Day',
    createDatePicker({
      className: 'field',
      label: 'Day',
      clearable: false,
      placeholder: 'Pick a day',
      today: () => localDay(now()),
    }),
  );
  const from = field('From');
  const to = field('To');
  const saveButton = document.createElement('button');
  saveButton.type = 'submit';
  saveButton.className = 'small';
  saveButton.textContent = 'Save';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'quiet small';
  cancel.textContent = 'Cancel';
  const problem = document.createElement('p');
  problem.className = 'task-time-problem';
  problem.setAttribute('role', 'alert');
  form.append(saveButton, cancel, problem);
  let editing: TimeEntry | undefined;
  /** Every open and close drops it, so a late answer leaves a new form alone. */
  const openings = latestAnswer();

  function open(entry: TimeEntry | undefined): void {
    openings.drop();
    editing = entry;
    const values = entry ? inputsFromEntry(entry) : newEntryInputs(now());
    day.value = values.day;
    from.value = values.from;
    to.value = values.to;
    // A running entry may stay running: its end is optional.
    to.required = entry?.endedAt !== null;
    legend.textContent = entry ? 'Edit time' : 'Add time';
    problem.textContent = '';
    form.hidden = false;
    from.focus();
  }

  function close(): void {
    openings.drop();
    editing = undefined;
    const hadFocus = form.contains(document.activeElement);
    form.hidden = true;
    if (hadFocus)
      form.parentElement
        ?.querySelector<HTMLElement>('[data-focus-key="detail:add-time"]')
        ?.focus();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const inputs = { day: day.value, from: from.value, to: to.value };
    const times = editing
      ? editedTimes(editing, inputs)
      : timesFromInputs(inputs);
    if (!times) {
      problem.textContent = 'Fill in the day and times.';
      return;
    }
    const mine = openings.last();
    saveButton.disabled = true;
    void save(editing?.id, times).then((why) => {
      saveButton.disabled = false;
      if (mine.stale()) return;
      if (why) problem.textContent = why;
      else close();
    });
  });
  cancel.addEventListener('click', close);
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // The task view goes back to the list on Escape; here it only closes the form.
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element: form,
    get editing() {
      return editing?.id;
    },
    open,
    close,
  };
}
