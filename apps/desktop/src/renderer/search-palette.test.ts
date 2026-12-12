// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from './commands/registry.ts';
import { createSearchPalette } from './search-palette.ts';
import type { Shell } from './shell.ts';
import type {
  RecentItem,
  RecentTarget,
  SharedFolderState,
} from '@ariadne/contracts';
import type {
  BrowserState,
  BrowserTab,
} from '../browser-tabs/browser-state.ts';

/** An open tab: only what search reads. */
const openTab = (id: string, change: Partial<BrowserTab>) =>
  ({
    id,
    url: '',
    title: '',
    audible: false,
    muted: false,
    ...change,
  }) as BrowserTab;

interface StartState {
  opened: RecentItem[];
  openNow: RecentTarget | undefined;
  assistantOpen: boolean;
}

function setUp(start: Partial<StartState> = {}) {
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
    'calendars.search': [],
    'conversations.search': [],
    'runs.search': [],
    'projectFiles.searchText': { hits: [], truncated: false, folders: [] },
  };
  const call = vi.fn(async (method: string) => answers[method]);
  const commands = createCommandRegistry(() => {});
  const newTask = vi.fn();
  commands.add({ id: 'tasks.new', title: 'New task', run: newTask });
  commands.add({
    id: 'assistant.toggle',
    title: 'Ask the assistant',
    run: () => undefined,
  });
  const browserAction = vi.fn(async () => undefined);
  const browser: { state: BrowserState; push(state: BrowserState): void } = {
    state: { version: 1, tabs: [], activeId: undefined },
    push: () => undefined,
  };
  const openProjectFile = vi.fn(async () => undefined);
  const showView = vi.fn();
  const openEvent = vi.fn();
  const openExternal = vi.fn(async () => undefined);
  let changed: () => void = () => undefined;

  const showTasks = vi.fn();
  const shell = {
    showTasks,
    api: {
      call,
      browserAction,
      openProjectFile,
      openExternal,
      onHostEvent: (listener: (event: { event: string }) => void) => {
        changed = () => listener({ event: 'calendars.changed' });
      },
      onHostState: () => () => undefined,
      getBrowserState: async () => browser.state,
      onBrowserState: (listener: (state: BrowserState) => void) => {
        browser.push = listener;
        return () => undefined;
      },
    },
    projects: [
      { id: 'game', name: 'Ember Run', folders: [{ path: '/work/ember' }] },
      { id: 'empty', name: 'Notes', folders: [] },
    ],
    archivedProjects: [],
    selectedProject: 'game',
    showView,
    commands,
    connected: true,
    pages: [],
    pagesById: new Map(),
    taskList: [],
    // A page is open, so the assistant is offered for it.
    current: { id: 'p-now' },
    pendingRenames: new Map(),
    saveAll: async () => true,
    showError: vi.fn(),
  } as unknown as Shell;
  const button = document.querySelector<HTMLButtonElement>('#search')!;
  const openMail = vi.fn();
  const openConversation = vi.fn();
  const openRun = vi.fn();
  const state: StartState = {
    opened: [],
    openNow: undefined,
    assistantOpen: false,
    ...start,
  };
  const sharedFolders = new Map<string, SharedFolderState>([
    ['empty', { projectId: 'empty', state: 'none' }],
  ]);
  createSearchPalette(shell, [button], {
    openMail,
    openEvent,
    openConversation,
    openRun,
    sharedFolder: (id) => sharedFolders.get(id),
    shortcuts: () => ({
      recent: () => state.opened,
      current: () => state.openNow,
    }),
  });
  document.body.classList.toggle('ai-open', state.assistantOpen);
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
    sharedFolders,
    openExternal,
    changed,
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
    openEvent,
    openConversation,
    openRun,
    openProjectFile,
    shell,
    state,
    browser,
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

  it('finds open tabs by title or address, marked Tab, first among web results, and shows one', async () => {
    const t = setUp();
    t.answers['pages.search'] = [];
    t.answers['browserHistory.suggest'] = [
      { url: 'https://godotengine.org/', title: 'Godot', bookmarked: true },
      { url: 'https://godot.example/docs', title: 'Docs', bookmarked: false },
    ];
    t.browser.push({
      version: 2,
      activeId: 'tab-1',
      tabs: [
        openTab('tab-1', { url: 'https://news.example/', title: 'News' }),
        openTab('tab-2', { url: 'https://godot.example/docs', title: 'Docs' }),
        openTab('tab-3', {
          url: 'https://music.example/',
          title: 'Godot soundtrack',
          audible: true,
        }),
        openTab('tab-4', { url: '' }),
      ],
    });
    await t.type('godot');
    expect(t.rows()).toEqual([
      'Godot soundtrackTabmusic.example · Playing sound',
      'DocsTabgodot.example/docs',
      'GodotBookmarkgodotengine.org',
      // Found by its words, as commands are.
      'Mute tab: Godot soundtrack',
    ]);
    expect(
      [...document.querySelectorAll('.hit-title mark')].map(
        (m) => m.textContent,
      ),
    ).toEqual(['Godot']);
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).toHaveBeenCalledWith({
      type: 'show',
      id: 'tab-2',
    });
    expect(t.showView).toHaveBeenCalledWith('browser');
  });

  it('still lists open tabs when the host can’t search, and says a closed one is gone', async () => {
    const t = setUp();
    t.call.mockImplementation(async () => {
      throw new Error('The host is away.');
    });
    t.browser.push({
      version: 2,
      activeId: 'a',
      tabs: [openTab('a', { url: 'https://radio.example/', title: 'Radio' })],
    });
    await t.type('radio');
    expect(t.rows()).toEqual(['RadioTabradio.example']);
    expect(t.shell.showError).toHaveBeenCalled();
    t.browser.push({ version: 3, activeId: undefined, tabs: [] });
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).not.toHaveBeenCalled();
    expect(t.shell.showError).toHaveBeenLastCalledWith(
      new Error('That tab was closed.'),
    );
  });

  it('lists every open tab for tab:, and says when none is open', async () => {
    const t = setUp();
    await t.type('tab:');
    expect(chips()).toEqual(['Tabs']);
    expect(document.querySelector('.palette-empty')?.textContent).toBe(
      'No tabs are open in the Browser. Open one there with Ctrl+T.',
    );
    t.browser.push({
      version: 2,
      activeId: 'a',
      tabs: [
        openTab('a', { url: 'https://a.example/', title: 'A' }),
        openTab('b', { url: 'https://b.example/', title: 'B', muted: true }),
      ],
    });
    t.call.mockClear();
    await t.type('tab:');
    expect(t.rows()).toEqual(['ATaba.example', 'BTabb.example · Muted']);
    expect(t.call).not.toHaveBeenCalled();
    await t.type('tab: after:yesterday');
    expect(document.querySelector('.palette-empty')?.textContent).toBe(
      'Open tabs have no date. Remove the date filter to find them.',
    );
  });

  it('mutes a tab playing sound, or unmutes a muted one, by its title', async () => {
    const t = setUp();
    t.browser.push({
      version: 2,
      activeId: 'a',
      tabs: [
        openTab('a', {
          url: 'https://a.example/',
          title: 'Radio',
          audible: true,
        }),
        openTab('b', {
          url: 'https://b.example/',
          title: 'Video',
          muted: true,
        }),
      ],
    });
    await t.type('mute');
    expect(t.rows()[0]).toBe('Mute tab: Radio');
    expect(t.rows()).toContain('Unmute tab: Video');
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).toHaveBeenCalledWith({ type: 'mute', id: 'a' });
  });

  it('offers the active site even when silent and marks a site-muted tab in search', async () => {
    const t = setUp();
    t.answers['pages.search'] = [];
    const radio = openTab('b', {
      url: 'https://radio.example:8000/live',
      title: 'Radio',
    });
    const other = openTab('a', { url: 'https://news.example/' });
    t.browser.push({ version: 2, activeId: 'b', tabs: [other, radio] });
    await t.type('mute site');
    expect(t.rows()).toEqual(['Mute this site']);
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).toHaveBeenCalledWith({
      type: 'mute-site',
      id: 'b',
      site: 'radio.example',
    });
    t.browser.push({
      version: 3,
      activeId: 'b',
      tabs: [other, { ...radio, siteMuted: true, muted: true }],
    });
    await t.type('radio');
    expect(t.rows()).toContain('RadioTabradio.example:8000/live · Muted');
    await t.type('mute site');
    expect(t.rows()).toEqual(['Unmute this site']);
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.browserAction).toHaveBeenCalledWith({
      type: 'unmute-site',
      id: 'b',
      site: 'radio.example',
    });
  });

  it('marks the words that matched in titles of pages and tasks', async () => {
    const t = setUp();
    t.answers['pages.search'] = [
      {
        id: 'p1',
        title: 'Planning',
        titleMatch: '\u0002Planning\u0003',
        snippet: '',
      },
    ];
    t.answers['tasks.search'] = [
      {
        id: 't1',
        key: 'T-1',
        title: 'Hang the lantern',
        status: 'todo',
        titleMatch: 'Hang the \u0002lantern\u0003',
      },
    ];
    await t.type('lan');
    expect(t.rows()).toEqual(['T-1Hang the lantern', 'Planning']);
    const marks = [...document.querySelectorAll('.hit-title mark')];
    expect(marks.map((mark) => mark.textContent)).toEqual([
      'lantern',
      'Planning',
    ]);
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

  it('finds agent runs, marked Run, after pages and opens one in Agent runs', async () => {
    const t = setUp();
    const id = '00000000-0000-4000-8000-000000000009';
    t.answers['runs.search'] = [
      {
        id,
        title: 'Fix the jump',
        projectId: 'game',
        connection: 'claude',
        status: 'done',
        review: null,
        createdAt: '2026-12-10T08:00:00.000Z',
        snippet: 'the \u0002gravity\u0003 was off',
      },
    ];
    t.answers['pages.search'] = [];
    await t.type('gravity');
    expect(t.call).toHaveBeenCalledWith('runs.search', {
      query: 'gravity',
      limit: 5,
    });
    expect(t.rows()).toEqual(['Fix the jumpRunthe gravity was off']);
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.openRun).toHaveBeenCalledWith(id);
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

  it('adds lines inside the chosen project’s files after pages, and opens the file', async () => {
    const t = setUp();
    t.answers['pages.search'] = [
      { id: 'p1', title: 'Spawn notes', snippet: '' },
    ];
    t.answers['projectFiles.searchText'] = {
      hits: [
        {
          path: '/work/ember/Scripts/Director.cs',
          folder: '/work/ember',
          within: 'Scripts/Director.cs',
          line: 42,
          text: '    void SpawnWave() {',
          marks: [{ start: 9, end: 14 }],
        },
      ],
      truncated: false,
      folders: [],
    };
    await t.type('spawn');
    expect(t.call).toHaveBeenCalledWith('projectFiles.searchText', {
      projectId: 'game',
      query: 'spawn',
    });
    expect(t.rows()).toEqual([
      'Spawn notes',
      'Director.cs:42In filesvoid SpawnWave() {',
    ]);
    expect(document.querySelector('li[data-kind=file] mark')?.textContent).toBe(
      'Spawn',
    );
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.openProjectFile).toHaveBeenCalledWith({
      path: '/work/ember/Scripts/Director.cs',
      show: false,
    });
  });

  it('does not look inside files for All projects, a project without folders, or a short query', async () => {
    const t = setUp();
    await t.type('sp');
    t.shell.selectedProject = 'empty';
    await t.type('spawn');
    t.shell.selectedProject = undefined;
    await t.type('spawn');
    expect(t.call).not.toHaveBeenCalledWith(
      'projectFiles.searchText',
      expect.anything(),
    );
  });

  it('looks inside the shared files of a project without linked folders', async () => {
    const t = setUp();
    t.sharedFolders.set('empty', {
      projectId: 'empty',
      state: 'ready',
      path: '/docs/Ariadne/Notes',
      files: 2,
      more: false,
      newFiles: 0,
      searchInside: true,
    });
    t.shell.selectedProject = 'empty';
    await t.type('spawn');
    expect(t.call).toHaveBeenCalledWith('projectFiles.searchText', {
      projectId: 'empty',
      query: 'spawn',
    });
  });

  it('shows pages without waiting for files', async () => {
    const t = setUp();
    t.call.mockImplementation(async (method: string) => {
      if (method === 'projectFiles.searchText') return new Promise(() => {});
      return t.answers[method];
    });
    await t.type('new task');
    expect(t.rows()).toEqual(['New task', 'New task ideas']);
  });

  it('still lists pages when file search fails', async () => {
    const t = setUp();
    t.call.mockImplementation(async (method: string) => {
      if (method === 'projectFiles.searchText') throw new Error('gone');
      return t.answers[method];
    });
    await t.type('new task');
    expect(t.rows()).toEqual(['New task', 'New task ideas']);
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

const chips = () =>
  [...document.querySelectorAll('.palette-filters button.filter-chip')].map(
    (chip) => chip.textContent,
  );
const offers = () =>
  [...document.querySelectorAll('.palette-filters .palette-suggestion')].map(
    (offer) => offer.textContent,
  );
const methods = (call: { mock: { calls: unknown[][] } }) =>
  call.mock.calls.map(([method]) => method);

async function press(key: string, init: KeyboardEventInit = {}) {
  input().dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
  );
  await vi.advanceTimersByTimeAsync(100);
}

describe('calendar events in search', () => {
  const review = {
    calendarId: 'work',
    id: 'review/1',
    title: 'Design review',
    start: new Date(2026, 11, 14, 9, 30).toISOString(),
    end: new Date(2026, 11, 14, 10).toISOString(),
    allDay: false,
    location: 'Studio',
    callUrl: 'https://zoom.us/j/123456789',
  };

  it('shows the local day, time and place in mixed results and opens the occurrence', async () => {
    const t = setUp();
    t.answers['calendars.search'] = [review];
    await t.type('design');
    expect(t.call).toHaveBeenCalledWith('calendars.search', {
      query: 'design',
      limit: 5,
    });
    expect(t.rows()[1]).toMatch(/Design reviewEvent.*14.*9:30.*Studio/);
    await press('ArrowDown');
    await press('Enter');
    expect(t.openEvent).toHaveBeenCalledWith(review);
    expect(t.openExternal).not.toHaveBeenCalled();
  });

  it('narrows to events and joins by key or pointer without opening details', async () => {
    const t = setUp();
    t.answers['calendars.search'] = [review];
    await t.type('events: review');
    expect(chips()).toEqual(['Events']);
    expect(methods(t.call)).toEqual(['calendars.search']);
    expect(t.call).toHaveBeenCalledWith('calendars.search', {
      query: 'review',
      limit: 50,
    });
    await press('Enter', { altKey: true });
    expect(t.openExternal).toHaveBeenCalledWith(review.callUrl);
    await t.type('event:');
    document
      .querySelector('.hit-join')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(t.openExternal).toHaveBeenCalledTimes(2);
    expect(t.openEvent).not.toHaveBeenCalled();
  });

  it('drops removed events while open, keeps the selection and ignores older answers', async () => {
    const t = setUp();
    const trip = {
      ...review,
      id: 'trip',
      title: 'Trip',
      allDay: true,
      start: '2026-12-21',
      end: '2026-12-22',
      callUrl: null,
    };
    t.answers['calendars.search'] = [review, trip];
    await t.type('event:');
    expect(t.rows()[1]).toContain('all day');
    await press('ArrowDown');
    const old = Promise.withResolvers<unknown>();
    t.answers['calendars.search'] = old.promise;
    t.changed();
    t.answers['calendars.search'] = [trip];
    t.changed();
    await vi.advanceTimersByTimeAsync(1);
    old.resolve([review, trip]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.rows()).toHaveLength(1);
    expect(document.querySelector('.hit-join')).toBeNull();
    expect(document.activeElement).toBe(input());
    await press('Enter');
    expect(t.openEvent).toHaveBeenCalledWith(trip);
    t.call.mockClear();
    t.changed();
    expect(t.call).not.toHaveBeenCalled();
  });

  it('keeps a related page selected when a calendar refreshes', async () => {
    const t = setUp();
    t.answers['calendars.search'] = [review];
    t.answers['search.meaning'] = {
      state: 'ready',
      hits: [{ kind: 'page', id: 'notes', title: 'Notes', snippet: '' }],
    };
    await t.type('design');
    await press('ArrowUp');
    t.call.mockClear();
    t.answers['calendars.search'] = [];
    t.changed();
    await vi.advanceTimersByTimeAsync(100);
    expect(
      document.querySelector('[aria-selected=true]')?.textContent,
    ).toContain('Notes');
    expect(methods(t.call)).not.toContain('search.meaning');
  });

  it('refreshes only the event rows, and keeps them when that fails', async () => {
    const t = setUp();
    t.answers['calendars.search'] = [review];
    await t.type('review');
    t.call.mockClear();
    t.answers['calendars.search'] = Promise.reject(new Error('host busy'));
    t.changed();
    await vi.advanceTimersByTimeAsync(100);
    expect(methods(t.call)).toEqual(['calendars.search']);
    expect(
      t.rows().filter((row) => row.includes('Design review')),
    ).toHaveLength(1);
    expect(t.shell.showError).not.toHaveBeenCalled();
  });

  it('asks again when a calendar changes before the first answer', async () => {
    const t = setUp();
    const first = Promise.withResolvers<unknown>();
    t.answers['calendars.search'] = first.promise;
    await t.type('event:');
    t.answers['calendars.search'] = [];
    t.changed();
    await vi.advanceTimersByTimeAsync(1);
    first.resolve([review]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.rows()).toHaveLength(0);
  });

  it('says when Alt+Enter finds no call to join', async () => {
    const t = setUp();
    t.answers['calendars.search'] = [{ ...review, callUrl: null }];
    await t.type('event:');
    await press('Enter', { altKey: true });
    expect(t.openExternal).not.toHaveBeenCalled();
    expect(document.querySelector('.palette-note')?.textContent).toContain(
      'no call link',
    );
    expect(t.rows()).toHaveLength(1);
  });

  it('explains why a project excludes calendar events', async () => {
    const t = setUp();
    await t.type('event: #ember run review');
    expect(t.call).not.toHaveBeenCalled();
    expect(document.querySelector('.palette-empty')?.textContent).toContain(
      'Events have no project',
    );
  });
});

describe('search palette filters', () => {
  it('narrows to a kind typed in the box, as a chip, listing up to 50', async () => {
    const t = setUp();
    await t.type('page: new');
    expect(input().value).toBe('new');
    expect(chips()).toEqual(['Pages']);
    expect(t.call).toHaveBeenCalledWith('pages.search', {
      query: 'new',
      limit: 50,
    });
    expect(methods(t.call)).not.toContain('tasks.search');
    expect(methods(t.call)).not.toContain('mail.search');
    // A narrowed search lists no commands.
    expect(t.rows()).toEqual(['New task ideas']);
  });

  it('offers the kinds as chips and narrows to the one picked', async () => {
    const t = setUp();
    await t.type('lunch');
    expect(offers()).toEqual([
      'Pages',
      'Tasks',
      'Mail',
      'Events',
      'Chats',
      'Runs',
      'Files',
      'Tabs',
      'Web',
    ]);
    t.call.mockClear();
    document
      .querySelectorAll<HTMLButtonElement>('.palette-suggestion')[2]!
      .click();
    await vi.advanceTimersByTimeAsync(100);
    expect(chips()).toEqual(['Mail']);
    expect(offers()).toEqual([]);
    expect(methods(t.call)).toEqual(['mail.search']);
    expect(document.activeElement).toBe(input());
  });

  it('keeps to a project typed with #, leaving out mail, chats and sites', async () => {
    const t = setUp();
    await t.type('#ember run plan');
    expect(chips()).toEqual(['#Ember Run']);
    expect(input().value).toBe('plan');
    expect(t.call).toHaveBeenCalledWith('pages.search', {
      query: 'plan',
      limit: 20,
      projectId: 'game',
    });
    // A project narrows: more tasks than the usual five.
    expect(t.call).toHaveBeenCalledWith('tasks.search', {
      query: 'plan',
      limit: 20,
      projectId: 'game',
    });
    expect(methods(t.call)).not.toContain('mail.search');
    expect(methods(t.call)).not.toContain('conversations.search');
  });

  it('offers projects after #, and Tab picks the first', async () => {
    const t = setUp();
    await t.type('plan #emb');
    expect(offers()).toEqual(['#Ember Run']);
    await press('Tab');
    expect(chips()).toEqual(['#Ember Run']);
    expect(input().value).toBe('plan ');
    expect(t.call).toHaveBeenLastCalledWith(
      'search.meaning',
      expect.objectContaining({ projectId: 'game' }),
    );
  });

  it('keeps to days from after: and before:, from local midnight', async () => {
    vi.setSystemTime(new Date(2026, 11, 11, 15, 0));
    const t = setUp();
    await t.type('after:yesterday before:today plan');
    expect(chips()).toEqual(['From yesterday', 'Before today']);
    expect(t.call).toHaveBeenCalledWith('mail.search', {
      query: 'plan',
      limit: 5,
      after: new Date(2026, 11, 10).toISOString(),
      before: new Date(2026, 11, 11).toISOString(),
    });
    // Lines in files have no date.
    expect(methods(t.call)).not.toContain('projectFiles.searchText');
  });

  it('lists the latest in scope when only filters are given', async () => {
    const t = setUp();
    await t.type('task:');
    expect(chips()).toEqual(['Tasks']);
    expect(t.call).toHaveBeenCalledWith('tasks.search', {
      query: '',
      limit: 50,
    });
  });

  it('takes the last chip off with Backspace and puts it back with Ctrl+Z', async () => {
    const t = setUp();
    await t.type('page: #ember run ');
    expect(chips()).toEqual(['Pages', '#Ember Run']);
    input().setSelectionRange(0, 0);
    await press('Backspace');
    expect(chips()).toEqual(['Pages']);
    expect(
      document.querySelector('.palette-filters [role=status]')?.textContent,
    ).toContain('#Ember Run filter removed');
    await press('z', { ctrlKey: true });
    expect(chips()).toEqual(['Pages', '#Ember Run']);
    await press('Backspace');
    await press('Backspace');
    expect(chips()).toEqual([]);
    // Nothing left to search for: the palette offers what it does at first.
    expect(t.rows()).toEqual([
      'Ask the assistant about this page',
      'New task in Ember Run',
    ]);
  });

  it('takes a chip off when its × is pressed, keeping focus in the box', async () => {
    const t = setUp();
    await t.type('web: docs');
    document.querySelector<HTMLButtonElement>('button.filter-chip')!.click();
    await vi.advanceTimersByTimeAsync(100);
    expect(chips()).toEqual([]);
    expect(document.activeElement).toBe(input());
    expect(t.rows()).toEqual(['New task ideas']);
  });

  it('finds chat conversations, marked Chat, and opens one at the message that matched', async () => {
    const t = setUp();
    t.answers['conversations.search'] = [
      {
        id: 'c-1',
        title: 'Cave ideas',
        snippet: 'how deep is the \u0002cave\u0003',
        messageId: 12,
        updatedAt: '2026-12-10T08:00:00.000Z',
      },
    ];
    await t.type('chat: cave');
    expect(t.rows()).toEqual(['Cave ideasChathow deep is the cave']);
    t.enter();
    await vi.runAllTimersAsync();
    expect(t.openConversation).toHaveBeenCalledWith('c-1', 12);
  });

  it('says why a narrowed search can find nothing', async () => {
    const t = setUp();
    t.shell.selectedProject = undefined;
    await t.type('file: spawn');
    expect(document.querySelector('.palette-empty')?.textContent).toBe(
      'Choose a project with linked folders, or add #project, to search its files.',
    );
    await t.type('#ember run mail: ann');
    expect(document.querySelector('.palette-empty')?.textContent).toBe(
      'Mail has no project. Remove the project filter to find them.',
    );
  });

  it('starts with no filters each time it opens, and reads none after >', async () => {
    const t = setUp();
    await t.type('page: plan');
    await press('Escape');
    await t.type('> page: new');
    expect(chips()).toEqual([]);
    expect(t.rows()).toEqual([]);
    await t.type('new');
    expect(chips()).toEqual([]);
  });
});

describe('search palette before anything is typed', () => {
  const opened: RecentItem[] = [
    { kind: 'page', id: 'p-now', title: 'Level ideas' },
    { kind: 'task', id: 't-1', title: 'Fix the jump', key: 'T-4' },
    { kind: 'conversation', id: 'c-1', title: 'Boss fight' },
    { kind: 'page', id: 'p-old', title: 'Old plan' },
  ];
  const sections = () =>
    [...document.querySelectorAll('#palette-results [role=group]')].map(
      (group) => [
        group.querySelector('.palette-heading')?.textContent,
        [...group.querySelectorAll('[role=option]')].length,
      ],
    );

  it('lists what was opened lately, less the page in front, then suggestions', async () => {
    const t = setUp({ opened, openNow: { kind: 'page', id: 'p-now' } });
    await t.type('');
    expect(t.rows()).toEqual([
      'T-4Fix the jump',
      'Boss fightChat',
      'Old plan',
      'Ask the assistant about this page',
      'New task in Ember Run',
    ]);
    expect(sections()).toEqual([
      ['Recent', 3],
      ['Suggested', 2],
    ]);
    // Groups are named for screen readers.
    const group = document.querySelector('#palette-results [role=group]')!;
    expect(
      document.getElementById(group.getAttribute('aria-labelledby')!)
        ?.textContent,
    ).toBe('Recent');
    expect(t.call).not.toHaveBeenCalled();
  });

  it('opens the first recent item with Enter at once, and a suggestion with the arrows', async () => {
    const t = setUp({ opened, openNow: { kind: 'page', id: 'p-now' } });
    await t.type('');
    t.enter();
    expect(t.showTasks).toHaveBeenCalledWith('t-1');
    await t.type('');
    for (let i = 0; i < 4; i++) {
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    }
    t.enter();
    expect(t.newTask).toHaveBeenCalledTimes(1);
  });

  it('opens a recent conversation in the Assistant', async () => {
    const t = setUp({ opened: [opened[2]!] });
    await t.type('');
    t.enter();
    expect(t.openConversation).toHaveBeenCalledWith('c-1', undefined);
  });

  it('opens a recent message in Mail and a recent run in Agent runs, less the one in front', async () => {
    const run = '00000000-0000-4000-8000-000000000009';
    const t = setUp({
      opened: [
        { kind: 'mail', id: '7', title: 'Invoice' },
        { kind: 'run', id: run, title: 'Fix login' },
      ],
    });
    await t.type('');
    expect(t.rows().slice(0, 2)).toEqual(['InvoiceMail', 'Fix loginRun']);
    t.enter();
    expect(t.openMail).toHaveBeenCalledWith(7);

    document.body.insertAdjacentHTML('beforeend', '<main data-view="mail">');
    t.state.openNow = { kind: 'mail', id: '7' };
    await t.type('');
    expect(t.rows()[0]).toBe('Fix loginRun');
    t.enter();
    expect(t.openRun).toHaveBeenCalledWith(run);
  });

  it('leaves out items of archived projects', async () => {
    const t = setUp({ opened });
    Object.assign(t.shell, {
      archivedProjects: [{ id: 'old', name: 'Old' }],
      pagesById: new Map([['p-old', { id: 'p-old', projectId: 'old' }]]),
      taskList: [{ id: 't-1', projectId: 'old' }],
    });
    await t.type('');
    expect(t.rows().slice(0, 2)).toEqual(['Level ideas', 'Boss fightChat']);
  });

  it('keeps the page behind another view, and leaves out the conversation in front', async () => {
    const t = setUp({ opened, openNow: { kind: 'page', id: 'p-now' } });
    document.body.insertAdjacentHTML('beforeend', '<main data-view="mail">');
    await t.type('');
    expect(t.rows()[0]).toBe('Level ideas');
    document.querySelector('main')!.dataset.view = 'chat';
    t.state.openNow = { kind: 'conversation', id: 'c-1' };
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await t.type('');
    expect(t.rows()).not.toContain('Boss fightChat');
  });

  it('points the box at a row in the second group', async () => {
    const t = setUp({ opened: [opened[3]!] });
    await t.type('');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    const id = input().getAttribute('aria-activedescendant')!;
    const row = document.getElementById(id)!;
    expect(row.closest('[role=group]')?.textContent).toContain('Suggested');
    expect(row.getAttribute('aria-selected')).toBe('true');
  });

  it('does not offer the assistant while its panel shows', async () => {
    const t = setUp({ assistantOpen: true });
    await t.type('');
    expect(t.rows()).toEqual(['New task in Ember Run']);
  });
});
