import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Runs } from './tracker.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Runs', () => {
  it('is idle with nothing started', async () => {
    const runs = new Runs({ quietMs: 1000 });
    expect(runs.active).toBe(false);
    await expect(runs.whenIdle()).resolves.toBeUndefined();
  });

  it('waits for an open run, then for the quiet period after it', async () => {
    const runs = new Runs({ quietMs: 1000 });
    const end = runs.begin();
    let idle = false;
    void runs.whenIdle().then(() => {
      idle = true;
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(runs.active).toBe(true);
    expect(idle).toBe(false);

    end();
    await vi.advanceTimersByTimeAsync(999);
    expect(idle).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(idle).toBe(true);
    expect(runs.active).toBe(false);
  });

  it('starts the quiet period again on each new call', async () => {
    const runs = new Runs({ quietMs: 1000 });
    runs.begin()();
    let idle = false;
    void runs.whenIdle().then(() => {
      idle = true;
    });
    await vi.advanceTimersByTimeAsync(800);
    runs.begin()();
    await vi.advanceTimersByTimeAsync(800);
    expect(idle).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(idle).toBe(true);
  });

  it('waits for every open run and ignores a second end', async () => {
    const runs = new Runs({ quietMs: 0 });
    const first = runs.begin();
    const second = runs.begin();
    let idle = false;
    void runs.whenIdle().then(() => {
      idle = true;
    });
    first();
    first();
    await vi.advanceTimersByTimeAsync(0);
    expect(idle).toBe(false);
    second();
    await vi.advanceTimersByTimeAsync(0);
    expect(idle).toBe(true);
  });
});
