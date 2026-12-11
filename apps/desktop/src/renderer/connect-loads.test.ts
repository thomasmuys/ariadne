import { describe, expect, it, vi } from 'vitest';
import { createConnectLoads, type ConnectLoadSteps } from './connect-loads.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const timedOut = (method: string) => (): Promise<void> =>
  Promise.reject(new Error(`${method} timed out`));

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

  it('says why once every try failed, and still loads the rest', async () => {
    const s = steps({ loadProjects: vi.fn(timedOut('projects.list')) });
    createConnectLoads(s).connected(false);
    await settle();
    expect(s.loadProjects).toHaveBeenCalledTimes(3);
    expect(s.showError).toHaveBeenCalledOnce();
    expect(s.loadPages).toHaveBeenCalledOnce();
    expect(s.loadTasks).toHaveBeenCalledOnce();
  });

  it('stops trying once the connection ends', async () => {
    const s = steps({
      loadProjects: vi.fn(timedOut('projects.list')),
      delaysMs: [50, 50],
    });
    const loads = createConnectLoads(s);
    loads.connected(false);
    await settle();
    loads.disconnected();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(s.loadProjects).toHaveBeenCalledOnce();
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
