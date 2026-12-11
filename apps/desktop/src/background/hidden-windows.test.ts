import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HiddenWindows } from './hidden-windows.ts';

interface FakeWindow {
  name: string;
  audible: boolean;
  saves: boolean;
  closed: boolean;
}

function setUp(delayMs = 1000, recheckMs = 100) {
  const hidden = new HiddenWindows<FakeWindow>({
    delayMs,
    recheckMs,
    isAudible: (window) => window.audible,
    close: (window) => {
      if (window.saves) window.closed = true;
      return Promise.resolve(window.saves);
    },
  });
  const window = (name: string): FakeWindow => ({
    name,
    audible: false,
    saves: true,
    closed: false,
  });
  return { hidden, window };
}

describe('HiddenWindows', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('closes a window that stays hidden for the delay', async () => {
    const { hidden, window } = setUp();
    const main = window('main');
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(999);
    expect(main.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(main.closed).toBe(true);
    expect(hidden.waiting(main)).toBe(false);
  });

  it('keeps a window shown again before the delay', async () => {
    const { hidden, window } = setUp();
    const main = window('main');
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(500);
    hidden.shown(main);
    await vi.advanceTimersByTimeAsync(5000);
    expect(main.closed).toBe(false);
  });

  it('starts the delay again each time a window hides', async () => {
    const { hidden, window } = setUp();
    const main = window('main');
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(800);
    hidden.shown(main);
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(800);
    expect(main.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(main.closed).toBe(true);
  });

  it('keeps a window playing sound and closes it once it stops', async () => {
    const { hidden, window } = setUp();
    const main = window('main');
    main.audible = true;
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(1000);
    expect(main.closed).toBe(false);
    main.audible = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(main.closed).toBe(true);
  });

  it('tries again later when the window could not save', async () => {
    const { hidden, window } = setUp();
    const main = window('main');
    main.saves = false;
    hidden.hidden(main);
    await vi.advanceTimersByTimeAsync(1000);
    expect(main.closed).toBe(false);
    expect(hidden.waiting(main)).toBe(true);
    main.saves = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(main.closed).toBe(true);
  });

  it('times each window on its own', async () => {
    const { hidden, window } = setUp();
    const first = window('first');
    const second = window('second');
    hidden.hidden(first);
    await vi.advanceTimersByTimeAsync(500);
    hidden.hidden(second);
    await vi.advanceTimersByTimeAsync(500);
    expect([first.closed, second.closed]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(500);
    expect(second.closed).toBe(true);
  });
});
