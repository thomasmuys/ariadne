// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatePicker } from '../date-picker/date-picker.ts';
import type { Picker } from '../picker/picker.ts';
import { clockOf, reminderAt } from '../reminder-at/reminder-at.ts';
import {
  openRemindedTasks,
  quickReminders,
  reminderText,
} from './task-reminder.ts';
import type { TimeField } from '../time-field/time-field.ts';
import { setup, task } from './tasks-test-setup.ts';

/** Thursday 10 December 2026, 14:20 local time. */
const NOW = new Date(2026, 11, 10, 14, 20, 35);

const local = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes);

describe('quick reminders', () => {
  it('offers an hour from now, this evening, tomorrow and next Monday', () => {
    expect(quickReminders(NOW)).toEqual([
      { pick: 'hour', at: local(10, 15, 20) },
      { pick: 'evening', at: local(10, 18) },
      { pick: 'tomorrow', at: local(11, 9) },
      { pick: 'monday', at: local(14, 9) },
    ]);
  });

  it('leaves this evening out once it is less than an hour away', () => {
    const picks = quickReminders(local(10, 17, 5));
    expect(picks.map((q) => q.pick)).toEqual(['hour', 'tomorrow', 'monday']);
  });

  it('means a week on by next Monday, on a Monday', () => {
    const monday = local(14, 8);
    expect(quickReminders(monday).at(-1)?.at).toEqual(local(21, 9));
  });
});

describe('reminder times', () => {
  it('names today and tomorrow, and the date further out', () => {
    expect(reminderText(local(10, 16, 30), NOW)).toMatch(/^Today, /);
    expect(reminderText(local(11, 9), NOW)).toMatch(/^Tomorrow, /);
    expect(reminderText(local(15, 9), NOW)).not.toMatch(/^(Today|Tomorrow)/);
  });

  it('puts a picked day and time together, and nothing without both', () => {
    expect(reminderAt('2026-12-11', '09:05')).toEqual(local(11, 9, 5));
    expect(clockOf(local(11, 9, 5))).toBe('09:05');
    expect(reminderAt('', '09:00')).toBeUndefined();
    expect(reminderAt('2026-12-11', '')).toBeUndefined();
  });
});

