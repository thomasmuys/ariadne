import { ChildProcess } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { waitForInstalledWindow } from '../tooling/windows-installed-window.ts';

function fixture() {
  const state = {
    present: true,
    visible: false,
    loading: false,
    crashed: false,
  };
  const window = {
    id: 1,
    isDestroyed: () => false,
    isVisible: () => state.visible,
    webContents: {
      isLoading: () => state.loading,
      isCrashed: () => state.crashed,
    },
  };
  const context = {
    __smokeWindow: undefined as typeof window | undefined,
    __smokeElectron: {
      BrowserWindow: { getAllWindows: () => (state.present ? [window] : []) },
    },
  };
  const timeouts: number[] = [];
  const desktop = {
    process: new ChildProcess(),
    evaluate: vi.fn((expression: string, timeout: number = 20_000) => {
      timeouts.push(timeout);
      // Execute the real inspector expression, including native visibility and
      // selected-window binding. The simulated window has no show/focus method.
      const result: unknown = runInNewContext(expression, context);
      return Promise.resolve(result);
    }),
  };
  return { state, window, context, desktop, timeouts };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('waits through absent and loaded-but-hidden states for the same naturally shown window', async () => {
  const { state, window, context, desktop, timeouts } = fixture();
  state.present = false;
  let now = 100;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const observations: Record<string, unknown>[] = [];
  await waitForInstalledWindow(desktop, 1_000, (sample) => {
    observations.push(sample);
    now += 100;
    if (!state.present) state.present = true;
    else if (!state.visible) {
      // A different visible window must not replace the original hidden one.
      context.__smokeElectron.BrowserWindow.getAllWindows = () => [
        { ...window, id: 2, isVisible: () => true },
      ];
      state.visible = true;
    }
  });
  expect(observations).toEqual([
    { present: false },
    {
      present: true,
      id: 1,
      destroyed: false,
      visible: false,
      loading: false,
      crashed: false,
    },
    {
      present: true,
      id: 1,
      destroyed: false,
      visible: true,
      loading: false,
      crashed: false,
    },
  ]);
  expect(context.__smokeWindow).toBe(window);
  expect(timeouts).toEqual([900, 800, 700]);
});

it.each(['never shown', 'still loading', 'late visible result'])(
  'rejects %s at the unchanged startup deadline',
  async (condition) => {
    const { state, desktop } = fixture();
    state.visible = condition !== 'never shown';
    state.loading = condition === 'still loading';
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const observed: Record<string, unknown>[] = [];
    await expect(
      waitForInstalledWindow(desktop, 200, (sample) => {
        observed.push(sample);
        now = 200;
      }),
    ).rejects.toThrow('within the startup deadline');
    expect(observed).toHaveLength(1);
    expect(desktop.evaluate).toHaveBeenCalledTimes(1);
  },
);

it('does not probe after the child has exited', async () => {
  const { desktop } = fixture();
  Object.defineProperty(desktop.process, 'exitCode', { value: 0 });
  await expect(
    waitForInstalledWindow(desktop, performance.now() + 1_000, () => {}),
  ).rejects.toThrow('process exited');
  expect(desktop.evaluate).not.toHaveBeenCalled();
});

it('preserves inspector failures rather than retrying them as startup delay', async () => {
  const { desktop } = fixture();
  const failure = new Error('Inspector disconnected');
  desktop.evaluate.mockRejectedValueOnce(failure);
  await expect(
    waitForInstalledWindow(desktop, performance.now() + 1_000, () => {}),
  ).rejects.toBe(failure);
  expect(desktop.evaluate).toHaveBeenCalledTimes(1);
});

it('fails immediately for a crashed renderer', async () => {
  const { state, desktop } = fixture();
  state.crashed = true;
  await expect(
    waitForInstalledWindow(desktop, performance.now() + 1_000, () => {}),
  ).rejects.toThrow('renderer crashed');
  expect(desktop.evaluate).toHaveBeenCalledTimes(1);
});
