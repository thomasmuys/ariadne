// @vitest-environment happy-dom
import type {
  ConnectionId,
  ConnectionStatus,
  HostEvent,
  Project,
  SampleContent,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import { CAPTURED_KEY } from '../capture/save-capture.ts';
import {
  checkConnections,
  resetConnectionChecks,
} from '../connection-checks.ts';
import { createSetupGuide, SETUP_HIDDEN_KEY } from './setup-guide.ts';
import { setupSteps } from './setup-steps.ts';

const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function project(n: number, folders: string[] = []): Project {
  return {
    id: ID(n),
    name: `Project ${n}`,
    icon: '',
    color: null,
    pinned: false,
    position: n,
    folders: folders.map((path) => ({ path, missing: false })),
    ai: null,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const ON: CaptureShortcutState = {
  accelerator: 'Alt+Shift+Space',
  label: 'Alt+Shift+Space',
  status: 'on',
};

/** How a stand-in AI tool is set up. */
type Tool = 'ready' | 'signedOut' | 'missing';

/** A connection's status as the host words it (see connection-status.ts). */
function status(id: ConnectionId, tool: Tool): ConnectionStatus {
  const name = id === 'local' ? 'Local model server' : id;
  const base = {
    id,
    found: tool === 'missing' && id !== 'local' ? null : `/bin/${id}`,
    version: '1.0',
    signedIn: tool === 'ready',
    account: null,
    problem: null,
    fixes: [],
  };
  if (tool === 'ready') return base;
  if (tool === 'signedOut')
    return {
      ...base,
      problem: `${name} is not signed in.`,
      fixes: [{ kind: 'command', command: `${id} login`, label: 'Sign in' }],
    };
  return {
    ...base,
    problem: `${name} is not installed on this computer.`,
    fixes: [{ kind: 'install', url: `https://example.com/${id}` }],
  };
}

const ALL: ConnectionId[] = [
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'local',
];

/** Every connection: the ones named as given, the rest not installed. */
function statuses(tools: Partial<Record<ConnectionId, Tool>>) {
  return ALL.map((id) => status(id, tools[id] ?? 'missing'));
}

/** What the stand-in host knows; tests change it between looks. */
interface World {
  projects: Project[];
  tools: Partial<Record<ConnectionId, Tool>>;
  /** Top-level page titles. */
  pages: string[];
  sample: SampleContent | null;
}

function setup(world: Partial<World> = {}, stored = new Map<string, string>()) {
  document.body.innerHTML = '<div id="root"></div>';
  const state: World = {
    projects: [],
    tools: { claude: 'signedOut' },
    pages: [],
    sample: null,
    ...world,
  };
  const listeners = new Set<(event: HostEvent) => void>();
  const api = {
    call: vi.fn((method: string) => {
      switch (method) {
        case 'pages.list':
          return Promise.resolve(
            state.pages.map((title) => ({ title, parentId: null })),
          );
        case 'projects.list':
          return Promise.resolve(state.projects);
        case 'connections.status':
          return Promise.resolve(statuses(state.tools));
        case 'sample.get':
          return Promise.resolve(state.sample);
        case 'sample.add':
          state.sample = { projectId: ID(90), startPageId: ID(91) };
          state.projects = [...state.projects, project(90)];
          return Promise.resolve(state.sample);
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getCaptureShortcut: () => Promise.resolve(ON),
    onCaptureShortcut: () => () => undefined,
    openCapture: vi.fn(),
    openExternal: vi.fn(() => Promise.resolve()),
  };
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  };
  const options = {
    editProjects: vi.fn(),
    openPage: vi.fn(),
    afterHide: vi.fn(),
  };
  const guide = createSetupGuide({
    api: api as never,
    storage,
    onError: (error) => {
      throw error;
    },
    ...options,
  });
  document.getElementById('root')!.append(guide.element);
  guides.push(guide);
  const rows = () =>
    [...guide.element.querySelectorAll<HTMLElement>('.setup-step')].map(
      (row) => ({
        title: row.querySelector('.setup-title')!.textContent,
        done: row.dataset.done,
        action: row.querySelector('button')?.textContent,
      }),
    );
  const press = (label: string) =>
    [...guide.element.querySelectorAll('button')]
      .find((b) => b.textContent === label)!
      .click();
  return {
    guide,
    api,
    state,
    stored,
    rows,
    press,
    ...options,
    emit: (event: HostEvent) => {
      for (const listener of listeners) listener(event);
    },
  };
}

/** Lets every pending answer land. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

/**
 * Every guide made so far. Each keeps listening to the window, so a test's
 * focus would reach earlier tests' guides and their stand-in hosts.
 */
const guides: { hide(): void }[] = [];

afterEach(() => {
  for (const guide of guides.splice(0)) guide.hide();
  vi.useRealTimers();
  resetConnectionChecks();
});

describe('setupSteps', () => {
  it('is done when any connection the assistant uses is ready', () => {
    const facts = {
      projects: [],
      captured: false,
      shortcut: undefined,
    };
    const ai = (connections: ConnectionStatus[] | 'failed' | undefined) =>
      setupSteps({ ...facts, connections }, null).find((s) => s.id === 'ai')!;
    expect(ai(undefined)).toMatchObject({
      done: undefined,
      detail: 'Checking…',
    });
    const codex = ai(statuses({ claude: 'signedOut', codex: 'ready' }));
    expect(codex).toMatchObject({ done: true });
    expect(codex.detail).toContain('Codex');
    expect(codex.action).toBeUndefined();
    // Antigravity CLI is not one the assistant offers.
    expect(ai(statuses({ antigravity: 'ready' })).done).toBe(false);
    expect(ai('failed')).toMatchObject({
      done: false,
      action: { label: 'Check again' },
    });
  });

  it('names the problem and fix of the connection it suggests', () => {
    const facts = { projects: [], captured: false, shortcut: undefined };
    const ai = (connections: ConnectionStatus[]) =>
      setupSteps({ ...facts, connections }, null).find((s) => s.id === 'ai')!;
    // Nothing installed: Claude Code, with its install page.
    expect(ai(statuses({}))).toMatchObject({
      detail:
        'claude is not installed on this computer. Install it, or set up another AI tool in Settings.',
      action: {
        label: 'How to install',
        does: 'install',
        url: 'https://example.com/claude',
      },
    });
    // An installed tool that needs attention comes before a missing one.
    expect(ai(statuses({ gemini: 'signedOut' }))).toMatchObject({
      detail:
        'gemini is not signed in. Run `gemini login` in a terminal, then check again.',
      action: { label: 'Check again', does: 'checkAi' },
    });
    // A tool Ariadne signs in itself points to Settings, not a terminal.
    const codex = statuses({ codex: 'signedOut' }).map((row) =>
      row.id === 'codex'
        ? {
            ...row,
            fixes: [{ kind: 'signIn' as const, command: 'codex login' }],
          }
        : row,
    );
    expect(ai(codex).detail).toBe(
      'codex is not signed in. Sign in to it in Settings, then check again.',
    );
  });

  it('names the capture shortcut, and asks for no API key', () => {
    const steps = setupSteps(
      {
        projects: undefined,
        connections: undefined,
        captured: false,
        shortcut: ON,
      },
      null,
    );
    expect(JSON.stringify(steps)).not.toMatch(/API key/);
    expect(steps.find((s) => s.id === 'capture')!.detail).toBe(
      'Press Alt+Shift+Space anywhere to jot down a note or a task.',
    );
  });
});

describe('the first-start guide', () => {
  it('lists every step for a fresh workspace, none done', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    expect(t.guide.element.hidden).toBe(false);
    expect(t.rows()).toEqual([
      { title: 'Create a project', done: 'false', action: 'Open Projects' },
      { title: 'Link a folder', done: 'false', action: 'Open Projects' },
      {
        title: 'Connect an AI tool',
        done: 'false',
        action: 'Check again',
      },
      {
        title: 'Try quick capture',
        done: 'false',
        action: 'Open quick capture',
      },
    ]);
    expect(t.guide.element.querySelector('.setup-count')!.textContent).toBe(
      '0 of 4 done',
    );
    // Screen readers hear each step's state as words.
    expect(
      t.guide.element.querySelector('.setup-step .visually-hidden')!
        .textContent,
    ).toBe(', to do');
  });

  it('opens the place each step is done in', async () => {
    const t = setup({ tools: {} });
    t.guide.show();
    await settle();
    t.press('Open Projects');
    expect(t.editProjects).toHaveBeenCalled();
    t.press('Open quick capture');
    expect(t.api.openCapture).toHaveBeenCalled();
    t.press('How to install');
    expect(t.api.openExternal).toHaveBeenCalledWith(
      'https://example.com/claude',
    );
  });

  it('ticks off projects and folders as they change', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    t.state.projects = [project(1)];
    t.emit({ type: 'event', event: 'projects.changed', data: {} } as never);
    await vi.waitFor(() =>
      expect(
        t
          .rows()
          .slice(0, 2)
          .map((r) => r.done),
      ).toEqual(['true', 'false']),
    );
    t.state.projects = [project(1, ['/work/game'])];
    t.emit({ type: 'event', event: 'projects.changed', data: {} } as never);
    await vi.waitFor(() => expect(t.rows()[1]!.done).toBe('true'));
    expect(t.rows()[1]!.action).toBeUndefined();
  });

  it('checks the AI tools again on request, keeping focus on the button', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    const check = () =>
      [...t.guide.element.querySelectorAll('button')].find(
        (b) => b.dataset.focusKey === 'setup:ai',
      )!;
    check().focus();
    t.state.tools = { claude: 'ready' };
    check().click();
    expect(check().textContent).toBe('Checking…');
    expect(check().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(check());
    await vi.waitFor(() => expect(t.rows()[2]!.done).toBe('true'));
    expect(
      t.api.call.mock.calls.filter(([m]) => m === 'connections.status'),
    ).toHaveLength(2);
    // Its button went with it: focus moves on to the next step's.
    expect(document.activeElement?.textContent).toBe('Open quick capture');
  });

  it('looks again when the window gets focus back, as after a terminal', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    t.state.tools = { claude: 'ready' };
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(t.rows()[2]!.done).toBe('true'));
  });

  it('ticks off the AI step when Settings checks and finds one ready', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    expect(t.rows()[2]!.done).toBe('false');
    t.state.tools = { gemini: 'ready' };
    // Settings' Check again, in the same window.
    await checkConnections(t.api as never);
    expect(t.rows()[2]!.done).toBe('true');
  });

  it('says so when the host could not check', async () => {
    const t = setup();
    const host = t.api.call.getMockImplementation()!;
    t.api.call.mockImplementation(((method: string) =>
      method === 'connections.status'
        ? Promise.reject(new Error('Not connected'))
        : host(method)) as typeof host);
    t.guide.show();
    await settle();
    expect(t.rows()[2]).toMatchObject({ done: 'false', action: 'Check again' });
  });

  it('ticks quick capture once something was captured', async () => {
    const stored = new Map<string, string>();
    const t = setup({}, stored);
    t.guide.show();
    await settle();
    stored.set(CAPTURED_KEY, '2026-12-10T09:00:00.000Z');
    // The quick capture window writes the shared storage.
    window.dispatchEvent(new StorageEvent('storage', { key: CAPTURED_KEY }));
    expect(t.rows()[3]!.done).toBe('true');
  });

  it('can be hidden, and stays hidden', async () => {
    const stored = new Map<string, string>();
    const t = setup({}, stored);
    t.guide.show();
    await settle();
    t.press('Hide guide');
    expect(t.guide.element.hidden).toBe(true);
    expect(t.afterHide).toHaveBeenCalled();
    expect(stored.has(SETUP_HIDDEN_KEY)).toBe(true);

    const again = setup({}, stored);
    again.guide.show();
    await settle();
    expect(again.guide.element.hidden).toBe(true);
    expect(again.api.call).not.toHaveBeenCalled();
  });

  it('never shows in a workspace already set up', async () => {
    const stored = new Map([[CAPTURED_KEY, '2026-12-01T00:00:00.000Z']]);
    const t = setup(
      { projects: [project(1, ['/work'])], tools: { claude: 'ready' } },
      stored,
    );
    t.guide.show();
    await settle();
    expect(t.guide.element.hidden).toBe(true);
    expect(stored.has(SETUP_HIDDEN_KEY)).toBe(true);
    expect(t.afterHide).not.toHaveBeenCalled();
  });

  it('says all set once the last step is done, until hidden', async () => {
    const stored = new Map<string, string>();
    const t = setup(
      { projects: [project(1, ['/work'])], tools: { claude: 'ready' } },
      stored,
    );
    t.guide.show();
    await settle();
    expect(t.guide.element.querySelector('.setup-count')!.textContent).toBe(
      '3 of 4 done',
    );
    stored.set(CAPTURED_KEY, '2026-12-10T09:00:00.000Z');
    t.guide.render();
    expect(t.guide.element.hidden).toBe(false);
    expect(t.guide.element.querySelector('.setup-count')!.textContent).toBe(
      'All set',
    );
  });

  it('keeps the latest answer when an older one lands last', async () => {
    const t = setup();
    let answerFirst: (value: Project[]) => void = () => undefined;
    t.api.call.mockImplementationOnce(
      () => new Promise<Project[]>((resolve) => (answerFirst = resolve)),
    );
    t.guide.show();
    await settle();
    t.state.projects = [project(1)];
    t.emit({ type: 'event', event: 'projects.changed', data: {} } as never);
    await vi.waitFor(() => expect(t.rows()[0]!.done).toBe('true'));
    answerFirst([]);
    await settle();
    expect(t.rows()[0]!.done).toBe('true');
  });

  it('counts an Inbox from before the guide as having tried capture', async () => {
    const stored = new Map<string, string>();
    const t = setup({ pages: ['Inbox'] }, stored);
    t.guide.show();
    await settle();
    expect(t.rows()[3]!.done).toBe('true');
    expect(stored.has(CAPTURED_KEY)).toBe(true);
  });

  it('hides when another window hid it', async () => {
    const stored = new Map<string, string>();
    const t = setup({}, stored);
    t.guide.show();
    await settle();
    stored.set(SETUP_HIDDEN_KEY, '2026-12-10T09:00:00.000Z');
    window.dispatchEvent(
      new StorageEvent('storage', { key: SETUP_HIDDEN_KEY }),
    );
    expect(t.guide.element.hidden).toBe(true);
  });

  it('asks again on focus only about steps not done', async () => {
    const t = setup({
      tools: { claude: 'ready' },
      projects: [project(1, ['/w'])],
    });
    t.guide.show();
    await settle();
    t.api.call.mockClear();
    window.dispatchEvent(new Event('focus'));
    await settle();
    const methods = t.api.call.mock.calls.map(([m]) => m);
    expect(methods).not.toContain('connections.status');
    expect(methods).not.toContain('projects.list');
  });

  it('offers sample content, adds it and opens its Start here page', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    t.press('Explore with sample content');
    await settle();
    expect(t.api.call).toHaveBeenCalledWith(
      'sample.add',
      expect.objectContaining({ today: expect.any(String) as unknown }),
    );
    expect(t.openPage).toHaveBeenCalledWith(ID(91));
    // The sample's project is not one the user made.
    t.emit({ type: 'event', event: 'projects.changed', data: {} } as never);
    await settle();
    expect(t.rows()[0]!.done).toBe('false');
    t.press('Open sample content');
    expect(t.openPage).toHaveBeenCalledTimes(2);
    expect(
      t.guide.element.querySelector('.sample-control .sample-remove')!
        .textContent,
    ).toBe('Remove sample content');
  });

  it('shows itself in a set-up workspace that only has the sample project', async () => {
    const t = setup({
      tools: { claude: 'ready' },
      projects: [project(90)],
      sample: { projectId: ID(90), startPageId: ID(91) },
    });
    t.guide.show();
    await settle();
    expect(t.guide.element.hidden).toBe(false);
    expect(t.rows()[0]).toMatchObject({ done: 'false' });
  });
});
