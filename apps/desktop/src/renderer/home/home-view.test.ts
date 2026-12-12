// @vitest-environment happy-dom
import {
  attentionRuns,
  type AgentRun,
  type HostEvent,
  type RecentItem,
  type Task,
} from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createHomeView, HOME_LEFT_KEY, opensHome } from './home-view.ts';
import { SETUP_HIDDEN_KEY } from './setup-guide.ts';

// 10 December 2026, 09:00 local time.
const NOW = new Date(2026, 11, 10, 9, 0);
const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let n = 0;
function task(title: string, fields: Partial<Task> = {}): Task {
  n += 1;
  return {
    id: ID(n),
    key: `T-${n}`,
    title,
    status: 'todo',
    position: n,
    priority: 'none',
    dueDate: null,
    labels: [],
    kind: 'task',
    parentId: null,
    doneAt: null,
    projectId: null,
    sprintId: null,
    fieldValues: {},
    blockedBy: [],
    repeat: null,
    remindAt: null,
    fromRun: null,
    today: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...fields,
  };
}

function run(title: string, fields: Partial<AgentRun>): AgentRun {
  n += 1;
  return {
    id: ID(n),
    projectId: null,
    taskId: null,
    folder: '/work/game',
    title,
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'done',
    sessionId: null,
    error: null,
    costUsd: null,
    // Read only while it waits, as a waiting run always asks something.
    pending: [
      {
        requestId: '00000000-0000-4000-8000-0000000000f1',
        tool: 'Bash',
        input: '{}',
        at: '2026-12-09T10:00:00.000Z',
      },
    ],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:00:00.000Z',
    endedAt: null,
    ...fields,
  };
}

