import { describe, expect, it, vi } from 'vitest';
import {
  createConnectLoads,
  retryWhileWanted,
  type ConnectLoadSteps,
} from './connect-loads.ts';

/** Lets every promise chain that is ready run; no real time passes. */
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
};
const timedOut = (method: string) => (): Promise<void> =>
  Promise.reject(new Error(`${method} timed out`));

/** Waits that end only when the test says so. */
function heldWaits() {
  const waiting: (() => void)[] = [];
  return {
    wait: () => new Promise<void>((resolve) => waiting.push(resolve)),
    /** Ends every wait so far. */
    release: () => {
      for (const resolve of waiting.splice(0)) resolve();
    },
    get count() {
      return waiting.length;
    },
  };
}

function steps(overrides: Partial<ConnectLoadSteps> = {}) {
  const done = () => Promise.resolve();
  return {
    saveAll: vi.fn(done),
    loadProjects: vi.fn(done),
    loadPages: vi.fn(done),
    loadShortcuts: vi.fn(done),
    loadTasks: vi.fn(done),
    catchUp: vi.fn(done),
    refreshShown: vi.fn(done),
    showError: vi.fn(),
    delaysMs: [1, 1],
    wait: () => Promise.resolve(),
    ...overrides,
  };
}

describe('createConnectLoads', () => {
  it('loads projects, then pages and shortcuts, then tasks', async () => {
    const order: string[] = [];
    const track = (name: string) => () => {
      order.push(name);
      return Promise.resolve();
    };
    const s = steps({
      saveAll: track('save'),
      loadProjects: track('projects'),
      loadPages: track('pages'),
      loadShortcuts: track('shortcuts'),
      loadTasks: track('tasks'),
      refreshShown: track('shown'),
    });
    createConnectLoads(s).connected(false);
    await settle();
    expect(order).toEqual([
      'save',
      'projects',
      'pages',
      'shortcuts',
      'tasks',
      'shown',
    ]);
    expect(s.catchUp).not.toHaveBeenCalled();
  });

  it('tries the first loads again when they time out while connected', async () => {
    // An update's first launch held the main process, so every call of the
    // first load timed out at once, and the sidebar stayed empty.
    const s = steps({
      loadProjects: vi
        .fn(timedOut('projects.list'))
        .mockImplementationOnce(timedOut('projects.list'))
        .mockImplementation(() => Promise.resolve()),
      loadPages: vi
        .fn(timedOut('pages.list'))
        .mockImplementationOnce(timedOut('pages.list'))
        .mockImplementation(() => Promise.resolve()),
    });
    createConnectLoads(s).connected(false);
    await settle();
    expect(s.loadProjects).toHaveBeenCalledTimes(2);
    expect(s.loadPages).toHaveBeenCalledTimes(2);
    expect(s.loadTasks).toHaveBeenCalledTimes(1);
    expect(s.showError).not.toHaveBeenCalled();
  });

  it('says why once, and still loads the rest, when every try fails', async () => {
    const s = steps({
      loadProjects: vi.fn(timedOut('projects.list')),
      loadTasks: vi.fn(timedOut('tasks.list')),
    });
    createConnectLoads(s).connected(false);
    await settle();
    expect(s.loadProjects).toHaveBeenCalledTimes(3);
    expect(s.loadTasks).toHaveBeenCalledTimes(3);
    expect(s.showError).toHaveBeenCalledOnce();
    expect(s.loadPages).toHaveBeenCalledOnce();
  });

  it('runs nothing more of a connection that ended, even after a reconnect', async () => {
    const waits = heldWaits();
    const s = steps({
      loadProjects: vi
        .fn(timedOut('projects.list'))
        .mockImplementationOnce(timedOut('projects.list'))
        .mockImplementation(() => Promise.resolve()),
      wait: waits.wait,
    });
    const loads = createConnectLoads(s);
    loads.connected(false);
    await settle();
    expect(waits.count).toBe(1);

    // The host goes away and comes back while the first load waits to retry.
    loads.disconnected();
    loads.connected(true);
    await settle();
    waits.release();
    await settle();

    // Only the new connection's loads ran.
    expect(s.loadProjects).toHaveBeenCalledTimes(2);
    expect(s.loadPages).toHaveBeenCalledOnce();
    expect(s.loadShortcuts).toHaveBeenCalledOnce();
    expect(s.loadTasks).toHaveBeenCalledOnce();
    expect(s.catchUp).toHaveBeenCalledOnce();
    expect(s.refreshShown).toHaveBeenCalledOnce();
    expect(s.showError).not.toHaveBeenCalled();
  });

  it('catches up after a reconnect', async () => {
    const s = steps();
    createConnectLoads(s).connected(true);
    await settle();
    expect(s.catchUp).toHaveBeenCalledOnce();
    expect(s.refreshShown).toHaveBeenCalledOnce();
  });
});

describe('retryWhileWanted', () => {
  const noWait = () => Promise.resolve();

  it('tries a failed load again until it works', async () => {
    const load = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('projects.list timed out'))
      .mockRejectedValueOnce(new Error('projects.list timed out'))
      .mockResolvedValue(undefined);
    const onError = vi.fn();
    const waits: number[] = [];
    await retryWhileWanted(load, {
      wanted: () => true,
      onError,
      delaysMs: [10, 20, 30],
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([10, 20]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('says why once every try has failed', async () => {
    const error = new Error('pages.list timed out');
    const load = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    const onError = vi.fn();
    await retryWhileWanted(load, {
      wanted: () => true,
      onError,
      delaysMs: [1, 1],
      wait: noWait,
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('stops quietly once the load is no longer wanted', async () => {
    let wanted = true;
    const load = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('x'));
    const onError = vi.fn();
    await retryWhileWanted(load, {
      wanted: () => wanted,
      onError,
      delaysMs: [1, 1, 1],
      wait: () => {
        // The connection drops while it waits: the reconnect loads anew.
        wanted = false;
        return Promise.resolve();
      },
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
});
