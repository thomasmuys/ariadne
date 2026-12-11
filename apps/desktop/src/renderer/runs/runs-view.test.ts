// @vitest-environment happy-dom
import type {
  AgentRun,
  HostEvent,
  Project,
  RunEvent,
  RunFile,
} from '@ariadne/contracts';
import { NO_GIT } from '@ariadne/contracts';
import { LATEST_RUN_EVENTS } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useConnectionNames } from '../connection-names.ts';
import {
  resetIdentities,
  useIdentitySetup,
} from '../identities/identity-setup.ts';
import type { Picker } from '../picker/picker.ts';
import { createRunsView, RUN_KEY } from './runs-view.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const PERSONAL_ID = '00000000-0000-4000-8000-0000000000a1';
const WORK_ID = '00000000-0000-4000-8000-0000000000a2';
const RUN = '00000000-0000-4000-8000-0000000000a1';
const NEW_RUN = '00000000-0000-4000-8000-0000000000a2';
const REQUEST = '00000000-0000-4000-8000-0000000000b1';
const TASK = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000a3';

const project: Project = {
  id: PROJECT,
  name: 'Game',
  icon: null,
  folders: [{ path: '/work/game', missing: false }],
} as unknown as Project;

const REVIEW = {
  summary: 'Added a jump sound.',
  files: [{ path: 'src/jump.ts', added: 1, removed: 1 }],
  diff: [
    'diff --git a/src/jump.ts b/src/jump.ts',
    'index 1..2 100644',
    '--- a/src/jump.ts',
    '+++ b/src/jump.ts',
    '@@ -1 +1 @@',
    '-const sound = null;',
    "+const sound = 'boing';",
    '',
  ].join('\n'),
  truncated: false,
  tests: { command: 'pnpm test', output: '3 passed', isError: false },
};

let clock = 0;
const at = () => new Date(Date.UTC(2026, 11, 9, 10, 0, clock++)).toISOString();

function makeRun(fields: Partial<AgentRun> = {}): AgentRun {
  return {
    id: RUN,
    projectId: PROJECT,
    taskId: null,
    folder: '/work/game',
    title: 'Make the player jump',
    model: null,
    harness: 'claude',
    connection: fields.harness ?? 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'running',
    sessionId: 's1',
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: at(),
    endedAt: null,
    ...fields,
  };
}