function setup({
  tasks = [] as Task[],
  runs = [] as AgentRun[],
  left = undefined as string | undefined,
  setupHidden = true,
  answers: extra = {},
} = {}) {
  /** What the host answers, by method, besides the runs and tasks below. */
  const answers: Record<string, unknown> = {
    'calendars.list': [],
    'mail.status': { account: null, state: 'none', syncedAt: null },
    ...extra,
  };
  document.body.innerHTML = '<section id="home" hidden></section>';
  const root = document.querySelector<HTMLElement>('#home')!;
  const listeners = new Set<(event: HostEvent) => void>();
  const api = {
    call: vi.fn((method: string, params?: unknown) => {
      // The host's own pick, as `runs.attention` makes it.
      if (method === 'runs.attention')
        return Promise.resolve(
          attentionRuns(runs, (params as { since: string }).since),
        );
      if (method === 'tasks.create') {
        const { title, ...fields } = params as Pick<Task, 'title' | 'dueDate'>;
        return Promise.resolve(
          task(title, { ...fields, key: 'T-42', id: ID(42) }),
        );
      }
      if (method === 'capture.note')
        return Promise.resolve({ pageId: 'inbox', title: 'Inbox' });
      if (method in answers) return Promise.resolve(answers[method]);
      if (method === 'projects.list' || method === 'pages.list')
        return Promise.resolve([]);
      if (method === 'ai.localServer') return Promise.resolve({ models: [] });
      if (method in answers) return Promise.resolve(answers[method]);
      if (method === 'connections.status') return Promise.resolve([]);
      return Promise.resolve({});
    }),
    getCaptureShortcut: () =>
      Promise.resolve({ accelerator: null, label: '', status: 'off' }),
    onCaptureShortcut: () => () => undefined,
    openCapture: vi.fn(),
    openExternal: vi.fn(() => Promise.resolve()),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const stored = new Map<string, string>();
  if (left) stored.set(HOME_LEFT_KEY, left);
  if (setupHidden) stored.set(SETUP_HIDDEN_KEY, '2026-12-01T00:00:00.000Z');
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  const state = { tasks, ready: true };
  const options = {
    open: vi.fn(),
    openTasks: vi.fn(),
    openUpcoming: vi.fn(),
    refreshTrash: vi.fn(),
    openRun: vi.fn(),
    showRuns: vi.fn(),
    openToday: vi.fn(),
    loadTasks: vi.fn(() => Promise.resolve()),
    takeTasks: vi.fn(),
    editProjects: vi.fn(),
    openMail: vi.fn(),
    addCalendar: vi.fn(),
  };
  let clock = NOW;
  const home = createHomeView({
    root,
    api: api as never,
    tasks: () => state.tasks,
    projects: () => [],
    tasksReady: () => state.ready,
    storage,
    now: () => clock,
    onError: (error) => {
      throw error;
    },
    ...options,
  });
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((e) => e.textContent?.trim());
  const section = (title: string) =>
    [...root.querySelectorAll('.home-section')].find(
      (s) => s.querySelector('h2')?.textContent === title,
    ) as HTMLElement | undefined;
  return {
    root,
    home,
    api,
    state,
    stored,
    texts,
    section,
    ...options,
    setClock: (date: Date) => (clock = date),
    changed: (changed: AgentRun) => {
      for (const listener of listeners)
        listener({
          type: 'event',
          event: 'runs.changed',
          data: { run: changed },
        });
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('opensHome', () => {
  it('opens Home on the first connection only, and never over a chosen view', () => {
    expect(opensHome(true, undefined)).toBe(true);
    expect(opensHome(false, undefined)).toBe(false);
    expect(opensHome(true, 'tasks')).toBe(false);
  });
});

describe('Home', () => {
  it('keeps the last visit when left before the runs arrived', async () => {
    const left = '2026-12-09T20:00:00.000Z';
    const t = setup({ left });
    let answer: (runs: AgentRun[]) => void = () => undefined;
    t.api.call.mockImplementationOnce(
      () => new Promise<AgentRun[]>((resolve) => (answer = resolve)),
    );
    void t.home.show();
    t.home.hide();
    answer([]);
    await flush();
    expect(t.stored.get(HOME_LEFT_KEY)).toBe(left);
  });

  it('follows no runs while hidden, and lists them again on the next visit', async () => {
    const t = setup({ runs: [run('Asks', { status: 'waiting' })] });
    void t.home.show();
    await flush();
    t.home.hide();
    t.changed(run('Ended while away', { status: 'running' }));
    expect(t.texts('.run-link-title')).toEqual([]);
    void t.home.show();
    await flush();
    expect(
      t.api.call.mock.calls.filter(([m]) => m === 'runs.attention'),
    ).toHaveLength(2);
    expect(t.texts('.run-link-title')).toEqual(['Asks']);
  });

  it('puts the agenda first, then Today, and unread mail after the tasks', async () => {
    const t = setup({
      answers: {
        'calendars.list': [
          {
            id: ID(900),
            name: 'Work',
            site: 'example.com',
            hasLink: true,
            color: 'blue',
            shown: true,
            syncedAt: null,
            problem: null,
          },
        ],
        'calendars.events': [],
        'mail.status': {
          account: {
            host: 'imap.example.com',
            port: 993,
            user: 'me@example.com',
            smtp: null,
            signIn: 'password',
          },
          state: 'ready',
          syncedAt: null,
        },
        'mail.list': [],
      },
    });
    void t.home.show();
    await flush();
    await flush();
    expect(
      [...t.root.querySelectorAll<HTMLElement>('.home-body section')]
        .filter((s) => !s.hidden)
        .map((s) => s.querySelector('h2')?.textContent),
    ).toEqual(['Agenda', 'Today', 'Due today', 'Mail', 'Agent runs', 'Recent']);
    t.home.hide();
  });

  it('offers to add a calendar, and opens Mail from its section', async () => {
    const t = setup({
      answers: {
        'mail.status': {
          account: {
            host: 'imap.example.com',
            port: 993,
            user: 'me@example.com',
            smtp: null,
            signIn: 'password',
          },
          state: 'ready',
          syncedAt: null,
        },
        'mail.list': [],
      },
    });
    void t.home.show();
    await flush();
    t.section('Agenda')!
      .querySelector<HTMLButtonElement>('.empty-state button')!
      .click();
    expect(t.addCalendar).toHaveBeenCalled();
    t.section('Mail')!.querySelector<HTMLButtonElement>('.home-more')!.click();
    expect(t.openMail).toHaveBeenCalled();
    t.home.hide();
  });

  it("lists today's due and overdue tasks and opens one", () => {
    const t = setup({
      tasks: [
        task('Ship the demo', { dueDate: '2026-12-10' }),
        task('Late review', { dueDate: '2026-12-08' }),
        task('Tomorrow', { dueDate: '2026-12-11' }),
        task('Done today', { dueDate: '2026-12-10', status: 'done' }),
        task('No date'),
      ],
    });
    void t.home.show();
    expect(t.root.hidden).toBe(false);
    expect(
      [...t.section('Due today')!.querySelectorAll('.home-task-title')].map(
        (e) => e.textContent,
      ),
    ).toEqual(['Ship the demo']);
    expect(t.section('Overdue')!.textContent).toContain('Late review');
    expect(t.section('Overdue')!.textContent).toMatch(/Due (8 Dec|Dec 8)/);
    expect(
      t.section('Overdue')!.querySelector('[data-icon="statusTodo"]'),
    ).not.toBeNull();
    t.section('Due today')!.querySelector<HTMLElement>('.home-item')!.click();
    expect(t.open).toHaveBeenCalledWith({
      kind: 'task',
      id: t.state.tasks[0]!.id,
    });
  });

  it('says when nothing is due, and waits for tasks before saying so', () => {
    const t = setup();
    t.state.ready = false;
    void t.home.show();
    expect(t.section('Due today')!.textContent).toContain('Loading…');
    t.state.ready = true;
    t.home.render();
    expect(t.section('Due today')!.textContent).toContain('Nothing due today.');
    t.section('Due today')!.querySelector('button')!.click();
    expect(t.openTasks).toHaveBeenCalled();
  });

  it('lists runs that wait on the user and runs that ended since the last visit', async () => {
    const t = setup({
      left: '2026-12-09T20:00:00.000Z',
      runs: [
        run('Asks to run tests', { status: 'waiting' }),
        run('Finished overnight', {
          status: 'done',
          endedAt: '2026-12-10T03:00:00.000Z',
        }),
        run('Finished yesterday', {
          status: 'done',
          endedAt: '2026-12-09T12:00:00.000Z',
        }),
        run('Still working', { status: 'running' }),
      ],
    });
    void t.home.show();
    await flush();
    expect(t.api.call).toHaveBeenCalledWith('runs.attention', {
      since: '2026-12-09T20:00:00.000Z',
    });
    expect(t.texts('.run-link-title')).toEqual([
      'Asks to run tests',
      'Finished overnight',
    ]);
    t.root.querySelector<HTMLElement>('.run-link')!.click();
    expect(t.openRun).toHaveBeenCalled();
    t.root.querySelector<HTMLElement>('.home-runs-all')!.click();
    expect(t.showRuns).toHaveBeenCalled();
  });

  it('asks for the runs of the last day on a first visit or an unreadable last visit', async () => {
    const dayBefore = new Date(2026, 11, 9, 9, 0).toISOString();
    for (const left of [undefined, 'yesterday']) {
      const t = setup({ left });
      void t.home.show();
      await flush();
      expect(t.api.call).toHaveBeenCalledWith('runs.attention', {
        since: dayBefore,
      });
    }
  });

  it('drops ended runs once Home was left, and keeps the ones that wait', async () => {
    const t = setup({
      left: '2026-12-09T20:00:00.000Z',
      runs: [
        run('Asks', { status: 'waiting' }),
        run('Overnight', {
          status: 'done',
          endedAt: '2026-12-10T03:00:00.000Z',
        }),
      ],
    });
    void t.home.show();
    await flush();
    t.setClock(new Date(2026, 11, 10, 10, 0));
    t.home.hide();
    expect(t.stored.get(HOME_LEFT_KEY)).toBe(
      new Date(2026, 11, 10, 10, 0).toISOString(),
    );
    void t.home.show();
    await flush();
    expect(t.texts('.run-link-title')).toEqual(['Asks']);
    // A run that ends while Home shows joins the list.
    t.changed(
      run('Just now', {
        status: 'failed',
        endedAt: new Date(2026, 11, 10, 10, 5).toISOString(),
        updatedAt: new Date(2026, 11, 10, 10, 5).toISOString(),
      }),
    );
    expect(t.texts('.run-link-title')).toEqual(['Asks', 'Just now']);
  });

  it('lists recent pages and conversations, not tasks, mail or runs', () => {
    const t = setup();
    void t.home.show();
    // Not "nothing here" before Recent has arrived.
    expect(t.section('Recent')!.textContent).toContain('Loading…');
    t.home.setRecent([]);
    expect(t.section('Recent')!.textContent).toContain(
      'Pages and conversations you open show up here.',
    );
    const recent: RecentItem[] = [
      { kind: 'mail', id: '12', title: 'Invoice' },
      { kind: 'page', id: ID(901), title: 'Plan' },
      { kind: 'task', id: ID(902), title: 'Fix', key: 'T-9' },
      { kind: 'run', id: ID(904), title: 'Fix login' },
      { kind: 'conversation', id: ID(903), title: 'Ideas' },
    ];
    t.home.setRecent(recent);
    expect(t.texts('.home-recent .home-item')).toEqual([
      'Plan',
      'IdeasConversation',
    ]);
    t.root.querySelectorAll<HTMLElement>('.home-recent .home-item')[1]!.click();
    expect(t.open).toHaveBeenCalledWith({ kind: 'conversation', id: ID(903) });
  });

  it('keeps focus on the row it was on when the lists redraw', () => {
    const t = setup({ tasks: [task('Ship', { dueDate: '2026-12-10' })] });
    void t.home.show();
    const row = t
      .section('Due today')!
      .querySelector<HTMLElement>('.home-item')!;
    row.focus();
    t.state.tasks = [
      ...t.state.tasks,
      task('Another', { dueDate: '2026-12-10' }),
    ];
    t.home.render();
    expect((document.activeElement as HTMLElement).dataset.focusKey).toBe(
      row.dataset.focusKey,
    );
    expect(document.activeElement).not.toBe(row);
  });

  it('makes the capture box a combobox for its page list', () => {
    const t = setup();
    void t.home.show();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-label')).toBe('Capture');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    const list = document.getElementById(input.getAttribute('aria-controls')!);
    expect(list?.getAttribute('role')).toBe('listbox');
  });

  it('links the newly captured task and can undo the addition from Home', async () => {
    const t = setup();
    void t.home.show();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    input.value = 'Call the printer';
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(t.loadTasks).toHaveBeenCalled());
    expect(t.api.call).toHaveBeenCalledWith('tasks.create', {
      title: 'Call the printer',
    });
    expect(input.value).toBe('');
    const notice = t.root.querySelector('.home-capture-said')!;
    expect(notice.querySelector('[role="status"]')!.textContent).toBe(
      'Added T-42',
    );
    const key = notice.querySelector<HTMLElement>('[role="link"]')!;
    expect(key.tabIndex).toBe(0);
    key.click();
    expect(t.open).toHaveBeenCalledWith({ kind: 'task', id: ID(42) });
    const undo = notice.querySelector<HTMLButtonElement>('button:not([role])')!;
    expect(undo.textContent).toBe('Undo');
    undo.focus();
    undo.click();
    await vi.waitFor(() => expect(t.loadTasks).toHaveBeenCalledTimes(2));
    expect(t.api.call).toHaveBeenCalledWith('tasks.delete', { id: ID(42) });
    expect(t.refreshTrash).toHaveBeenCalledOnce();
    expect(notice.textContent).toContain('Moved T-42 to the trash.');
    expect(notice.querySelector('button')).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('reads a task’s date and priority from its words, but not a note’s', async () => {
    const t = setup();
    void t.home.show();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    input.value = 'Call the printer fri !urgent';
    input.dispatchEvent(new Event('input'));
    const chips = () =>
      [...t.root.querySelectorAll('.task-word-chip')].map((c) => c.textContent);
    expect(chips()).toEqual(['Due tomorrow', 'Urgent priority']);
    t.root.querySelector<HTMLElement>('[data-kind="note"]')!.click();
    expect(chips()).toEqual([]);
    t.root.querySelector<HTMLElement>('[data-kind="task"]')!.click();
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(t.loadTasks).toHaveBeenCalled());
    expect(t.api.call).toHaveBeenCalledWith('tasks.create', {
      title: 'Call the printer',
      dueDate: '2026-12-11',
      priority: 'urgent',
    });
    expect(chips()).toEqual([]);
    const notice = t.root.querySelector('.home-capture-said')!;
    expect(notice.textContent).toContain('Added T-42, due tomorrow');
    const links = [...notice.querySelectorAll<HTMLElement>('[role="link"]')];
    expect(links.map((link) => link.textContent)).toEqual(['T-42', 'Upcoming']);
    expect(links[1]!.tabIndex).toBe(0);
    links[1]!.click();
    expect(t.openUpcoming).toHaveBeenCalledWith(null);
    expect(notice.textContent).toContain('Undo');
    input.value = 'Next task';
    input.dispatchEvent(new Event('input'));
    expect(notice.textContent).toBe('');
  });

  it('keeps Undo available after a failure and skips Upcoming for today', async () => {
    const t = setup();
    await t.home.show();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    input.value = 'Call the printer today';
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(t.loadTasks).toHaveBeenCalledOnce());
    const notice = t.root.querySelector('.home-capture-said')!;
    expect(notice.textContent).not.toContain('Upcoming');
    const undo = notice.querySelector<HTMLButtonElement>('button:not([role])')!;
    t.api.call.mockRejectedValueOnce(new Error('Offline'));
    undo.click();
    await vi.waitFor(() => expect(notice.textContent).toContain('Offline'));
    expect(undo.textContent).toBe('Undo');
    undo.click();
    await vi.waitFor(() => expect(t.refreshTrash).toHaveBeenCalledOnce());
  });

  it('undoes only once and keeps a newer capture when Undo finishes late', async () => {
    const t = setup();
    await t.home.show();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    const submit = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.form!.dispatchEvent(new Event('submit', { cancelable: true }));
    };
    submit('Call the printer');
    await vi.waitFor(() => expect(t.loadTasks).toHaveBeenCalledOnce());
    const notice = t.root.querySelector('.home-capture-said')!;
    const undo = notice.querySelector<HTMLButtonElement>('button:not([role])')!;
    const pending = Promise.withResolvers<{ deleted: string[] }>();
    t.api.call.mockReturnValueOnce(pending.promise);
    undo.click();
    undo.click();
    expect(
      t.api.call.mock.calls.filter(([method]) => method === 'tasks.delete'),
    ).toHaveLength(1);
    expect(undo.textContent).toBe('Undoing…');
    t.api.call.mockResolvedValueOnce(task('Send the plan', { key: 'T-43' }));
    submit('Send the plan');
    await vi.waitFor(() => expect(notice.textContent).toContain('Added T-43'));
    pending.resolve({ deleted: [ID(42)] });
    await vi.waitFor(() => expect(t.refreshTrash).toHaveBeenCalledOnce());
    expect(notice.textContent).toContain('Added T-43');
    t.home.hide();
    expect(notice.textContent).toBe('');
  });

  it('adds a note to Inbox when Note is chosen, and keeps the text when saving fails', async () => {
    const t = setup();
    void t.home.show();
    t.root.querySelector<HTMLElement>('[data-kind="note"]')!.click();
    expect(
      t.root.querySelector('[data-kind="note"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    input.value = 'Idea for the intro';
    t.api.call.mockImplementationOnce(() =>
      Promise.reject(new Error('Not connected to the host')),
    );
    const submit = () =>
      t.root
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
    submit();
    const status = t.root.querySelector('.home-capture-status')!;
    await vi.waitFor(() =>
      expect(status.textContent).toBe('Not saved: Not connected to the host'),
    );
    expect(input.value).toBe('Idea for the intro');
    submit();
    await vi.waitFor(() =>
      expect(status.textContent).toBe('Note added to “Inbox”.'),
    );
    expect(t.api.call).toHaveBeenLastCalledWith('capture.note', {
      text: 'Idea for the intro',
      target: { kind: 'inbox' },
      pictures: [],
    });
    expect(t.loadTasks).not.toHaveBeenCalled();
    [...t.root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Open')!
      .click();
    expect(t.open).toHaveBeenCalledWith({ kind: 'page', id: 'inbox' });
  });

  it('sends a note to a page picked with >, and keeps it for the next one', async () => {
    const plan = {
      id: 'p-plan',
      title: 'Launch plan',
      isTemplate: false,
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const t = setup({ answers: { 'pages.list': [plan] } });
    void t.home.show();
    t.root.querySelector<HTMLElement>('[data-kind="note"]')!.click();
    const input = t.root.querySelector<HTMLInputElement>('.home-capture-text')!;
    input.value = 'Ship Friday >lau';
    input.setSelectionRange(16, 16);
    input.dispatchEvent(new Event('input'));
    const list = t.root.querySelector<HTMLElement>('.capture-picker')!;
    await vi.waitFor(() => expect(list.textContent).toBe('Launch plan'));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    expect(input.value).toBe('Ship Friday');
    expect(input.placeholder).toBe('Add a note to “Launch plan”');
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() =>
      expect(t.api.call).toHaveBeenCalledWith('capture.note', {
        text: 'Ship Friday',
        target: { kind: 'page', pageId: 'p-plan' },
        pictures: [],
      }),
    );
    expect(input.placeholder).toBe('Add a note to “Launch plan”');
  });

  it("opens today's note", () => {
    const t = setup();
    void t.home.show();
    [...t.root.querySelectorAll('button')]
      .find((b) => b.textContent === "Today's note")!
      .click();
    expect(t.openToday).toHaveBeenCalled();
  });

  it('guides a fresh workspace, and ticks capture off from the box', async () => {
    const t = setup({ setupHidden: false });
    void t.home.show();
    const guide = t.root.querySelector<HTMLElement>('.setup-guide')!;
    await vi.waitFor(() => expect(guide.hidden).toBe(false));
    // Above the capture box, under the date.
    expect(guide.previousElementSibling?.className).toBe('home-date');
    const captureRow = () =>
      [...guide.querySelectorAll<HTMLElement>('.setup-step')].at(-1)!;
    expect(captureRow().dataset.done).toBe('false');

    t.root.querySelector<HTMLInputElement>('.home-capture-text')!.value =
      'Sketch the boss fight';
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(captureRow().dataset.done).toBe('true'));

    [...guide.querySelectorAll('button')]
      .find((b) => b.textContent === 'Hide guide')!
      .click();
    expect(guide.hidden).toBe(true);
    expect(document.activeElement).toBe(t.root.querySelector('.view-title'));
  });
});
