// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from './commands/registry.ts';
import { createSearchPalette } from './search-palette.ts';
import type { Shell } from './shell.ts';

function setUp() {
  document.body.innerHTML = `
    <button id="search">Search</button>
    <div id="palette" hidden><div>
      <input id="palette-input" /><ul id="palette-results"></ul>
    </div></div>`;
  const answers: Record<string, unknown> = {
    'pages.search': [{ id: 'p1', title: 'New task ideas', snippet: '' }],
    'tasks.search': [],
    'search.meaning': { state: 'ready', hits: [] },
    'browserHistory.suggest': [],
    'mail.search': [],
  };
  const call = vi.fn(async (method: string) => answers[method]);
  const commands = createCommandRegistry(() => {});
  const newTask = vi.fn();
  commands.add({ id: 'tasks.new', title: 'New task', run: newTask });
  const browserAction = vi.fn(async () => undefined);
  const showView = vi.fn();
  const showTasks = vi.fn();
  const shell = {
    showTasks,
    api: { call, browserAction, onHostState: () => () => undefined },
    showView,
    commands,
    connected: true,
    pages: [],
    pagesById: new Map(),
    pendingRenames: new Map(),
    saveAll: async () => true,
    showError: vi.fn(),
  } as unknown as Shell;
  const button = document.querySelector<HTMLButtonElement>('#search')!;
  const openMail = vi.fn();
  createSearchPalette(shell, button, openMail);
  const input = document.querySelector<HTMLInputElement>('#palette-input')!;
  const type = async (text: string) => {
    button.click();
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(100);
  };
  const rows = () =>
    [...document.querySelectorAll('#palette-results [role=option]')].map(
      (row) => row.textContent,
    );
  const enter = () =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  return {
    call,
    newTask,
    type,
    rows,
    enter,
    answers,
    browserAction,
    showView,
    showTasks,
    openMail,
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('search palette', () => {
  it('lists a command whose title starts with the text before what search found, and runs it', async () => {
    const t = setUp();
    await t.type('new task');
    expect(t.rows()).toEqual(['New task', 'New task ideas']);
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.newTask).toHaveBeenCalledTimes(1);
  });

  it('lists only commands after >, without asking the host', async () => {
    const t = setUp();
    await t.type('> new');
    expect(t.rows()).toEqual(['New task']);
    expect(t.call).not.toHaveBeenCalled();
  });

  it('finds bookmarks and visited pages, and opens one in a tab of its profile', async () => {
    const t = setUp();
    t.answers['pages.search'] = [];
    t.answers['browserHistory.suggest'] = [
      { url: 'https://docs.godotengine.org/', title: 'Docs', bookmarked: true },
      {
        url: 'https://godotengine.org/',
        title: 'Godot Engine',
        bookmarked: false,
        profile: 'p-1',
        visitedAt: '2026-12-09T10:00:00.000Z',
      },
    ];
    await t.type('godot');
    expect(t.call).toHaveBeenCalledWith('browserHistory.suggest', {
      query: 'godot',
      limit: 5,
    });
    expect(t.rows()).toEqual([
      'DocsBookmarkdocs.godotengine.org',
      'Godot EngineVisitedgodotengine.org',
    ]);
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).toHaveBeenCalledWith({
      type: 'open',
      text: 'https://godotengine.org/',
      profile: 'p-1',
    });
    expect(t.showView).toHaveBeenCalledWith('browser');
  });

  it('finds mail, marked Mail, after pages and opens it in Mail', async () => {
    const t = setUp();
    t.answers['mail.search'] = [
      {
        id: 7,
        from: { name: 'Ann Lee', address: 'ann@example.com' },
        subject: 'Lunch',
        date: '2026-12-10T08:00:00.000Z',
        seen: false,
        snippet: '\u0002Ann\u0003 Lee',
      },
    ];
    t.answers['pages.search'] = [
      { id: 'p1', title: 'Annual plan', snippet: '' },
    ];
    await t.type('ann');
    expect(t.call).toHaveBeenCalledWith('mail.search', {
      query: 'ann',
      limit: 5,
    });
    expect(t.rows()).toEqual(['Annual plan', 'LunchMailAnn Lee']);
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.openMail).toHaveBeenCalledWith(7);
  });

  it('asks the host for a few tasks, lists them before pages and opens one', async () => {
    const t = setUp();
    const id = '00000000-0000-4000-8000-000000000003';
    t.answers['tasks.search'] = [
      { id, key: 'T-3', title: 'Plan new task flow', status: 'todo' },
    ];
    await t.type('new task');
    expect(t.call).toHaveBeenCalledWith('tasks.search', {
      query: 'new task',
      limit: 5,
    });
    expect(t.call).not.toHaveBeenCalledWith('tasks.list');
    expect(t.rows()).toEqual([
      'New task',
      'T-3Plan new task flow',
      'New task ideas',
    ]);
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.showTasks).toHaveBeenCalledWith(id);
  });

  it('still lists pages when mail search fails', async () => {
    const t = setUp();
    t.call.mockImplementation(async (method: string) => {
      if (method === 'mail.search') throw new Error('mail is away');
      return t.answers[method];
    });
    await t.type('new task');
    expect(t.rows()).toEqual(['New task', 'New task ideas']);
  });
});

const input = () => document.querySelector<HTMLInputElement>('#palette-input')!;
