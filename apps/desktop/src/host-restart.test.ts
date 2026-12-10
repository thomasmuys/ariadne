import type { HealthResponse } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from './host-client.ts';
import {
  restoreAndReload,
  whenHostRestarted,
  type HostStates,
} from './host-restart.ts';

const health = (startedAt: string): HealthResponse => ({
  status: 'ok',
  protocolVersion: 1,
  hostVersion: 'dev',
  startedAt,
});

function fakeClient(state: HostConnectionState) {
  const listeners = new Set<(state: HostConnectionState) => void>();
  let current = state;
  const client: HostStates & { set(next: HostConnectionState): void } = {
    get state() {
      return current;
    },
    onState(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
  return { client, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('whenHostRestarted', () => {
  it('waits for a host that started later, not the same one reconnecting', async () => {
    const { client, listeners } = fakeClient({
      status: 'connected',
      health: health('2026-12-10T07:00:00.000Z'),
    });
    let restarted = false;
    void whenHostRestarted(client, 60_000).then(() => (restarted = true));

    client.set({ status: 'reconnecting', attempt: 1, retryInMs: 100 });
    client.set({
      status: 'connected',
      health: health('2026-12-10T07:00:00.000Z'),
    });
    await Promise.resolve();
    expect(restarted).toBe(false);

    client.set({
      status: 'connected',
      health: health('2026-12-10T07:05:00.000Z'),
    });
    await Promise.resolve();
    expect(restarted).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it('gives up waiting after the timeout', async () => {
    const { client, listeners } = fakeClient({ status: 'connecting' });
    let restarted = false;
    void whenHostRestarted(client, 60_000).then(() => (restarted = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(restarted).toBe(true);
    expect(listeners.size).toBe(0);
  });
});

describe('restoreAndReload', () => {
  function steps(saved = true) {
    const log: string[] = [];
    let restarted!: () => void;
    return {
      log,
      restart: () => restarted(),
      steps: {
        flushAll: () => {
          log.push('flush');
          return Promise.resolve(saved);
        },
        restore: (name: string) => {
          log.push(`restore ${name}`);
          return Promise.resolve();
        },
        whenRestarted: () =>
          new Promise<void>((resolve) => {
            log.push('wait');
            restarted = resolve;
          }),
        reloadAll: () => log.push('reload'),
      },
    };
  }

  it('saves, restores, reloads at once and again on the new host', async () => {
    const { log, restart, steps: s } = steps();
    const done = restoreAndReload('ariadne-2026-12-09.sqlite', s);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([
      'flush',
      'restore ariadne-2026-12-09.sqlite',
      'wait',
      'reload',
    ]);
    restart();
    await done;
    expect(log.at(-1)).toBe('reload');
    expect(log).toHaveLength(5);
  });

  it('restores nothing while a window cannot save', async () => {
    const { log, steps: s } = steps(false);
    await expect(
      restoreAndReload('ariadne-2026-12-09.sqlite', s),
    ).rejects.toThrow('could not be saved');
    expect(log).toEqual(['flush']);
  });

  it('reloads nothing when the host refuses the restore', async () => {
    const { log, steps: s } = steps();
    s.restore = () => Promise.reject(new Error('Agents are working'));
    await expect(
      restoreAndReload('ariadne-2026-12-09.sqlite', s),
    ).rejects.toThrow('Agents are working');
    expect(log).not.toContain('reload');
  });
});
