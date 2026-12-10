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
    'tasks.list': [],
    'search.meaning': { state: 'ready', hits: [] },
  };
  const call = vi.fn(async (method: string) => answers[method]);
  const commands = createCommandRegistry(() => {});
  const newTask = vi.fn();
  commands.add({ id: 'tasks.new', title: 'New task', run: newTask });
  const shell = {
    api: { call },
    commands,
    connected: true,
    pages: [],
    pagesById: new Map(),
    pendingRenames: new Map(),
    saveAll: async () => true,
    showError: vi.fn(),
  } as unknown as Shell;
  const button = document.querySelector<HTMLButtonElement>('#search')!;
  createSearchPalette(shell, button);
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
  return { call, newTask, type, rows, enter };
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
});
