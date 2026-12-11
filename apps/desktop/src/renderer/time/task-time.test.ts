// @vitest-environment happy-dom
import type { HostEvent, TimeEntry } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTaskTime } from './task-time.ts';

const TASK = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';

/** A host that keeps entries in memory and tells listeners like the real one. */
function fakeHost(now: () => Date) {
  let entries: TimeEntry[] = [];
  let next = 0;
  const listeners = new Set<(event: HostEvent) => void>();
  // Like the real host's, events arrive after the call was sent.
  const changed = (...taskIds: string[]) =>
    queueMicrotask(() => {
      for (const listener of listeners)
        listener({
          type: 'event',
          event: 'timeEntries.changed',
          data: { taskIds },
        });
    });
  const id = () =>
    `00000000-0000-4000-8000-${String((next += 1)).padStart(12, '0')}`;
  const methods: Record<string, (params: never) => unknown> = {
    'timeEntries.list': ({ taskId }: { taskId: string }) =>
      entries
        .filter((e) => e.taskId === taskId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    'timeEntries.start': ({ taskId }: { taskId: string }) => {
      const at = now().toISOString();
      const running = entries.find((e) => e.endedAt === null);
      if (running) running.endedAt = at;
      const entry = { id: id(), taskId, startedAt: at, endedAt: null };
      entries.push(entry);
      changed(...(running ? [running.taskId] : []), taskId);
      return entry;
    },
    'timeEntries.stop': ({ id: stop }: { id: string }) => {
      const entry = entries.find((e) => e.id === stop)!;
      entry.endedAt = now().toISOString();
      changed(entry.taskId);
      return entry;
    },
    'timeEntries.add': (params: Omit<TimeEntry, 'id'>) => {
      const entry = { id: id(), ...params };
      entries.push(entry);
      changed(entry.taskId);
      return entry;
    },
    'timeEntries.update': ({ id: edit, ...times }: Partial<TimeEntry>) => {
      const entry = entries.find((e) => e.id === edit)!;
      Object.assign(entry, times);
      changed(entry.taskId);
      return entry;
    },
    'timeEntries.delete': ({ id: gone }: { id: string }) => {
      const entry = entries.find((e) => e.id === gone)!;
      entries = entries.filter((e) => e !== entry);
      changed(entry.taskId);
      return { deleted: gone };
    },
  };
  const api = {
    call: vi.fn((method: string, params: never) =>
      Promise.resolve(methods[method]!(params)),
    ),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { api, entries: () => entries };
}

function setup() {
  let clock = new Date(2026, 11, 10, 9, 0);
  const host = fakeHost(() => clock);
  const announced: string[] = [];
  const time = createTaskTime({
    api: host.api as never,
    onError: (error) => {
      throw error;
    },
    announce: (text) => announced.push(text),
    now: () => clock,
  });
  document.body.replaceChildren(time.element);
  const $ = <T extends HTMLElement>(selector: string) =>
    time.element.querySelector<T>(selector)!;
  const button = (name: string) =>
    [...time.element.querySelectorAll('button')].find(
      (b) => b.textContent === name,
    )!;
  const flush = async () => {
    for (let i = 0; i < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const later = (minutes: number) => {
    clock = new Date(clock.getTime() + minutes * 60_000);
  };
  const rows = () =>
    [...time.element.querySelectorAll('.task-time-length')].map(
      (length) => length.textContent,
    );
  return { time, host, announced, $, button, flush, later, rows };
}

afterEach(() => vi.useRealTimers());

describe('task time', () => {
  it('times a work session and shows the total on the task', async () => {
    const t = setup();
    await t.time.show(TASK, 'T-1');
    expect(t.time.element.hidden).toBe(false);
    expect(t.$('.task-time-empty').hidden).toBe(false);
    expect(t.$('.task-time-total').textContent).toBe('Total 0m');

    t.button('Start timer').click();
    await t.flush();
    expect(t.button('Stop timer').getAttribute('aria-label')).toBe(
      'Stop timer on T-1',
    );
    expect(t.$('.task-time-empty').hidden).toBe(true);
    t.later(25);
    t.button('Stop timer').click();
    await t.flush();

    expect(t.$('.task-time-total').textContent).toBe('Total 25m');
    expect(t.rows()).toEqual(['25m']);
    expect(t.announced).toEqual([
      'Started the timer on T-1.',
      'Stopped the timer on T-1.',
    ]);
  });

  it('ticks while the timer runs, without replacing the buttons', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = setup();
    await t.time.show(TASK, 'T-1');
    t.button('Start timer').click();
    await t.flush();
    const edit = t.button('Edit');
    t.later(1);
    vi.advanceTimersByTime(1000);
    expect(t.rows()).toEqual(['0:01:00']);
    expect(t.$('.task-time-total').textContent).toBe('Total 1m');
    expect(t.button('Edit')).toBe(edit);
  });

  it('stops this timer when one starts on another task', async () => {
    const t = setup();
    await t.time.show(TASK, 'T-1');
    t.button('Start timer').click();
    await t.flush();
    t.later(10);
    await t.host.api.call('timeEntries.start', {
      taskId: OTHER,
    } as never);
    await t.flush();
    expect(t.button('Start timer')).toBeDefined();
    expect(t.rows()).toEqual(['10m']);
  });

  it('adds and edits entries by hand, and says why one is refused', async () => {
    const t = setup();
    await t.time.show(TASK, 'T-1');
    t.button('Add time').click();
    const form = t.$<HTMLFormElement>('.task-time-form');
    expect(form.hidden).toBe(false);
    const day = form.querySelector<HTMLButtonElement>('.date-picker');
    const [from, to] = form.querySelectorAll<HTMLInputElement>('.time-field');
    // The hour before now, by default.
    expect([day!.value, from!.value, to!.value]).toEqual([
      '2026-12-10',
      '08:00',
      '09:00',
    ]);
    from!.value = '07:30';
    form.requestSubmit();
    await t.flush();
    await t.flush();
    expect(form.hidden).toBe(true);
    expect(t.$('.task-time-total').textContent).toBe('Total 1h 30m');

    t.button('Edit').click();
    expect(form.hidden).toBe(false);
    day!.value = '2026-12-11';
    form.requestSubmit();
    await t.flush();
    expect(form.hidden).toBe(false);
    expect(t.$('.task-time-problem').textContent).toBe(
      'An entry cannot start in the future.',
    );
    day!.value = '2026-12-10';
    to!.value = '08:00';
    form.requestSubmit();
    await t.flush();
    await t.flush();
    expect(form.hidden).toBe(true);
    expect(t.rows()).toEqual(['30m']);
    expect(t.announced).toEqual(['Added time to T-1.', 'Saved the entry.']);
  });

  it('deletes an entry and moves focus to Add time', async () => {
    const t = setup();
    await t.time.show(TASK, 'T-1');
    t.button('Start timer').click();
    await t.flush();
    t.button('Delete').focus();
    t.button('Delete').click();
    await t.flush();
    expect(t.rows()).toEqual([]);
    expect(document.activeElement).toBe(t.button('Add time'));
  });

  it('waits with a new list while a row is pressed', async () => {
    const t = setup();
    await t.time.show(TASK, 'T-1');
    t.button('Start timer').click();
    await t.flush();
    const edit = t.button('Edit');
    edit.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    t.later(5);
    t.button('Stop timer').click();
    await t.flush();
    expect(t.button('Edit')).toBe(edit);
    document.dispatchEvent(new Event('pointerup'));
    await t.flush();
    expect(t.rows()).toEqual(['5m']);
  });

  it('drops a late list for a task no longer shown', async () => {
    const t = setup();
    await t.host.api.call('timeEntries.add', {
      taskId: TASK,
      startedAt: new Date(2026, 11, 10, 8).toISOString(),
      endedAt: new Date(2026, 11, 10, 8, 30).toISOString(),
    } as never);
    const shown = t.time.show(TASK, 'T-1');
    void t.time.show(undefined);
    await shown;
    expect(t.time.element.hidden).toBe(true);
    expect(t.rows()).toEqual([]);
  });
});
