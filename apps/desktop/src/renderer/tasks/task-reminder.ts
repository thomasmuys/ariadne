import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { createPicker } from '../picker/picker.ts';
import { createReminderAt } from '../reminder-at/reminder-at.ts';

/** A quick pick in the Remind me menu. */
type QuickPick = 'hour' | 'evening' | 'tomorrow' | 'monday';

/** Hour of "this evening", and the latest hour it is still offered. */
const EVENING = 18;
/** Hour of "tomorrow" and "next Monday". */
const MORNING = 9;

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
    custom.hide(picker);
    picker.value = current ? 'set' : 'none';
  };
  const send = (next: string | null) => {
    close();
    if (next === current) return;
    drafts.sent.set(task.id, next);
    save(next, () => {
      if (drafts.sent.get(task.id) === next) drafts.sent.delete(task.id);
    });
  };
  const custom = createReminderAt(`${task.key} reminder`, {
    current,
    now,
    send,
    close,
  });
  custom.element.hidden = !drafts.picking.has(task.id);
  field.append(custom.element);
  picker.addEventListener('change', () => {
    const value = picker.value;
    if (value === 'custom') {
      drafts.picking.add(task.id);
      custom.open();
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