describe('the Remind me field', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function pick(root: HTMLElement, name: string, value: string): void {
    const picker = root.querySelector<Picker>(`[aria-label="${name}"]`)!;
    picker.value = value;
    picker.dispatchEvent(new Event('change'));
  }

  it('sets a quick pick, shows it, and clears it', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'tomorrow');
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: call.id, remindAt: local(11, 9).toISOString() },
    });
    const picker = t.root.querySelector<Picker>(
      `[aria-label="${call.key} reminder"]`,
    )!;
    expect(picker.value).toBe('set');
    expect(picker.textContent).toMatch(/^Tomorrow, /);

    pick(t.root, `${call.key} reminder`, 'none');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({ id: call.id, remindAt: null });
  });

  it('works a quick pick out when it is picked, not when drawn', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    // The field was drawn at 14:20; this evening is picked at 18:30.
    vi.setSystemTime(local(10, 18, 30));
    pick(t.root, `${call.key} reminder`, 'evening');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(10, 19, 30).toISOString(),
    });
  });

  function custom(root: HTMLElement, key: string) {
    const fields = root.querySelector<HTMLElement>('.task-reminder-at')!;
    const day = fields.querySelector<DatePicker>(
      `[aria-label$="${key} reminder day"]`,
    )!;
    const time = fields.querySelector<TimeField>(
      `[aria-label="${key} reminder time"]`,
    )!;
    const press = (target: HTMLElement, name: string) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true }),
      );
    const type = (text: string) => {
      time.focus();
      // As typed: the field's own setter would tidy the text.
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(time, text);
      time.dispatchEvent(new Event('input', { bubbles: true }));
    };
    return { fields, day, time, press, type };
  }

  it('opens a day and a time, starting two hours on, with the calendar open', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    expect(f.fields.hidden).toBe(false);
    expect(f.day.value).toBe('2026-12-10');
    expect(f.time.value).toBe('16:00');
    expect(f.day.open).toBe(true);
    f.day.close();
  });

  it('moves on to the time once a day is picked, and saves on Enter', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.day.value = '2026-12-12';
    f.day.dispatchEvent(new Event('pick'));
    f.day.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.activeElement).toBe(f.time);
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);

    f.type('4:45pm');
    f.press(f.time, 'Enter');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(12, 16, 45).toISOString(),
    });
    expect(f.fields.hidden).toBe(true);
  });

  it('moves on to the time when the day already set is picked again', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    // The calendar opens on today; Enter on its box picks today again.
    const box = document.querySelector<HTMLInputElement>('.date-picker-input')!;
    box.value = 'today';
    box.dispatchEvent(new Event('input'));
    f.press(box, 'Enter');
    expect(f.day.open).toBe(false);
    expect(document.activeElement).toBe(f.time);
    f.type('18:00');
    f.press(f.time, 'Enter');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(10, 18).toISOString(),
    });
    expect(document.activeElement).toBe(
      t.root.querySelector(`[aria-label="${call.key} reminder"]`),
    );
  });

  it('keeps saying why words are no time after a day is picked', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.type('soon');
    f.day.value = '2026-12-12';
    f.day.dispatchEvent(new Event('change', { bubbles: true }));
    expect(f.time.validationMessage).toBe(
      'Type a time, such as 9:30 or 14:00.',
    );
  });

  it('saves a change once a press outside closes the calendar', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.type('17:00');
    f.time.blur();
    f.day.focus();
    f.day.click();
    expect(f.day.open).toBe(true);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await t.settle();
    expect(f.day.open).toBe(false);
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(10, 17).toISOString(),
    });
  });

  it('saves a time moved with the arrow keys once left', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.time.focus();
    f.press(f.time, 'ArrowUp');
    f.time.blur();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(10, 16, 15).toISOString(),
    });
  });

  it('refuses a time already past, and words that are no time', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.type('9:00');
    f.press(f.time, 'Enter');
    f.type('soon');
    f.press(f.time, 'Enter');
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);
    expect(f.time.validity.valid).toBe(false);
    expect(f.fields.hidden).toBe(false);
  });

  it('saves when the focus leaves both fields after a change', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.type('17:30');
    f.time.blur();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(10, 17, 30).toISOString(),
    });
  });

  it('closes the date and time fields on Escape without saving', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const f = custom(t.root, call.key);
    f.day.close();
    f.type('16:45');
    f.press(f.time, 'Escape');
    await t.settle();
    expect(f.fields.hidden).toBe(true);
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);
    const picker = t.root.querySelector<Picker>(
      `[aria-label="${call.key} reminder"]`,
    )!;
    expect(picker.value).toBe('none');
    expect(document.activeElement).toBe(picker);
  });
});

describe('opening a reminded task', () => {
  it('waits for the host before opening, and opens once', async () => {
    let state: (s: { status: string }) => void = () => undefined;
    let openTask: (id: string) => void = () => undefined;
    const api = {
      getHostState: () => Promise.resolve({ status: 'connecting' }),
      onHostState: (listener: typeof state) => {
        state = listener;
        return () => undefined;
      },
      onHostEvent: () => () => undefined,
      onOpenTask: (listener: typeof openTask) => {
        openTask = listener;
        return () => undefined;
      },
    };
    const opened: string[] = [];
    openRemindedTasks(api as never, (id) => opened.push(id));
    await Promise.resolve();
    openTask('task-1');
    expect(opened).toEqual([]);
    state({ status: 'connected' });
    expect(opened).toEqual(['task-1']);
    state({ status: 'connected' });
    openTask('task-2');
    expect(opened).toEqual(['task-1', 'task-2']);
  });
});
