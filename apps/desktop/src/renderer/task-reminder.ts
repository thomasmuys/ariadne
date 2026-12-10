import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { followHost, type FollowHostApi } from './follow-host.ts';
import type { PickerChoice } from './picker/choices.ts';
import { createPicker } from './picker/picker.ts';

/** A quick pick in the Remind me menu. */
type QuickPick = 'hour' | 'evening' | 'tomorrow' | 'monday';

/** Hour of "this evening", and the latest hour it is still offered. */
const EVENING = 18;
/** Hour of "tomorrow" and "next Monday". */
const MORNING = 9;
/** How long to wait for more typing after a full date and time. */
const SETTLE_MS = 800;

/** `date` at `hour`:00, `days` days on, in local time. */
function dayAt(date: Date, days: number, hour: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    hour,
  );
}

/**
 * The quick picks offered at `now`, each with its time: in an hour (to the
 * minute), this evening while it is more than an hour away, tomorrow
 * morning and next Monday morning (a week on, on a Monday).
 */
export function quickReminders(now: Date): { pick: QuickPick; at: Date }[] {
  const hour = new Date(now.getTime() + 3_600_000);
  hour.setSeconds(0, 0);
  const evening = dayAt(now, 0, EVENING);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { pick: 'hour', at: hour },
    ...(evening.getTime() > hour.getTime()
      ? [{ pick: 'evening' as const, at: evening }]
      : []),
    { pick: 'tomorrow', at: dayAt(now, 1, MORNING) },
    { pick: 'monday', at: dayAt(now, toMonday, MORNING) },
  ];
}

/** A reminder's time of day, as the user's locale writes it. */
export const reminderTime = (date: Date) =>
  date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** A reminder's time in words: "Today, 16:30", "Tomorrow, 09:00" or a date. */
export function reminderText(at: Date, now: Date): string {
  const days = Math.round(
    (dayAt(at, 0, 12).getTime() - dayAt(now, 0, 12).getTime()) / 86_400_000,
  );
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : at.toLocaleDateString(undefined, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            ...(at.getFullYear() === now.getFullYear()
              ? {}
              : { year: 'numeric' }),
          });
  return `${day}, ${reminderTime(at)}`;
}

const QUICK_LABELS: Record<QuickPick, (at: Date) => string> = {
  hour: () => 'In 1 hour',
  evening: (at) => `This evening, ${reminderTime(at)}`,
  tomorrow: (at) => `Tomorrow, ${reminderTime(at)}`,
  monday: (at) => `Next Monday, ${reminderTime(at)}`,
};

/** `date` as a `datetime-local` value, in local time. */
export function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The reminder a `datetime-local` value means, as an ISO time; undefined for
 * one still being typed (a year like 0002) or not a time at all.
 */
export function typedReminder(value: string): string | undefined {
  if (!/^(19|2\d)\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value)) return undefined;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/**
 * What the Remind me field keeps between redraws, by task id: reminders sent
 * but not answered yet (a redraw from an older answer shows these), and the
 * tasks whose date and time field is open.
 */
export interface ReminderDrafts {
  sent: Map<string, string | null>;
  picking: Set<string>;
}

export const reminderDrafts = (): ReminderDrafts => ({
  sent: new Map(),
  picking: new Set(),
});

interface ReminderFieldOptions {
  task: Task;
  now: () => Date;
  drafts: ReminderDrafts;
  /** Sends the new reminder (null clears it), calling `done` once answered. */
  save(remindAt: string | null, done: () => void): void;
}

/**
 * The Remind me field of an open task: a menu of quick picks, "No reminder"
 * and "Pick a date and time…", which opens a date and time field. The menu
 * shows the reminder set.
 */
