import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForRecoveredFrames } from '../tooling/desktop-readiness.ts';

function sample(visibility = 'visible', frames = [1010, 1020]) {
  return {
    at: 1025,
    pid: 42,
    window: { visible: true },
    renderer: {
      pid: 42,
      heading: 'Workspace',
      visibility,
      frames,
      transitions: [{ at: 1000, visibility }],
    },
  };
}

function inspector(state = sample()) {
  return {
    renderer: vi
      .fn<(expression: string, timeout?: number) => Promise<unknown>>()
      .mockResolvedValue(undefined),
    evaluate: vi
      .fn<(expression: string, timeout?: number) => Promise<unknown>>()
      .mockResolvedValue(state),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('recovered frame readiness', () => {
  it('executes the renderer probe across hidden, visible, and hidden-again transitions', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const listeners = new Map<string, () => void>();
    const frames = new Map<number, () => void>();
    let sequence = 0;
    let cleanup: (() => void) | undefined;
    const document = {
      visibilityState: 'hidden',
      querySelector: () => ({ textContent: 'Workspace' }),
      addEventListener: (name: string, listener: () => void) => {
        listeners.set(name, listener);
      },
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
    };
    const renderer = {
      document,
      Date,
      requestAnimationFrame: (callback: () => void) => {
        frames.set(++sequence, callback);
        return sequence;
      },
      cancelAnimationFrame: (id: number) => {
        frames.delete(id);
      },
      setTimeout: (callback: () => void) => {
        cleanup = callback;
        return 1;
      },
      clearTimeout: () => {},
    };
    const evaluateRenderer = (expression: string): Promise<unknown> =>
      Promise.resolve(runInNewContext(expression, renderer));
    const main = {
      Date,
      __smokeWindow: {
        isVisible: () => true,
        isFocused: () => false,
        isMinimized: () => false,
        webContents: {
          getOSProcessId: () => 42,
          isCrashed: () => false,
          isLoading: () => false,
          executeJavaScript: evaluateRenderer,
        },
      },
    };
    const tick = () => {
      const pending = [...frames.values()];
      frames.clear();
      now += 10;
      for (const callback of pending) callback();
    };
    let polls = 0;
    const desktop = {
      renderer: evaluateRenderer,
      evaluate: async (expression: string): Promise<unknown> => {
        if (polls++ === 0) {
          expect(frames.size).toBe(0);
        } else {
          document.visibilityState = 'visible';
          listeners.get('visibilitychange')?.();
          tick();
          document.visibilityState = 'hidden';
          listeners.get('visibilitychange')?.();
          expect(frames.size).toBe(0);
          document.visibilityState = 'visible';
          listeners.get('visibilitychange')?.();
          tick();
          tick();
        }
        const result: unknown = await runInNewContext(expression, main);
        return result;
      },
    };
    const observations: Record<string, unknown> = {};
    await waitForRecoveredFrames(desktop, 42, 1500, observations);
    expect(observations.status).toBe('ready');
    expect(observations.samples).toMatchObject([
      { renderer: { visibility: 'hidden', frames: [] } },
      { renderer: { visibility: 'visible', frames: [1020, 1030] } },
    ]);
    expect(listeners.size).toBe(0);
    expect(frames.size).toBe(0);
    expect(cleanup).toBeTypeOf('function');
    cleanup?.();
    expect(listeners.size).toBe(0);
  });

  it('records observed visible frame timestamps on the same PID without awaiting a frame promise', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1025);
    const desktop = inspector();
    const observations: Record<string, unknown> = {};
    await waitForRecoveredFrames(desktop, 42, 1500, observations);
    expect(observations.status).toBe('ready');
    expect(observations.samples).toEqual([sample()]);
    expect(desktop.renderer.mock.calls[0]?.[0]).toContain(
      'requestAnimationFrame(tick)',
    );
    expect(desktop.renderer.mock.calls[0]?.[0]).not.toMatch(
      /await|new Promise/,
    );
    expect(desktop.renderer.mock.calls[1]?.[0]).toContain('cleanup()');
    expect(desktop.evaluate.mock.calls[0]?.[1]).toBe(475);
  });

  it('never starts an already-expired probe or resets its deadline', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1500);
    const desktop = inspector();
    const observations: Record<string, unknown> = {};
    await expect(
      waitForRecoveredFrames(desktop, 42, 1500, observations),
    ).rejects.toThrow(/recovery deadline/);
    expect(desktop.renderer).not.toHaveBeenCalled();
    expect(desktop.evaluate).not.toHaveBeenCalled();
    expect(observations.status).toBe('failed');
  });

  it.each([
    { label: 'hidden document', state: sample('hidden', []) },
    { label: 'no frame callback', state: sample('visible', []) },
    { label: 'one frame callback', state: sample('visible', [1010]) },
  ])(
    'retains $label observations and fails at the original deadline',
    async ({ label, state }) => {
      let now = 1025;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const desktop = inspector(state);
      desktop.evaluate.mockImplementation(() => {
        now = 1500;
        return Promise.resolve(state);
      });
      const observations: Record<string, unknown> = {};
      await expect(
        waitForRecoveredFrames(desktop, 42, 1500, observations),
      ).rejects.toThrow(
        label === 'hidden document' ? /occluded/ : /recovery deadline/,
      );
      expect(observations.samples).toEqual([state]);
      expect(observations.status).toBe('failed');
      expect(desktop.evaluate).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['pid', 'marker-pid', 'heading', 'frame-deadline'] as const)(
    'rejects changed %s instead of claiming frame readiness',
    async (changed) => {
      vi.spyOn(Date, 'now').mockReturnValue(1025);
      const state = sample();
      if (changed === 'pid') state.pid = 43;
      if (changed === 'marker-pid') state.renderer.pid = 43;
      if (changed === 'heading') state.renderer.heading = 'Other page';
      if (changed === 'frame-deadline') state.renderer.frames = [1510, 1520];
      const desktop = inspector(state);
      const observations: Record<string, unknown> = {};
      await expect(
        waitForRecoveredFrames(desktop, 42, 1500, observations),
      ).rejects.toThrow();
      expect(observations.status).toBe('failed');
      expect(desktop.renderer.mock.calls.at(-1)?.[0]).toContain('cleanup()');
    },
  );

  it('reduces the available per-request timeout as polling consumes the interval', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const desktop = inspector();
    desktop.evaluate.mockImplementationOnce(() => {
      now = 1200;
      return Promise.resolve(sample('hidden', []));
    });
    await waitForRecoveredFrames(desktop, 42, 1500, {});
    expect(desktop.evaluate.mock.calls.map((call) => call[1])).toEqual([
      500, 300,
    ]);
  });
});
