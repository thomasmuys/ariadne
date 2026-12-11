// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from './commands/registry.ts';
import type { Shell } from './shell.ts';
import { addWindowCommands } from './window-commands.ts';
import { latestAnswer } from './latest-answer.ts';

function setUp(selectedProject?: string, openTask?: string) {
  document.body.innerHTML = '<main></main>';
  let answer: (task: { id: string }) => void = () => {};
  const call = vi.fn(
    () => new Promise<{ id: string }>((resolve) => (answer = resolve)),
  );
  const shell = {
    api: { call },
    commands: createCommandRegistry(() => {}),
    connected: true,
    selectedProject,
    opens: latestAnswer(),
    run: (work: Promise<unknown>) => void work,
  } as unknown as Shell;
  const actions = {
    toggleAssistant: vi.fn(),
    showTasks: vi.fn(),
    showRuns: vi.fn(),
    openTask: () => openTask,
    tasks: {
      today: { toggle: vi.fn(), ready: () => true },
      commands: () => [],
    },
  };
  addWindowCommands(shell, actions);
  return { shell, call, actions, answer: (id: string) => answer({ id }) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => vi.useRealTimers());

describe('addWindowCommands', () => {
  it('makes a task in the chosen project and opens it, title first', async () => {
    const t = setUp('loom');
    t.shell.commands.run('tasks.new');
    expect(t.call).toHaveBeenCalledWith('tasks.create', { projectId: 'loom' });
    t.answer('t1');
    await settle();
    expect(t.actions.showTasks).toHaveBeenCalledWith('t1', 'title');
  });

  it('leaves the user where they went while the task was made', async () => {
    const t = setUp();
    t.shell.commands.run('tasks.new');
    document.querySelector('main')!.dataset.view = 'runs';
    t.answer('t1');
    await settle();
    expect(t.actions.showTasks).not.toHaveBeenCalled();

    t.shell.commands.run('tasks.new');
    t.shell.opens.ask(); // a page opened meanwhile
    t.answer('t2');
    await settle();
    expect(t.actions.showTasks).not.toHaveBeenCalled();
  });

  it('starts a run in the chosen project, or opens Agent runs without one', () => {
    const t = setUp('loom');
    t.shell.commands.run('runs.start');
    expect(t.actions.showRuns).toHaveBeenCalledWith({
      start: { projectId: 'loom', prompt: '' },
    });
    const all = setUp();
    all.shell.commands.run('runs.start');
    expect(all.actions.showRuns).toHaveBeenCalledWith(undefined);
  });

  it('comments on the open task, and only when one is open', () => {
    const none = setUp();
    expect(none.shell.commands.run('tasks.comment')).toBe(false);
    const t = setUp(undefined, 't7');
    expect(t.shell.commands.run('tasks.comment')).toBe(true);
    expect(t.actions.showTasks).toHaveBeenCalledWith('t7', 'comment');
  });

  it('is off while the host is away', () => {
    const t = setUp();
    t.shell.connected = false;
    expect(t.shell.commands.list()).toEqual([]);
  });
});