function text(id: number, words: string): RunEvent {
  return { id, runId: RUN, at: at(), kind: 'text', text: words };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({
  run = makeRun(),
  events = [] as RunEvent[],
  files = [] as RunFile[],
  remembered = RUN,
  listed = true,
  improve = undefined as (() => void) | undefined,
  /** More runs the host lists, such as the other run of a pair. */
  others = [] as AgentRun[],
} = {}) {
  document.body.innerHTML = '<section id="runs" hidden></section>';
  localStorage.clear();
  if (remembered) localStorage.setItem(RUN_KEY, remembered);
  const root = document.querySelector<HTMLElement>('#runs')!;
  const state = { run, events, files };
  const calls: { method: string; params: unknown }[] = [];
  const watched: string[][] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  const gates: Record<string, Promise<void> | undefined> = {};
  const api = {
    call: vi.fn(async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const p = params as Record<string, unknown>;
      // What the host had when the call reached it.
      const run = state.run;
      const events = state.events;
      await gates[method];
      switch (method) {
        case 'runs.list':
          return listed ? [run, ...others] : [];
        case 'runs.get': {
          const after = (p['after'] as number | undefined) ?? 0;
          const before = p['before'] as number | undefined;
          const between = events.filter(
            (e) => e.id > after && (before === undefined || e.id < before),
          );
          // Pages of 500, the newest of them when `before` is given.
          const page =
            before === undefined ? between.slice(0, 500) : between.slice(-500);
          return {
            run,
            events: page,
            more: page.length < between.length,
            files: state.files,
          };
        }
        case 'runs.reply':
          state.run = makeRun({ ...state.run, status: 'running' });
          return state.run;
        case 'runs.stop':
          state.run = makeRun({ ...state.run, status: 'stopped' });
          return state.run;
        case 'runs.answer':
          return { answered: true };
        case 'runs.start':
          return makeRun({
            id: NEW_RUN,
            harness: p['harness'] as AgentRun['harness'],
            connection: (p['connection'] ??
              p['harness']) as AgentRun['connection'],
            model: (p['model'] as string | undefined) ?? null,
            title: String(p['prompt']),
            taskId: (p['taskId'] as string | undefined) ?? null,
            createdAt: '2026-12-09T11:00:00.000Z',
            ...(p['queue']
              ? { status: 'queued' as const, branch: 'ariadne/new' }
              : {}),
            ...(p['alsoRun'] ? { pairedWith: OTHER } : {}),
          });
        case 'runs.queueLimit':
          return { limit: 2 };
        case 'prompts.list':
        case 'runComments.list':
          return [];
        case 'runs.models':
          return {
            models:
              p['harness'] === 'codex'
                ? [{ id: 'gpt-big', label: 'GPT Big' }]
                : [{ id: 'opus', label: 'Opus' }],
          };
        case 'runs.setQueueLimit':
          return { limit: p['limit'] };
        case 'runs.review':
          return p['id'] === RUN
            ? REVIEW
            : { ...REVIEW, summary: `Work of ${String(p['id'])}` };
        case 'runs.keep':
          state.run = makeRun({ ...state.run, review: 'accepted' });
          return state.run;
        case 'runs.accept':
          state.run = makeRun({ ...state.run, review: 'accepted' });
          return state.run;
        case 'runs.discard':
          state.run = makeRun({ ...state.run, review: 'discarded' });
          return state.run;
        default:
          throw new Error(`unexpected ${method}`);
      }
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchRuns: (ids: readonly string[]) => watched.push([...ids]),
    copyText: vi.fn(() => Promise.resolve()),
  };
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  const errors: unknown[] = [];
  const openTask = vi.fn();
  const openSettings = vi.fn();
  const shown: string[] = [];
  const view = createRunsView({
    root,
    api: api as never,
    projects: () => [project],
    selectedProject: () => PROJECT,
    editProjects: vi.fn(),
    openSettings,
    openTask,
    taskOf: (id: string) =>
      id === TASK ? { key: 'T-7', title: 'Jump higher' } : undefined,
    ...(improve ? { improve } : {}),
    onShow: (id) => shown.push(id),
    onNotice: vi.fn(),
    onError: (error) => errors.push(error),
  });
  view.setConnected(true);
  const q = <T extends Element = HTMLElement>(selector: string) =>
    root.querySelector<T & HTMLElement>(selector)!;
  return {
    root,
    view,
    api,
    calls,
    watched,
    emit,
    state,
    gates,
    errors,
    q,
    openTask,
    openSettings,
    shown,
  };
}

describe('runs view', () => {
  beforeEach(() => {
    clock = 0;
  });

  it('offers Improve Ariadne in its header only when given', () => {
    expect(setup().root.querySelector('.runs-improve')).toBeNull();
    const improve = vi.fn();
    setup({ improve }).q('.runs-improve').click();
    expect(improve).toHaveBeenCalled();
  });

  it('opens the run it showed last and streams its events', async () => {
    const t = setup({ events: [text(1, 'Looking at the player code')] });
    await t.view.show();
    await flush();
    expect(t.watched.at(-1)).toEqual([RUN]);
    expect(t.q('.run-title').textContent).toBe('Make the player jump');
    expect(t.q('.run-status').textContent).toBe('Working');
    expect(t.q('.runs-item').getAttribute('aria-current')).toBe('true');
    expect(t.q('.run-timeline').textContent).toContain(
      'Looking at the player code',
    );

    t.emit({
      type: 'event',
      event: 'run.events',
      data: {
        runId: RUN,
        events: [
          {
            id: 2,
            runId: RUN,
            at: at(),
            kind: 'tool',
            toolUseId: 'tu1',
            name: 'Bash',
            input: '{"command":"pnpm test"}',
          },
          {
            id: 3,
            runId: RUN,
            at: at(),
            kind: 'toolResult',
            toolUseId: 'tu1',
            text: '3 passed',
            isError: false,
          },
        ],
        files: [{ path: 'src/player.ts', change: 'edited', at: at() }],
      },
    });
    const tool = t.q<HTMLDetailsElement>('.run-tool');
    expect(tool.querySelector('summary')!.textContent).toBe('Bash pnpm test');
    expect(tool.querySelector('.run-output')!.textContent).toBe('3 passed');
    expect(t.q('.run-files').textContent).toContain('src/player.ts');
  });

  it('loads again for events pushed while it was loading', async () => {
    const t = setup({ events: [text(4, 'one')] });
    let open!: () => void;
    t.gates['runs.get'] = new Promise((resolve) => (open = resolve));
    await t.view.show();
    // The host already had more when this push came, and the load in flight
    // was read before it: taking the push now would skip event 9.
    t.state.events = [text(4, 'one'), text(9, 'two'), text(15, 'three')];
    t.emit({
      type: 'event',
      event: 'run.events',
      data: { runId: RUN, events: [text(15, 'three')], files: [] },
    });
    open();
    await flush();
    await flush();
    const shown = [...t.root.querySelectorAll('.run-text p')].map(
      (p) => p.textContent,
    );
    expect(shown).toEqual(['one', 'two', 'three']);
    expect(
      t.calls.filter((c) => c.method === 'runs.get').map((c) => c.params),
    ).toEqual([
      { id: RUN, before: LATEST_RUN_EVENTS },
      { id: RUN, after: 4 },
    ]);
  });

  it('opens a long run at its newest events and loads older ones above', async () => {
    const many = Array.from({ length: 1200 }, (_, i) =>
      text(i + 1, `e${i + 1}`),
    );
    const t = setup({ events: many });
    await t.view.show();
    for (let i = 0; i < 5; i++) await flush();
    // The newest page first, then older ones while the top is near.
    expect(
      t.calls.filter((c) => c.method === 'runs.get').map((c) => c.params),
    ).toEqual([
      { id: RUN, before: LATEST_RUN_EVENTS },
      { id: RUN, before: 701 },
      { id: RUN, before: 201 },
    ]);
    // Only the rows in view are drawn, the first ones in order.
    const shown = [...t.root.querySelectorAll('.run-text p')].map(
      (p) => p.textContent,
    );
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(100);
    expect(shown.slice(0, 3)).toEqual(['e1', 'e2', 'e3']);

    // Pushed events still land at the end.
    t.emit({
      type: 'event',
      event: 'run.events',
      data: { runId: RUN, events: [text(1201, 'e1201')], files: [] },
    });
    await flush();
    expect(
      t.calls.filter((c) => c.method === 'runs.get').map((c) => c.params),
    ).toHaveLength(3);
  });

  it('after a lost connection, loads what it missed before taking pushes', async () => {
    const t = setup({ events: [text(4, 'one')] });
    await t.view.show();
    await flush();
    t.view.setConnected(false);
    // Claude Code wrote event 9 while the host could not tell anyone.
    t.state.events = [text(4, 'one'), text(9, 'two'), text(15, 'three')];
    t.view.setConnected(true);
    // Main watches again at once; this push comes before the catch-up.
    t.emit({
      type: 'event',
      event: 'run.events',
      data: { runId: RUN, events: [text(15, 'three')], files: [] },
    });
    await flush();
    await flush();
    const shown = [...t.root.querySelectorAll('.run-text p')].map(
      (p) => p.textContent,
    );
    expect(shown).toEqual(['one', 'two', 'three']);
  });

  it('moves the keyboard to the next request, never onto Allow', async () => {
    const t = setup();
    await t.view.show();
    await flush();
    const request = (id: string, command: string) => ({
      requestId: id,
      tool: 'Bash',
      input: JSON.stringify({ command }),
      at: at(),
    });
    const second = '00000000-0000-4000-8000-0000000000b2';
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: {
        run: makeRun({
          status: 'waiting',
          pending: [request(REQUEST, 'ls'), request(second, 'rm -rf /')],
        }),
      },
    });
    t.q<HTMLButtonElement>('.run-allow').focus();
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: {
        run: makeRun({
          status: 'waiting',
          pending: [request(second, 'rm -rf /')],
        }),
      },
    });
    expect(document.activeElement?.textContent).toBe(
      'Claude wants to use Bash: rm -rf /',
    );
  });

  it('answers a permission request and keeps a reply being typed', async () => {
    const t = setup();
    await t.view.show();
    await flush();
    const input = t.q<HTMLTextAreaElement>('.run-reply-input');
    input.focus();
    input.value = 'Also add a';
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: {
        run: makeRun({
          status: 'waiting',
          pending: [
            {
              requestId: REQUEST,
              tool: 'Bash',
              input: '{"command":"rm -rf dist"}',
              at: at(),
            },
          ],
        }),
      },
    });
    expect(t.q('.run-status').textContent).toBe('Needs your answer');
    expect(t.q('.run-request h3').textContent).toBe(
      'Claude wants to use Bash: rm -rf dist',
    );
    // The reply box is the same element, still focused, with its text.
    expect(t.q('.run-reply-input')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Also add a');

    t.q<HTMLButtonElement>('.run-allow').click();
    await flush();
    expect(t.calls.at(-1)).toEqual({
      method: 'runs.answer',
      params: { id: RUN, requestId: REQUEST, allow: true },
    });
  });

  it('sends a reply, clears it, and stops the run', async () => {
    const t = setup({ run: makeRun({ status: 'done' }) });
    await t.view.show();
    await flush();
    expect(t.q('.run-stop').hidden).toBe(true);
    const input = t.q<HTMLTextAreaElement>('.run-reply-input');
    input.value = '  Now add a test  ';
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
    );
    await flush();
    expect(t.calls.at(-1)).toEqual({
      method: 'runs.reply',
      params: { id: RUN, text: 'Now add a test' },
    });
    expect(input.value).toBe('');
    expect(t.q('.run-stop').hidden).toBe(false);

    t.q<HTMLButtonElement>('.run-stop').click();
    await flush();
    expect(t.calls.at(-1)).toEqual({
      method: 'runs.stop',
      params: { id: RUN },
    });
    expect(t.q('.run-status').textContent).toBe('Stopped');
  });

  it('keeps a newer change over a list that was asked for before it', async () => {
    const t = setup();
    let open!: () => void;
    t.gates['runs.list'] = new Promise((resolve) => (open = resolve));
    const shown = t.view.show();
    await flush();
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: makeRun({ status: 'done' }) },
    });
    // The list was read before the run finished; it lands after.
    t.state.run = makeRun({
      status: 'running',
      updatedAt: '2026-12-09T08:00:00.000Z',
    });
    open();
    await shown;
    await flush();
    expect(t.q('.runs-item .run-badge').textContent).toBe('Done');
  });

  it('starts a run in the project folder and shows it', async () => {
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    expect(t.q<Picker>('.new-run-project').choices).toHaveLength(1);
    // One folder: no folder to pick.
    expect(t.q('.new-run-field:has(.new-run-folder)').hidden).toBe(true);
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'claude',
      permissionMode: 'acceptEdits',
    });
    expect(localStorage.getItem(RUN_KEY)).toBe(NEW_RUN);
    expect(t.watched.at(-1)).toEqual([NEW_RUN]);
  });

  it('starts Codex with a model it lists, and shows who works', async () => {
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    const harness = t.q<Picker>('.new-run-harness');
    const model = t.q<Picker>('.new-run-model');
    const labels = (select: Picker) => [...select.choices].map((o) => o.text);
    expect(labels(harness)).toEqual([
      'Claude Code',
      'Codex',
      'Gemini CLI',
      'Antigravity CLI',
      'Copilot CLI',
    ]);
    expect(labels(model)).toEqual(['Default', 'Opus']);
    // Each agent goes by the name its connection was given.
    harness.value = 'codex';
    useConnectionNames({ codex: 'Codex Plus' });
    expect(labels(harness)[1]).toBe('Codex Plus');
    expect(harness.value).toBe('codex');
    useConnectionNames({});
    harness.value = 'claude';
    harness.dispatchEvent(new Event('change'));
    expect(t.q('.new-run-agent-hint').textContent).toContain(
      'claude auth login',
    );
    model.value = 'opus';
    harness.value = 'codex';
    harness.dispatchEvent(new Event('change'));
    // Another agent's models: the pick goes back to its default.
    expect(model.value).toBe('');
    await flush();
    expect(labels(model)).toEqual(['Default', 'GPT Big']);
    expect(t.q('.new-run-agent-hint').textContent).toContain(
      'your ChatGPT subscription, never an API key. Sign in once with codex login in a terminal. Codex reads a reply sent while it works once its current turn ends.',
    );
    expect(t.q<HTMLTextAreaElement>('.new-run-prompt').placeholder).toBe(
      'What should Codex do? (Ctrl+Enter to start)',
    );
    model.value = 'gpt-big';
    t.state.run = makeRun({
      id: NEW_RUN,
      harness: 'codex',
      connection: 'codex',
      model: 'gpt-big',
    });
    t.state.events = [text(1, 'Adding the sound')];
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'codex',
      model: 'gpt-big',
      permissionMode: 'acceptEdits',
    });
    await flush();
    expect(t.q('.run-folder').textContent).toBe('Codex (gpt-big) · /work/game');
    expect(t.q('.run-timeline .run-who').textContent).toBe('Codex');
    expect(t.q<HTMLTextAreaElement>('.run-reply textarea').placeholder).toBe(
      'Message Codex: it reads this once its current turn ends (Ctrl+Enter to send)',
    );
    expect(t.q('.runs-item-meta').textContent).toContain('Codex');
  });

  it('starts Gemini CLI on the user’s Google sign-in', async () => {
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    const harness = t.q<Picker>('.new-run-harness');
    harness.value = 'gemini';
    harness.dispatchEvent(new Event('change'));
    await flush();
    expect(t.q('.new-run-agent-hint').textContent).toBe(
      'Runs use the Gemini CLI installed on this computer and your Google account, never an API key. Sign in once with gemini in a terminal. Gemini reads a reply sent while it works once its current turn ends.',
    );
    t.state.run = makeRun({
      id: NEW_RUN,
      harness: 'gemini',
      connection: 'gemini',
    });
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'gemini',
      permissionMode: 'acceptEdits',
    });
    await flush();
    expect(t.q('.run-folder').textContent).toBe('Gemini CLI · /work/game');
  });

  it('names each agent by the project identity’s connection, and shows who a run works as', async () => {
    useConnectionNames({}, [
      {
        id: 'claude-0a1b2c3d',
        harness: 'claude',
        name: 'Claude at work',
        folder: '/w',
        own: true,
      },
    ]);
    // The project picks no identity, so the default one, Work, applies.
    useIdentitySetup({
      defaultId: WORK_ID,
      identities: [
        {
          id: PERSONAL_ID,
          name: 'Personal',
          connections: { claude: 'claude', codex: 'codex', gemini: 'gemini' },
          git: NO_GIT,
          browserProfile: null,
        },
        {
          id: WORK_ID,
          name: 'Work',
          connections: {
            claude: 'claude-0a1b2c3d',
            codex: 'codex',
            gemini: 'gemini',
          },
          git: NO_GIT,
          browserProfile: null,
        },
      ],
    });
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    const harness = t.q<Picker>('.new-run-harness');
    expect([...harness.choices].map((o) => o.text).slice(0, 2)).toEqual([
      'Claude at work',
      'Codex',
    ]);
    expect(t.q('.new-run-agent-hint').textContent).toContain(
      'signs in from a folder of its own',
    );
    t.state.run = makeRun({
      id: NEW_RUN,
      connection: 'claude-0a1b2c3d',
      identity: { id: WORK_ID, name: 'Work' },
      status: 'failed',
      error:
        'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
    });
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    // The identity picks the connection, on the host, when the run starts.
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'claude',
      permissionMode: 'acceptEdits',
    });
    // The host says who it works as, and that it stopped signed out.
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: { ...t.state.run, updatedAt: '2026-12-09T23:00:00.000Z' } },
    });
    await flush();
    expect(t.q('.run-identity').textContent).toBe(
      'Works as Work · Claude at work',
    );
    const signIn = [...t.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Sign in…',
    )!;
    expect(signIn.hidden).toBe(false);
    signIn.click();
    expect(t.openSettings).toHaveBeenCalledWith(
      'assistant#connection-claude-0a1b2c3d',
    );
    resetIdentities();
    useConnectionNames({});
  });

  it('holds a model list that arrives while the user is in the model choice', async () => {
    const t = setup({ remembered: '' });
    let open!: () => void;
    t.gates['runs.models'] = new Promise((resolve) => (open = resolve));
    await t.view.show();
    await flush();
    const model = t.q<Picker>('.new-run-model');
    model.focus();
    open();
    await flush();
    expect([...model.choices].map((o) => o.text)).toEqual(['Default']);
    model.blur();
    expect([...model.choices].map((o) => o.text)).toEqual(['Default', 'Opus']);
  });

  it('shows the empty state until the first run, with New run', async () => {
    const t = setup({ remembered: '', listed: false });
    await t.view.show();
    await flush();
    const empty = t.q('.runs-side .empty-state');
    expect(empty.textContent).toContain('No runs in this project yet.');
    // A redraw leaves New run in place, focus and all.
    empty.querySelector('button')!.focus();
    t.view.setProject();
    expect(document.activeElement).toBe(empty.querySelector('button'));
    expect(t.root.querySelector('.runs-list')).toBeNull();
    empty.querySelector('button')!.click();
    expect(t.q('.new-run').contains(document.activeElement)).toBe(true);
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    expect(t.root.querySelector('.runs-side .empty-state')).toBeNull();
    expect(t.root.querySelector('.runs-item')).not.toBeNull();
  });

  it('stops following runs when hidden and ignores their events', async () => {
    const t = setup({ events: [text(1, 'one')] });
    await t.view.show();
    await flush();
    t.view.hide();
    expect(t.watched.at(-1)).toEqual([]);
    t.emit({
      type: 'event',
      event: 'run.events',
      data: { runId: RUN, events: [text(2, 'two')], files: [] },
    });
    expect(t.root.querySelectorAll('.run-text')).toHaveLength(1);
  });

  it('starts a run for a task from a filled-in form, linked to it', async () => {
    const t = setup();
    let full!: (prompt: string) => void;
    await t.view.show({
      start: {
        projectId: PROJECT,
        task: {
          id: TASK,
          key: 'T-7',
          title: 'Jump higher',
          projectId: PROJECT,
        },
        prompt: 'Work on task T-7: Jump higher',
        fullPrompt: new Promise((resolve) => (full = resolve)),
      },
    });
    await flush();
    const prompt = t.q<HTMLTextAreaElement>('.new-run-prompt');
    expect(prompt.value).toBe('Work on task T-7: Jump higher');
    expect(document.activeElement).toBe(prompt);
    expect(t.q('.new-run-task').hidden).toBe(false);
    expect(t.q('.new-run-task').textContent).toContain('T-7: Jump higher');
    // The description arrives and fills in the prompt nobody changed.
    full('Work on task T-7: Jump higher\n\nTwice as high.');
    await flush();
    expect(prompt.value).toBe(
      'Work on task T-7: Jump higher\n\nTwice as high.',
    );
    t.q<Picker>('.new-run-mode').value = 'plan';
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Work on task T-7: Jump higher\n\nTwice as high.',
      harness: 'claude',
      permissionMode: 'plan',
      taskId: TASK,
    });
    // The run shows its task, which opens in the task view.
    await flush();
    const link = t.q('.run-task');
    expect(link.hidden).toBe(false);
    expect(link.textContent).toBe('For task T-7: Jump higher');
    link.click();
    expect(t.openTask).toHaveBeenCalledWith(TASK);
  });

  it('never puts a late description over a prompt the user changed', async () => {
    const t = setup();
    let full!: (prompt: string) => void;
    await t.view.show({
      start: {
        projectId: PROJECT,
        task: {
          id: TASK,
          key: 'T-7',
          title: 'Jump higher',
          projectId: PROJECT,
        },
        prompt: 'Work on task T-7: Jump higher',
        fullPrompt: new Promise((resolve) => (full = resolve)),
      },
    });
    const prompt = t.q<HTMLTextAreaElement>('.new-run-prompt');
    prompt.value = 'Only check the physics';
    full('Work on task T-7: Jump higher\n\nTwice as high.');
    await flush();
    expect(prompt.value).toBe('Only check the physics');
    // Another project's run would not show with the task: it is unlinked.
    const select = t.q<Picker>('.new-run-project');
    select.dispatchEvent(new Event('change'));
    expect(t.q('.new-run-task').hidden).toBe(false);
    // Unlinked from the task, the run starts without it.
    t.q('.new-run-task-remove').click();
    expect(t.q('.new-run-task').hidden).toBe(true);
    t.q<HTMLFormElement>('.new-run').requestSubmit();
    await flush();
    expect(
      t.calls.find((c) => c.method === 'runs.start')?.params,
    ).not.toHaveProperty('taskId');
  });

  it('says which run it shows, so the badge can count it seen', async () => {
    const { view, shown } = setup();
    expect(view.shownRun).toBeUndefined();
    await view.show({ run: RUN });
    expect(shown).toEqual([RUN]);
    expect(view.shownRun).toBe(RUN);
    view.hide();
    expect(view.shownRun).toBeUndefined();
  });

  it('opens on a run it is asked for', async () => {
    const t = setup({ remembered: '' });
    await t.view.show({ run: RUN });
    await flush();
    expect(t.q('.run-title').textContent).toBe('Make the player jump');
    expect(t.watched.at(-1)).toEqual([RUN]);
    expect(localStorage.getItem(RUN_KEY)).toBe(RUN);
  });

  it('queues a run and stays on the form for the next one', async () => {
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    t.q('.new-run-queue').click();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'claude',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    expect(t.q('.new-run')).not.toBeNull();
    expect(t.q<HTMLTextAreaElement>('.new-run-prompt').value).toBe('');
    expect(t.q('.runs-groups').textContent).toContain('Queued (1)');

    // How many run at a time is set in Settings > Agents.
    t.q('.new-run-queue-hint .new-run-link').click();
    expect(t.openSettings).toHaveBeenCalledWith('agents');
    expect(t.calls.some((c) => c.method === 'runs.queueLimit')).toBe(false);
    expect(t.errors).toEqual([]);
  });

  it('shows a run to review on its changes, and keeps its branch', async () => {
    const t = setup({
      run: makeRun({
        status: 'done',
        branch: 'ariadne/jump',
        review: 'pending',
        endedAt: '2026-12-09T10:00:00.000Z',
      }),
      events: [text(1, 'Looking at the player code')],
    });
    await t.view.show();
    await flush();
    await flush();
    expect(t.q('.runs-groups').textContent).toContain('To review (1)');
    expect(t.q('.run-status').textContent).toBe('To review');
    expect(t.q('.run-review').hidden).toBe(false);
    expect(t.q('.run-scroll:not(.run-review)').hidden).toBe(true);
    expect(t.q('.run-summary').textContent).toBe('Added a jump sound.');
    expect(t.q('.run-review').textContent).toContain('pnpm test');
    expect(t.q('.run-review').textContent).toContain('3 passed');
    expect(t.q('.diff-add .diff-code').textContent).toBe(
      "+const sound = 'boing';",
    );
    expect(t.q('.diff-remove .diff-code').textContent).toBe(
      '-const sound = null;',
    );
    expect(t.q('.run-reply-input').getAttribute('placeholder')).toMatch(
      /Send it back/,
    );

    // The conversation is a click away.
    expect(t.q('.run-tab:nth-child(2)').hidden).toBe(true);
    t.q('.run-tab:nth-child(3)').click();
    expect(t.q('.run-review').hidden).toBe(true);
    expect(t.q('.run-timeline').textContent).toContain('player code');
    t.q('.run-tab:nth-child(1)').click();

    t.q('.run-keep').click();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.accept')?.params).toEqual({
      id: RUN,
      pullRequest: false,
    });
    expect(t.q('.run-status').textContent).toBe('Accepted');
    expect(t.q('.run-review-actions').hidden).toBe(true);
    expect(t.q('.run-reply').hidden).toBe(true);
    expect(t.errors).toEqual([]);
  });

  it('discards only on a second click', async () => {
    const t = setup({
      run: makeRun({
        status: 'done',
        branch: 'ariadne/jump',
        review: 'pending',
      }),
    });
    await t.view.show();
    await flush();
    t.q('.run-discard').click();
    await flush();
    expect(t.calls.some((c) => c.method === 'runs.discard')).toBe(false);
    expect(t.q('.run-discard').textContent).toBe('Click again to discard');
    t.q('.run-discard').click();
    await flush();
    await flush();
    expect(t.calls.some((c) => c.method === 'runs.discard')).toBe(true);
    expect(t.q('.run-status').textContent).toBe('Discarded');
  });

  it('shows a cloud run’s work back for review, and how to continue here', async () => {
    const t = setup({
      run: makeRun({
        status: 'done',
        where: 'cloud',
        sessionId: 'session_01CloudGame',
        cloudUrl: 'https://claude.ai/code/session_01CloudGame',
        branch: 'claude/higher-jump-Xk3pQ',
        review: 'pending',
      }),
    });
    await t.view.show();
    await flush();
    await flush();
    expect(t.q('.run-review-state').textContent).toBe(
      'Back from the cloud for your review, on the branch claude/higher-jump-Xk3pQ.',
    );
    expect(t.q('.run-teleport').hidden).toBe(true);
    t.q('.run-continue-here').click();
    expect(t.q('.run-continue-here').getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(t.q('.run-teleport').hidden).toBe(false);
    expect(t.q('.run-teleport').textContent).toContain(
      'In a terminal in /work/game, run claude --teleport session_01CloudGame',
    );
    t.q<HTMLButtonElement>('.run-teleport button').click();
    await flush();
    expect(t.api.copyText).toHaveBeenCalledWith(
      'claude --teleport session_01CloudGame',
    );
    expect(t.q('.run-teleport').textContent).toContain('Copied.');

    t.q('.run-discard').click();
    t.q('.run-discard').click();
    await flush();
    await flush();
    expect(t.q('.run-review-state').textContent).toMatch(
      /^Discarded here\. The branch claude\/higher-jump-Xk3pQ is still on GitHub/,
    );
  });

  it('offers Continue here only for a cloud run with a session', async () => {
    const t = setup({ run: makeRun({ status: 'done' }) });
    await t.view.show();
    await flush();
    expect(t.q('.run-continue-here').hidden).toBe(true);
  });

  it('shows a queued run with a way out of the queue', async () => {
    const t = setup({
      run: makeRun({ status: 'queued', branch: 'ariadne/jump' }),
    });
    await t.view.show();
    await flush();
    expect(t.q('.runs-groups').textContent).toContain('Queued (1)');
    expect(t.q('.run-stop').hidden).toBe(false);
    expect(t.q('.run-stop').textContent).toBe('Remove from queue');
    expect(t.q('.run-tabs').hidden).toBe(true);
    expect(t.calls.some((c) => c.method === 'runs.review')).toBe(false);
  });

  it('queues a prompt for two agents from Also run with', async () => {
    const t = setup({ remembered: '' });
    await t.view.show();
    await flush();
    expect(t.q('.new-run-start').hidden).toBe(false);
    const also = t.q<Picker>('.new-run-also');
    also.value = 'codex';
    also.dispatchEvent(new Event('change'));
    await flush();
    // Two agents only go through the queue.
    expect(t.q('.new-run-start').hidden).toBe(true);
    expect(t.q('.new-run-queue').textContent).toBe('Add both to queue');
    const model = t
      .q<Picker>('.new-run-also')
      .closest('.new-run-agent')!
      .querySelector<Picker>('.new-run-model')!;
    expect(model.closest('label')!.hidden).toBe(false);
    model.value = 'gpt-big';
    model.dispatchEvent(new Event('change'));
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a jump sound';
    // Ctrl+Enter queues both too.
    t.q('.new-run-prompt').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
    );
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Add a jump sound',
      harness: 'claude',
      permissionMode: 'acceptEdits',
      queue: true,
      alsoRun: { harness: 'codex', model: 'gpt-big' },
    });

    also.value = '';
    also.dispatchEvent(new Event('change'));
    expect(t.q('.new-run-start').hidden).toBe(false);
    expect(model.closest('label')!.hidden).toBe(true);
    expect(t.errors).toEqual([]);
  });

  it('compares the two runs of a pair and keeps one', async () => {
    const pair = {
      status: 'done' as const,
      review: 'pending' as const,
      endedAt: '2026-12-09T10:00:00.000Z',
    };
    const other = makeRun({
      ...pair,
      id: OTHER,
      harness: 'codex',
      branch: 'ariadne/jump-2',
      pairedWith: RUN,
    });
    const t = setup({
      run: makeRun({ ...pair, branch: 'ariadne/jump', pairedWith: OTHER }),
      others: [other],
    });
    await t.view.show();
    await flush();
    await flush();
    expect(t.q('.runs-groups').textContent).toContain('paired with Codex');
    // Both stopped, so it opens on Compare.
    expect(t.q('.run-tab:nth-child(2)').getAttribute('aria-pressed')).toBe(
      'true',
    );
    const sides = t.root.querySelectorAll<HTMLElement>('.run-compare-side');
    expect([...sides].map((side) => side.getAttribute('aria-label'))).toEqual([
      'Claude Code',
      'Codex',
    ]);
    expect(sides[0]!.textContent).toContain('Added a jump sound.');
    expect(sides[1]!.textContent).toContain(`Work of ${OTHER}`);
    expect(t.q('.run-review-actions').hidden).toBe(true);

    // Keeping takes a second click.
    const keep =
      sides[1]!.querySelector<HTMLButtonElement>('.run-compare-keep')!;
    keep.click();
    expect(t.calls.some((c) => c.method === 'runs.keep')).toBe(false);
    keep.click();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'runs.keep')?.params).toEqual({
      id: OTHER,
    });
    expect(t.errors).toEqual([]);
  });

  it('waits on Compare until both runs of a pair stop', async () => {
    const t = setup({
      run: makeRun({
        status: 'done',
        review: 'pending',
        branch: 'ariadne/jump',
        pairedWith: OTHER,
      }),
      others: [
        makeRun({
          id: OTHER,
          status: 'running',
          branch: 'ariadne/jump-2',
          pairedWith: RUN,
        }),
      ],
    });
    await t.view.show();
    await flush();
    await flush();
    // Its own changes first; Compare is a click away.
    expect(t.q('.run-tab:nth-child(1)').getAttribute('aria-pressed')).toBe(
      'true',
    );
    t.q('.run-tab:nth-child(2)').click();
    expect(t.q('.run-compare-note').textContent).toMatch(/once they stop/);
    expect(t.root.querySelector('.run-compare-keep:not([hidden])')).toBeNull();
    expect(
      t.calls.filter((c) => c.method === 'runs.review').map((c) => c.params),
    ).toEqual([{ id: RUN }]);
  });

  it('says when the other run of a pair stopped without changes', async () => {
    const t = setup({
      run: makeRun({
        status: 'done',
        review: 'pending',
        branch: 'ariadne/jump',
        pairedWith: OTHER,
      }),
      others: [
        makeRun({
          id: OTHER,
          status: 'failed',
          review: null,
          branch: 'ariadne/jump-2',
          pairedWith: RUN,
        }),
      ],
    });
    await t.view.show();
    await flush();
    await flush();
    t.q('.run-tab:nth-child(2)').click();
    await flush();
    const sides = t.root.querySelectorAll<HTMLElement>('.run-compare-side');
    expect(sides[1]!.textContent).toContain(
      'Stopped before it made any changes',
    );
    expect(t.q('.run-compare-note').textContent).toMatch(/Changes tab/);
    expect(
      t.calls.some(
        (c) =>
          c.method === 'runs.review' &&
          (c.params as { id: string }).id === OTHER,
      ),
    ).toBe(false);
    // Each Keep this one is described by its agent.
    const keep = sides[0]!.querySelector('.run-compare-keep')!;
    expect(
      document.getElementById(keep.getAttribute('aria-describedby')!)
        ?.textContent,
    ).toBe('Claude Code');
  });
});
