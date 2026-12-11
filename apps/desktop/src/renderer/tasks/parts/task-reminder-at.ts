import { localDay } from '@ariadne/contracts';
import { createDatePicker } from '../../date-picker/date-picker.ts';
import { el } from '../../dom.ts';
import { createTimeField } from '../../time-field/time-field.ts';

/** The moment a day (`YYYY-MM-DD`) and a time (`HH:MM`) mean, locally. */
export function reminderAt(day: string, time: string): Date | undefined {
  if (!day || !time) return undefined;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  return new Date(y, m - 1, d, hours, minutes);
}

/** `date`'s time of day as `HH:MM`, in local time. */
export function clockOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface ReminderAtFields {
  readonly element: HTMLElement;
  /** Shows the fields and opens the day's calendar. */
  open(): void;
  /** Hides the fields unsaved; the focus goes back to `back`. */
  hide(back: HTMLElement): void;
}

/**
 * A day and time field for a moment ahead, named `name` (such as "T-4
 * reminder" or "Snooze"): the app's date picker and time field side by
 * side. Remind me and Mail's Snooze and Send later use it. Picking a day moves on to the time; Enter, or leaving
 * both after a change, saves; Escape closes them unsaved. A time already
 * past is refused, with the time field saying why.
 */
export function createReminderAt(
  name: string,
  {
    current,
    now,
    send,
    close,
  }: {
    current: string | null;
    now: () => Date;
    send: (next: string) => void;
    close: () => void;
  },
): ReminderAtFields {
  // Without a reminder it starts at the next whole hour after the next one.
  const shown = current
    ? new Date(current)
    : new Date(
        now().getFullYear(),
        now().getMonth(),
        now().getDate(),
        now().getHours() + 2,
      );
  // Its class holds the view's redraws while someone is in it.
  const element = el('div', { className: 'task-reminder-at' });
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', `${name} date and time`);
  const day = createDatePicker({
    className: 'field small',
    label: `${name} day`,
    value: localDay(shown),
    clearable: false,
    today: () => localDay(now()),
  });
  day.dataset.focusKey = 'detail:reminder-day';
  const time = createTimeField({
    className: 'small',
    label: `${name} time`,
    value: clockOf(shown),
    required: true,
  });
  time.dataset.focusKey = 'detail:reminder-at';
  element.append(day, time);
  let edited = false;

  const commit = () => {
    if (!edited || element.hidden) return;
    const at = reminderAt(day.value, time.value);
    if (!at) {
      time.reportValidity();
      return;
    }
    if (at.getTime() <= now().getTime()) {
      time.setCustomValidity('Pick a time from now on.');
      time.reportValidity();
      return;
    }
    // Sending hides the fields, and their focus leaving must not send again.
    edited = false;
    send(at.toISOString());
  };

  day.addEventListener('change', () => {
    edited = true;
    // Drops "Pick a time from now on." and keeps the field's own message.
    time.check();
  });
  // Every pick moves on to the time, the day already set too (today).
  day.addEventListener('pick', () => {
    time.focus();
    time.select();
  });
  time.addEventListener('input', () => {
    edited = true;
  });
  // Leaving both saves. Focus inside the day's calendar stays inside, and a
  // calendar closed by a press outside saves once it is gone.
  element.addEventListener('focusout', (event) => {
    const to = event.relatedTarget;
    if (!document.hasFocus() || day.open) return;
    if (to instanceof Node && element.contains(to)) return;
    commit();
  });
  day.addEventListener('close', () => {
    if (!element.contains(document.activeElement)) commit();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target === time && !event.isComposing) {
      event.preventDefault();
      commit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Hiding the fields moves the focus out: that must not save.
      edited = false;
      close();
    }
  });

  return {
    element,
    open() {
      element.hidden = false;
      day.focus();
      if (!day.open) day.click();
    },
    hide(back) {
      const focused = element.contains(document.activeElement);
      edited = false;
      day.close();
      element.hidden = true;
      if (focused) back.focus();
    },
  };
}