export function createReminderField({
  task,
  now,
  drafts,
  save,
}: ReminderFieldOptions): HTMLElement {
  const current = drafts.sent.has(task.id)
    ? (drafts.sent.get(task.id) ?? null)
    : task.remindAt;
  // A date and time field left open on another task closes.
  for (const id of drafts.picking)
    if (id !== task.id) drafts.picking.delete(id);
  const at = now();
  const quick = quickReminders(at);
  const choices: PickerChoice[] = [
    ...(current
      ? [{ value: 'set', text: reminderText(new Date(current), at) }]
      : []),
    { value: 'none', text: 'No reminder' },
    ...quick.map(({ pick, at: time }) => ({
      value: pick,
      text: QUICK_LABELS[pick](time),
    })),
    { value: 'custom', text: 'Pick a date and time…' },
  ];
  const field = el('div', { className: 'task-reminder-field' });
  const name = el('span', { textContent: 'Remind me' });
  const picker = createPicker({
    className: 'task-reminder-pick',
    choices,
    value: current ? 'set' : 'none',
  });
  picker.dataset.focusKey = 'detail:reminder';
  picker.setAttribute('aria-label', `${task.key} reminder`);
  field.append(name, picker);
  /**
   * Closes the date and time field; the menu shows the reminder again and
   * takes the focus the field had.
   */
  const close = () => {
    drafts.picking.delete(task.id);
    const focused = document.activeElement === input;
    input.hidden = true;
    picker.value = current ? 'set' : 'none';
    if (focused) picker.focus();
  };
  const send = (next: string | null) => {
    close();
    if (next === current) return;
    drafts.sent.set(task.id, next);
    save(next, () => {
      if (drafts.sent.get(task.id) === next) drafts.sent.delete(task.id);
    });
  };
  const input = timeInput(task, { current, now, send, close });
  input.hidden = !drafts.picking.has(task.id);
  field.append(input);
  picker.addEventListener('change', () => {
    const value = picker.value;
    if (value === 'custom') {
      drafts.picking.add(task.id);
      input.hidden = false;
      input.focus();
      return;
    }
    if (value === 'none') return send(null);
    // Worked out again: the field may have been drawn a while ago, and
    // "this evening" may have gone by since.
    const fresh = quickReminders(now());
    const time = (fresh.find((q) => q.pick === value) ?? fresh[0])?.at;
    if (time) send(time.toISOString());
  });
  return field;
}

/**
 * The date and time field: saved on blur or Enter once changed, or a moment
 * after a whole date and time is picked; Escape closes it unsaved. A time
 * already past is refused, with the field saying why.
 */
function timeInput(
  task: Task,
  {
    current,
    now,
    send,
    close,
  }: {
    current: string | null;
    now: () => Date;
    send: (next: string | null) => void;
    close: () => void;
  },
): HTMLInputElement {
  // Without a reminder it starts at the next whole hour after the next one.
  const shown = current
    ? new Date(current)
    : dayAt(now(), 0, now().getHours() + 2);
  const input = el('input', {
    type: 'datetime-local',
    // Its class holds the view's redraws while someone types in it.
    className: 'field small task-reminder-at',
    value: localInputValue(shown),
    min: localInputValue(now()),
  });
  input.dataset.focusKey = 'detail:reminder-at';
  input.setAttribute('aria-label', `${task.key} reminder date and time`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let edited = false;
  const commit = () => {
    clearTimeout(timer);
    if (!edited) return;
    const typed = input.validity.badInput
      ? undefined
      : typedReminder(input.value);
    if (!typed) return;
    if (new Date(typed).getTime() <= now().getTime()) {
      input.setCustomValidity('Pick a time from now on.');
      input.reportValidity();
      return;
    }
    // Sending hides the field, and its blur must not send again.
    edited = false;
    send(typed);
  };
  input.addEventListener('input', () => {
    edited = true;
    input.setCustomValidity('');
  });
  input.addEventListener('change', () => {
    edited = true;
    clearTimeout(timer);
    timer = setTimeout(commit, SETTLE_MS);
  });
  input.addEventListener('blur', () => {
    if (input.isConnected) commit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      commit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(timer);
      // Hiding the field blurs it: that must not save what was typed.
      edited = false;
      close();
    }
  });
  return input;
}

/**
 * Opens the task whose reminder the user clicked. A window opened for the
 * click hears of it before it connects to the host, so it waits until then.
 */
export function openRemindedTasks(
  api: FollowHostApi & Pick<AriadneBridge, 'onOpenTask'>,
  open: (taskId: string) => void,
): void {
  let pending: string | undefined;
  const host = followHost(api, {
    load: () => {
      const id = pending;
      pending = undefined;
      if (id) open(id);
    },
  });
  api.onOpenTask((id) => {
    if (host.connected()) open(id);
    else pending = id;
  });
}
