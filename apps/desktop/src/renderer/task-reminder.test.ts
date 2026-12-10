// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from './picker/picker.ts';
import {
  localInputValue,
  openRemindedTasks,
  quickReminders,
  reminderText,
  typedReminder,
} from './task-reminder.ts';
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

  it('reads a typed date and time, and nothing half typed', () => {
    expect(typedReminder(localInputValue(local(11, 9)))).toBe(
      local(11, 9).toISOString(),
    );
    expect(typedReminder('0002-12-11T09:00')).toBeUndefined();
    expect(typedReminder('')).toBeUndefined();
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

  it('saves a picked date and time on Enter, and refuses one already past', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const input = t.root.querySelector<HTMLInputElement>('.task-reminder-at')!;
    expect(input.hidden).toBe(false);
    const enter = () =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    input.value = localInputValue(local(10, 9));
    input.dispatchEvent(new Event('input'));
    enter();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);

    input.value = localInputValue(local(12, 16, 45));
    input.dispatchEvent(new Event('input'));
    enter();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: call.id,
      remindAt: local(12, 16, 45).toISOString(),
    });
  });

  it('closes the date and time field on Escape without saving', async () => {
    const call = task('Call the printer', 'todo', 0);
    const t = setup([call]);
    await t.view.show(call.id);
    pick(t.root, `${call.key} reminder`, 'custom');
    const input = t.root.querySelector<HTMLInputElement>('.task-reminder-at')!;
    input.value = localInputValue(local(12, 16, 45));
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    input.dispatchEvent(new Event('blur'));
    await t.settle();
    expect(input.hidden).toBe(true);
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
