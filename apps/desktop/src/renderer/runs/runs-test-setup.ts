// What the runs view tests share: a fake host and the view on it.
import type {
  AgentRun,
  HostEvent,
  Project,
  RunEvent,
  RunFile,
} from '@ariadne/contracts';
import { vi } from 'vitest';
import { createRunsView, RUN_KEY } from './runs-view.ts';
import type { RunToldLinks } from './parts/run-told.ts';

export const PROJECT = '00000000-0000-4000-8000-000000000001';
export const PERSONAL_ID = '00000000-0000-4000-8000-0000000000a1';
export const WORK_ID = '00000000-0000-4000-8000-0000000000a2';
export const RUN = '00000000-0000-4000-8000-0000000000a1';
export const NEW_RUN = '00000000-0000-4000-8000-0000000000a2';
export const REQUEST = '00000000-0000-4000-8000-0000000000b1';
export const TASK = '00000000-0000-4000-8000-0000000000c1';
export const OTHER = '00000000-0000-4000-8000-0000000000a3';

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
export const at = () =>
  new Date(Date.UTC(2026, 11, 9, 10, 0, clock++)).toISOString();

export function makeRun(fields: Partial<AgentRun> = {}): AgentRun {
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
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: at(),
    endedAt: null,
    ...fields,
  };
}

export function text(id: number, words: string): RunEvent {
  return { id, runId: RUN, at: at(), kind: 'text', text: words };
}

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The runs the view said it shows, for Recent, since the last setup. */
export const inFront: (string | undefined)[] = [];

export function setup({
  run = makeRun(),
  events = [] as RunEvent[],
  files = [] as RunFile[],
  remembered = RUN,
  listed = true,
  improve = undefined as (() => void) | undefined,
  /** More runs the host lists, such as the other run of a pair. */
  others = [] as AgentRun[],
  /** For What it was told; left out, runs show none. */
  toldLinks = undefined as RunToldLinks | undefined,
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
        case 'runs.sendInstructions':
          state.run = makeRun({ ...state.run, toldDismissed: null });
          return state.run;
        case 'runs.dismissInstructions':
          state.run = makeRun({
            ...state.run,
            toldDismissed: (p['digest'] as string | null) ?? '',
          });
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
        case 'runs.workingCopies':
          return {
            copies: [
              {
                id: run.id,
                title: run.title,
                path: '/copies/jump',
                state: 'local',
                bytes: 2048,
                createdAt: run.createdAt,
                branch: run.branch,
                busy: false,
              },
            ],
            more: false,
            days: 0,
          };
        case 'runs.removeCopy':
          return { removed: p['id'] };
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
        case 'projects.runNotes':
          return [];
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
  inFront.length = 0;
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
    onShown: (id) => inFront.push(id),
    onNotice: vi.fn(),
    onError: (error) => errors.push(error),
    ...(toldLinks ? { toldLinks } : {}),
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

/** Starts the fake clock over, for each test. */
export function resetClock(): void {
  clock = 0;
}
