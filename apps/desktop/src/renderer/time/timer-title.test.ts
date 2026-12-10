import type { HostEvent, RunningTimer } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showTimerInTitle, timerTitle } from './timer-title.ts';

const running: RunningTimer = {
  entry: {
    id: '00000000-0000-4000-8000-000000000001',
    taskId: '00000000-0000-4000-8000-000000000002',
    startedAt: '2026-12-10T09:00:00.000Z',
    endedAt: null,
  },
  taskKey: 'T-3',
  taskTitle: 'Write the design doc',
};

afterEach(() => vi.useRealTimers());

describe('timerTitle', () => {
  it('puts the running time and the task before the app name', () => {
    expect(
      timerTitle(running, 'Ariadne', new Date('2026-12-10T09:12:34.000Z')),
    ).toBe('0:12:34 · T-3 Write the design doc — Ariadne');
    expect(
      timerTitle(
        { ...running, taskTitle: ' ' },
        'Ariadne',
        new Date('2026-12-10T09:00:00.000Z'),
      ),
    ).toBe('0:00:00 · T-3 Untitled — Ariadne');
    expect(timerTitle(null, 'Ariadne', new Date())).toBe('Ariadne');
  });
});

describe('showTimerInTitle', () => {
  it('follows timers started and stopped anywhere, ticking every second', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = new Date('2026-12-10T09:00:05.000Z');
    let answer: RunningTimer | null = running;
    const listeners: ((event: HostEvent) => void)[] = [];
    const target = { title: 'Ariadne' };
    showTimerInTitle({
      api: {
        call: () => Promise.resolve(answer),
        onHostEvent: (listener: (event: HostEvent) => void) => {
          listeners.push(listener);
          return () => {};
        },
        getHostState: () => Promise.resolve({ status: 'connected' }),
        onHostState: () => () => {},
      } as never,
      target,
      now: () => clock,
    });
    await vi.waitFor(() =>
      expect(target.title).toBe('0:00:05 · T-3 Write the design doc — Ariadne'),
    );
    expect(target.title).toBe('0:00:05 · T-3 Write the design doc — Ariadne');
    clock = new Date('2026-12-10T09:00:06.000Z');
    vi.advanceTimersByTime(1000);
    expect(target.title).toBe('0:00:06 · T-3 Write the design doc — Ariadne');

    answer = null;
    for (const listener of listeners)
      listener({
        type: 'event',
        event: 'timeEntries.changed',
        data: { taskIds: [running.entry.taskId] },
      });
    await Promise.resolve();
    await Promise.resolve();
    expect(target.title).toBe('Ariadne');
    vi.advanceTimersByTime(5000);
    expect(target.title).toBe('Ariadne');
  });

  it('asks for the running timer only once the host is connected', async () => {
    const call = vi.fn(() => Promise.resolve(running));
    let hostState: (state: { status: string }) => void = () => undefined;
    const target = { title: 'Ariadne' };
    showTimerInTitle({
      api: {
        call,
        onHostEvent: () => () => {},
        getHostState: () => Promise.resolve({ status: 'connecting' }),
        onHostState: (listener: (state: { status: string }) => void) => {
          hostState = listener;
          return () => {};
        },
      } as never,
      target,
      now: () => new Date('2026-12-10T09:00:05.000Z'),
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(call).not.toHaveBeenCalled();
    expect(target.title).toBe('Ariadne');

    hostState({ status: 'connected' });
    await vi.waitFor(() =>
      expect(target.title).toBe('0:00:05 · T-3 Write the design doc — Ariadne'),
    );
    expect(call).toHaveBeenCalledTimes(1);
  });
});
