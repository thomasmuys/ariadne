// @vitest-environment happy-dom
import type { ClaudeSignIn, HostEvent, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import { CAPTURED_KEY } from '../capture.ts';
import {
  createSetupGuide,
  SETUP_HIDDEN_KEY,
  SETUP_POLL_MS,
} from './setup-guide.ts';
import { setupSteps } from './setup-steps.ts';

const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function project(n: number, folders: string[] = []): Project {
  return {
    id: ID(n),
    name: `Project ${n}`,
    icon: '',
    position: n,
    folders: folders.map((path) => ({ path, missing: false })),
    ai: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const ON: CaptureShortcutState = {
  accelerator: 'Alt+Shift+Space',
  label: 'Alt+Shift+Space',
  status: 'on',
};

/** What the stand-in host knows; tests change it between looks. */
interface World {
  projects: Project[];
  signIn: ClaudeSignIn;
  hasKey: boolean;
  localModels: string[];
  /** Top-level page titles. */
  pages: string[];
}

function setup(world: Partial<World> = {}, stored = new Map<string, string>()) {
  document.body.innerHTML = '<div id="root"></div>';
  const state: World = {
    projects: [],
    signIn: 'signedOut',
    hasKey: false,
    localModels: [],
    pages: [],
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
        case 'runs.claudeSignIn':
          return Promise.resolve({ state: state.signIn });
        case 'ai.providers':
          return Promise.resolve([
            { id: 'anthropic', hasKey: state.hasKey, keyHint: null },
          ]);
        case 'ai.localServer':
          return Promise.resolve({
            url: 'http://localhost:11434',
            models: state.localModels,
            error: null,
          });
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
    openAiSettings: vi.fn(),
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

afterEach(() => vi.useRealTimers());

describe('setupSteps', () => {
  it('words each Claude Code answer, with the command to run', () => {
    const facts = {
      projects: [],
      provider: false,
      captured: false,
      shortcut: undefined,
    };
    const claude = (signIn: ClaudeSignIn | undefined) =>
      setupSteps({ ...facts, signIn }).find((s) => s.id === 'claude')!;
    expect(claude(undefined)).toMatchObject({
      done: undefined,
      detail: 'Checking…',
    });
    expect(claude('signedIn')).toMatchObject({ done: true });
    expect(claude('signedIn').action).toBeUndefined();
    expect(claude('signedOut').detail).toContain('`claude auth login`');
    expect(claude('signedOut').action?.label).toBe('Check again');
    expect(claude('apiKey').detail).toContain('API key');
    expect(claude('notInstalled').action?.label).toBe('How to install');
    expect(claude('unknown').action?.label).toBe('Check again');
  });

  it('names the providers that take a key, and the capture shortcut', () => {
    const steps = setupSteps({
      projects: undefined,
      signIn: undefined,
      provider: false,
      captured: false,
      shortcut: ON,
    });
    expect(steps.find((s) => s.id === 'provider')!.detail).toBe(
      'Add an API key for Anthropic, OpenAI or Google, or a local model server, in Settings. Mail and projects use it.',
    );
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
        title: 'Sign in to Claude Code',
        done: 'false',
        action: 'Check again',
      },
      {
        title: 'Choose an AI provider',
        done: 'false',
        action: 'Open Settings',
      },
      {
        title: 'Try quick capture',
        done: 'false',
        action: 'Open quick capture',
      },
    ]);
    expect(t.guide.element.querySelector('.setup-count')!.textContent).toBe(
      '0 of 5 done',
    );
    // Screen readers hear each step's state as words.
    expect(
      t.guide.element.querySelector('.setup-step .visually-hidden')!
        .textContent,
    ).toBe(', to do');
  });

  it('opens the place each step is done in', async () => {
    const t = setup({ signIn: 'notInstalled' });
    t.guide.show();
    await settle();
    t.press('Open Projects');
    expect(t.editProjects).toHaveBeenCalled();
    t.press('Open Settings');
    expect(t.openAiSettings).toHaveBeenCalled();
    t.press('Open quick capture');
    expect(t.api.openCapture).toHaveBeenCalled();
    t.press('How to install');
    expect(t.api.openExternal).toHaveBeenCalledWith(
      'https://code.claude.com/docs/en/setup',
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

  it('checks Claude Code again on request, keeping focus on the button', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    const check = () =>
      [...t.guide.element.querySelectorAll('button')].find(
        (b) => b.dataset.focusKey === 'setup:claude',
      )!;
    check().focus();
    t.state.signIn = 'signedIn';
    check().click();
    expect(check().textContent).toBe('Checking…');
    expect(check().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(check());
    await vi.waitFor(() => expect(t.rows()[2]!.done).toBe('true'));
    expect(
      t.api.call.mock.calls.filter(([m]) => m === 'runs.claudeSignIn'),
    ).toHaveLength(2);
    // Its button went with it: focus moves on to the next step's.
    expect(document.activeElement?.textContent).toBe('Open Settings');
  });

  it('looks again when the window gets focus back, as after a terminal', async () => {
    const t = setup();
    t.guide.show();
    await settle();
    t.state.signIn = 'signedIn';
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(t.rows()[2]!.done).toBe('true'));
  });

  it('counts a local model server as a provider', async () => {
    const t = setup({ localModels: ['llama4'] });
    t.guide.show();
    await vi.waitFor(() => expect(t.rows()[3]!.done).toBe('true'));
  });

  it('notices a key added in Settings beside it', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.guide.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.rows()[3]!.done).toBe('false');
    t.state.hasKey = true;
    await vi.advanceTimersByTimeAsync(SETUP_POLL_MS);
    expect(t.rows()[3]!.done).toBe('true');
    // Done, so it stops asking.
    const asked = t.api.call.mock.calls.length;
    await vi.advanceTimersByTimeAsync(SETUP_POLL_MS * 3);
    expect(t.api.call.mock.calls.length).toBe(asked);
  });

  it('ticks quick capture once something was captured', async () => {
    const stored = new Map<string, string>();
    const t = setup({}, stored);
    t.guide.show();
    await settle();
    stored.set(CAPTURED_KEY, '2026-12-10T09:00:00.000Z');
    // The quick capture window writes the shared storage.
    window.dispatchEvent(new StorageEvent('storage', { key: CAPTURED_KEY }));
    expect(t.rows()[4]!.done).toBe('true');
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
      { projects: [project(1, ['/work'])], signIn: 'signedIn', hasKey: true },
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
      { projects: [project(1, ['/work'])], signIn: 'signedIn', hasKey: true },
      stored,
    );
    t.guide.show();
    await settle();
    expect(t.guide.element.querySelector('.setup-count')!.textContent).toBe(
      '4 of 5 done',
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
    expect(t.rows()[4]!.done).toBe('true');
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
    const t = setup({ signIn: 'signedIn', projects: [project(1, ['/w'])] });
    t.guide.show();
    await settle();
    t.api.call.mockClear();
    window.dispatchEvent(new Event('focus'));
    await settle();
    const methods = t.api.call.mock.calls.map(([m]) => m);
    expect(methods).not.toContain('runs.claudeSignIn');
    expect(methods).not.toContain('projects.list');
    expect(methods).toContain('ai.providers');
  });

  it('keeps a key the poll found when an older look lands after it', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.guide.show();
    await vi.advanceTimersByTimeAsync(0);
    // A look started before the key was added, still on its way.
    let answerOld: (value: unknown) => void = () => undefined;
    const real = t.api.call.getMockImplementation()!;
    t.api.call.mockImplementation(((method: string) => {
      if (method !== 'ai.providers') return real(method);
      t.api.call.mockImplementation(real);
      return new Promise<unknown>((resolve) => (answerOld = resolve));
    }) as typeof real);
    window.dispatchEvent(new Event('focus'));
    t.state.hasKey = true;
    await vi.advanceTimersByTimeAsync(SETUP_POLL_MS);
    expect(t.rows()[3]!.done).toBe('true');
    answerOld([{ id: 'anthropic', hasKey: false, keyHint: null }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.rows()[3]!.done).toBe('true');
  });
});
