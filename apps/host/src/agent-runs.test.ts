import type {
  Options,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { AgentRun, RunEvent } from '@ariadne/contracts';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AgentRuns,
  claudeEnv,
  RunError,
  runTitle,
  type RunChange,
  type RunQuery,
} from './agent-runs.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { agentRuns } from './db/schema.ts';
import { PageStore } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { NO_CLAUDE_TEXT } from './claude-program.ts';
import { Runs } from './runs.ts';
import { TaskStore } from './tasks.ts';

/** What the stand-in for Claude Code does with one user message. */
type Turn = (
  text: string,
  options: Options,
) => AsyncIterable<SDKMessage> | Iterable<SDKMessage>;

/**
 * A stand-in for the Agent SDK's `query`: for each message the run sends, it
 * plays `turn` and ends the turn with a result that answers that message.
 * It stops when the input ends, and throws when the run is aborted.
 */
function fakeClaude(
  turn: Turn,
  { sessionId = 'session-1', cost = 0.25, isError = false } = {},
): RunQuery & { calls: Options[] } {
  const calls: Options[] = [];
  const query: RunQuery = ({ prompt, options }) => {
    calls.push(options);
    const signal = options.abortController!.signal;
    async function* run(): AsyncGenerator<SDKMessage> {
      yield {
        type: 'system',
        subtype: 'init',
        apiKeySource: 'oauth',
        claude_code_version: '9.9.9',
        session_id: sessionId,
      } as unknown as SDKMessage;
      let total = 0;
      for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
        const text = message.message.content as string;
        for await (const out of turn(text, options)) {
          if (signal.aborted) throw new Error('aborted');
          yield out;
        }
        if (signal.aborted) throw new Error('aborted');
        total += cost;
        yield {
          ...result(message.uuid!, total, sessionId),
          is_error: isError,
        } as SDKMessage;
      }
    }
    return run();
  };
  return Object.assign(query, { calls });
}

function assistant(...content: unknown[]): SDKMessage {
  return {
    type: 'assistant',
    message: { content },
    parent_tool_use_id: null,
    session_id: 'session-1',
  } as unknown as SDKMessage;
}

function toolResult(id: string, text: string): SDKMessage {
  return {
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: text }],
    },
    parent_tool_use_id: null,
    session_id: 'session-1',
  } as unknown as SDKMessage;
}

function result(uuid: string, total: number, sessionId: string): SDKMessage {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'All done.',
    num_turns: 2,
    total_cost_usd: total,
    user_message_uuids: [uuid],
    session_id: sessionId,
  } as unknown as SDKMessage;
}

/** Resolves when `check` holds after a change, or at once if it does. */
function until(runs: AgentRuns, check: () => boolean): Promise<void> {
  if (check()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = runs.onChange(() => {
      if (!check()) return;
      stop();
      resolve();
    });
  });
}

function settled(runs: AgentRuns, id: string): Promise<AgentRun> {
  return until(runs, () => {
    const status = runs.get(id).status;
    return status !== 'running' && status !== 'waiting';
  }).then(() => runs.get(id));
}

const kinds = (events: RunEvent[]) => events.map((event) => event.kind);

let dir: string;
let folder: string;
let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let projects: ProjectStore;
let projectId: string;
let tracker: Runs;
let service: AgentRuns | undefined;

function create(
  query: RunQuery,
  extra: {
    claudePath?: string;
    findClaudePath?: () => Promise<string | undefined>;
  } = {},
) {
  service = new AgentRuns({
    db: database.db,
    projects,
    tasks,
    tracker,
    query,
    findClaudePath: () => Promise.resolve('/found/claude'),
    env: claudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'sk-secret' }),
    ...extra,
  });
  return service;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-runs-'));
  folder = join(dir, 'game');
  mkdirSync(folder);
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  projectId = projects.create('Game', '', [folder]).id;
  tracker = new Runs({ quietMs: 0 });
});

afterEach(async () => {
  await service?.close();
  service = undefined;
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('claudeEnv', () => {
  it('drops API keys and cloud settings so the subscription is used', () => {
    const env = claudeEnv(
      {
        PATH: '/bin',
        HOME: '/home/t',
        ANTHROPIC_API_KEY: 'sk-1',
        ANTHROPIC_AUTH_TOKEN: 'tok',
        ANTHROPIC_BASE_URL: 'https://proxy',
        CLAUDE_CODE_USE_BEDROCK: '1',
        CLAUDE_CODE_USE_VERTEX: '1',
        CLAUDE_CODE_USE_FOUNDRY: '1',
        ELECTRON_RUN_AS_NODE: '1',
        ARIADNE_DATA_DIR: '/data',
        CLAUDE_CODE_OAUTH_TOKEN: 'subscription',
      },
      '1.2.3',
    );
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/home/t',
      CLAUDE_CODE_OAUTH_TOKEN: 'subscription',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'ariadne/1.2.3',
    });
  });
});

describe('runTitle', () => {
  it('takes the first line that has text, shortened', () => {
    expect(runTitle('\n  Fix the jump\nthen test')).toBe('Fix the jump');
    expect(runTitle('a b')).toBe('a');
    expect(runTitle('x'.repeat(200))).toHaveLength(121);
  });
});

describe('AgentRuns', () => {
  it('runs Claude Code in the folder and stores what it did', async () => {
    const claude = fakeClaude(function* () {
      yield assistant(
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'Writing it.' },
        {
          type: 'tool_use',
          id: 'tu1',
          name: 'Write',
          input: { file_path: join(folder, 'src', 'jump.ts'), content: 'x' },
        },
      );
      yield toolResult('tu1', 'File created');
      yield assistant({
        type: 'tool_use',
        id: 'tu2',
        name: 'Edit',
        input: { file_path: join(dir, 'outside.txt') },
      });
    });
    const runs = create(claude, { claudePath: '/usr/local/bin/claude' });
    const changes: RunChange[] = [];
    runs.onChange((change) => changes.push(change));

    const started = await runs.start({
      projectId,
      prompt: 'Make the player jump\nwith a test',
      permissionMode: 'acceptEdits',
    });
    expect(started).toMatchObject({
      projectId,
      folder,
      title: 'Make the player jump',
      status: 'running',
      permissionMode: 'acceptEdits',
    });
    expect(tracker.active).toBe(true);

    const run = await settled(runs, started.id);
    expect(run).toMatchObject({
      status: 'done',
      sessionId: 'session-1',
      costUsd: 0.25,
      error: null,
      pending: [],
    });
    expect(run.endedAt).not.toBeNull();
    expect(tracker.active).toBe(false);

    const options = claude.calls[0]!;
    expect(options).toMatchObject({
      cwd: folder,
      permissionMode: 'acceptEdits',
      settingSources: ['user', 'project', 'local'],
      pathToClaudeCodeExecutable: '/usr/local/bin/claude',
    });
    expect(options.resume).toBeUndefined();
    expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY');

    const { events, files, more } = runs.read(started.id);
    expect(more).toBe(false);
    expect(kinds(events)).toEqual([
      'user',
      'note',
      'text',
      'tool',
      'toolResult',
      'tool',
      'result',
    ]);
    expect(events[3]).toMatchObject({ kind: 'tool', name: 'Write' });
    expect(events[4]).toMatchObject({
      kind: 'toolResult',
      toolUseId: 'tu1',
      text: 'File created',
      isError: false,
    });
    expect(files.map(({ path, change }) => ({ path, change }))).toEqual([
      { path: join(dir, 'outside.txt'), change: 'edited' },
      { path: join('src', 'jump.ts'), change: 'written' },
    ]);

    // Listeners heard every event, in order, and the end of the run.
    const heard = changes.flatMap((change) =>
      change.kind === 'events' ? change.events : [],
    );
    expect(heard).toEqual(events);
    expect(changes.at(-1)).toMatchObject({
      kind: 'run',
      run: { status: 'done' },
    });
  });

  it('reads events a page at a time', async () => {
    const runs = create(
      fakeClaude(function* () {
        for (let i = 0; i < 600; i++)
          yield assistant({ type: 'text', text: `line ${i}` });
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Count',
      permissionMode: 'plan',
    });
    await settled(runs, id);

    const first = runs.read(id);
    expect(first.events).toHaveLength(500);
    expect(first.more).toBe(true);
    const rest = runs.read(id, first.events.at(-1)!.id);
    expect(rest.more).toBe(false);
    expect(rest.events[0]!.id).toBeGreaterThan(first.events.at(-1)!.id);
    expect(first.events.length + rest.events.length).toBe(1 + 1 + 600 + 1);
  });

  it('keeps a file the run wrote as written after it edits it', async () => {
    const path = join(folder, 'a.ts');
    const runs = create(
      fakeClaude(function* () {
        yield assistant(
          {
            type: 'tool_use',
            id: '1',
            name: 'Write',
            input: { file_path: path },
          },
          {
            type: 'tool_use',
            id: '2',
            name: 'Edit',
            input: { file_path: path },
          },
          {
            type: 'tool_use',
            id: '3',
            name: 'NotebookEdit',
            input: { notebook_path: 'b.ipynb' },
          },
        );
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Go',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    expect(
      runs.read(id).files.map(({ path, change }) => [path, change]),
    ).toEqual([
      ['a.ts', 'written'],
      ['b.ipynb', 'edited'],
    ]);
  });

  it('resumes the session with a reply once a turn is done', async () => {
    const seen: string[] = [];
    const claude = fakeClaude(function* (text) {
      seen.push(text);
      yield assistant({ type: 'text', text: `Did: ${text}` });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'First',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);

    const replied = await runs.reply(id, 'Second');
    expect(replied.status).toBe('running');
    const run = await settled(runs, id);
    expect(run.status).toBe('done');
    expect(seen).toEqual(['First', 'Second']);
    expect(claude.calls[1]!.resume).toBe('session-1');
    // Each Claude Code process counts its own cost; the run adds them up.
    expect(run.costUsd).toBe(0.5);
    expect(
      runs
        .read(id)
        .events.filter((event) => event.kind === 'user')
        .map((event) => (event.kind === 'user' ? event.text : '')),
    ).toEqual(['First', 'Second']);
  });

  it('asks for permission and goes on once the user answers', async () => {
    const answers: unknown[] = [];
    const claude = fakeClaude(async function* (_text, options) {
      const signal = new AbortController().signal;
      answers.push(
        await options.canUseTool!('Bash', { command: 'npm test' }, {
          signal,
        } as Parameters<NonNullable<Options['canUseTool']>>[2]),
      );
      answers.push(
        await options.canUseTool!('Bash', { command: 'rm -rf /' }, {
          signal,
        } as Parameters<NonNullable<Options['canUseTool']>>[2]),
      );
      yield assistant({ type: 'text', text: 'Tests pass.' });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'Test it',
      permissionMode: 'ask',
    });
    expect(claude.calls[0]!.permissionMode).toBe('default');

    await until(runs, () => runs.get(id).status === 'waiting');
    const first = runs.get(id).pending;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      tool: 'Bash',
      input: '{"command":"npm test"}',
    });
    expect(runs.answer(id, first[0]!.requestId, true)).toBe(true);
    expect(runs.answer(id, first[0]!.requestId, true)).toBe(false);

    await until(
      runs,
      () =>
        runs.get(id).pending.length === 1 &&
        runs.get(id).pending[0]!.requestId !== first[0]!.requestId,
    );
    const second = runs.get(id).pending[0]!;
    runs.answer(id, second.requestId, false, 'Never do that');

    const run = await settled(runs, id);
    expect(run.status).toBe('done');
    expect(answers).toEqual([
      { behavior: 'allow', updatedInput: { command: 'npm test' } },
      { behavior: 'deny', message: 'Never do that' },
    ]);
    const permissions = runs
      .read(id)
      .events.filter((event) => event.kind === 'permission')
      .map((event) => (event.kind === 'permission' ? event.answer : ''));
    expect(permissions).toEqual(['asked', 'allowed', 'asked', 'denied']);
  });

  it('declines a pending request when the user replies instead', async () => {
    const seen: string[] = [];
    let answer: unknown;
    const claude = fakeClaude(async function* (text, options) {
      seen.push(text);
      if (text === 'Deploy') {
        answer = await options.canUseTool!('Bash', { command: 'deploy' }, {
          signal: new AbortController().signal,
        } as Parameters<NonNullable<Options['canUseTool']>>[2]);
      }
      yield assistant({ type: 'text', text: `ok ${text}` });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'Deploy',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');

    await runs.reply(id, 'Run the tests first');
    const run = await settled(runs, id);
    expect(run.status).toBe('done');
    expect(answer).toMatchObject({ behavior: 'deny' });
    // The reply went to the same Claude Code process, not a resumed one.
    expect(claude.calls).toHaveLength(1);
    expect(seen).toEqual(['Deploy', 'Run the tests first']);
  });

  it('stops a working run, and a stopped run can be resumed', async () => {
    let started: () => void = () => {};
    const working = new Promise<void>((resolve) => (started = resolve));
    const claude = fakeClaude(async function* (text, options) {
      if (text === 'Forever') {
        started();
        // Like Claude Code, it only ends when the run aborts it.
        const signal = options.abortController!.signal;
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        );
      }
      yield assistant({ type: 'text', text });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'Forever',
      permissionMode: 'acceptEdits',
    });
    await working;

    const stopped = await runs.stop(id);
    expect(stopped.status).toBe('stopped');
    expect(claude.calls[0]!.abortController!.signal.aborted).toBe(true);
    expect(tracker.active).toBe(false);
    expect(kinds(runs.read(id).events).at(-1)).toBe('note');

    // Stopping a run that is not working changes nothing.
    expect((await runs.stop(id)).status).toBe('stopped');

    await runs.reply(id, 'Shorter');
    expect((await settled(runs, id)).status).toBe('done');
    expect(claude.calls[1]!.resume).toBe('session-1');
  });

  it('fails with words about signing in when Claude Code is not signed in', async () => {
    const runs = create(
      fakeClaude(
        function* () {
          yield {
            ...assistant({ type: 'text', text: 'Not logged in' }),
            error: 'authentication_failed',
          } as SDKMessage;
        },
        { isError: true },
      ),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('claude auth login');
  });

  it('ends a run at once when Claude Code would sign in with an API key', async () => {
    let turns = 0;
    const runs = create(({ options }) => {
      async function* run(): AsyncGenerator<SDKMessage> {
        yield {
          type: 'system',
          subtype: 'init',
          apiKeySource: 'apiKeyHelper',
          claude_code_version: '1',
          session_id: 's',
        } as unknown as SDKMessage;
        const signal = options.abortController!.signal;
        if (!signal.aborted)
          await new Promise((resolve) =>
            signal.addEventListener('abort', resolve),
          );
        turns++;
        throw new Error('aborted');
      }
      return run();
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('not your Claude subscription');
    expect(turns).toBe(1);
  });

  it('fails when Claude Code cannot start', async () => {
    const runs = create(() => {
      async function* run(): AsyncGenerator<SDKMessage> {
        yield* [];
        throw new Error('spawn claude ENOENT');
      }
      return run();
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toBe('Claude Code stopped: spawn claude ENOENT');
  });

  it('says how to install Claude Code when none is found, and finds it later', async () => {
    const installed: { path?: string } = {};
    const claude = fakeClaude(() => [assistant({ type: 'text', text: 'Hi' })]);
    const runs = create(claude, {
      findClaudePath: () => Promise.resolve(installed.path),
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toBe(NO_CLAUDE_TEXT);
    expect(claude.calls).toHaveLength(0);
    expect(tracker.active).toBe(false);

    // Installed while Ariadne was open: the next reply finds it.
    installed.path = '/home/me/.local/bin/claude';
    await runs.reply(id, 'Try again');
    expect(await settled(runs, id)).toMatchObject({ status: 'done' });
    expect(claude.calls[0]!.pathToClaudeCodeExecutable).toBe(installed.path);
  });

  it('finishes well after an error Claude Code recovered from', async () => {
    let first = true;
    const runs = create(
      fakeClaude(function* () {
        if (first) {
          first = false;
          yield {
            ...assistant({ type: 'text', text: 'Overloaded' }),
            error: 'overloaded',
          } as SDKMessage;
        }
        yield assistant({ type: 'text', text: 'Done after a retry' });
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).status).toBe('done');
  });

  it('sends a reply into the turn that is still working', async () => {
    let started: () => void = () => {};
    const working = new Promise<void>((resolve) => (started = resolve));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const seen: string[] = [];
    const claude = fakeClaude(async function* (text) {
      seen.push(text);
      if (text === 'First') {
        started();
        await gate;
      }
      yield assistant({ type: 'text', text });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'First',
      permissionMode: 'acceptEdits',
    });
    await working;
    await runs.reply(id, 'Also this');
    release();
    const run = await settled(runs, id);
    expect(run.status).toBe('done');
    // One Claude Code process answered both, then exited.
    expect(claude.calls).toHaveLength(1);
    expect(seen).toEqual(['First', 'Also this']);
    expect(
      kinds(runs.read(id).events).filter((kind) => kind === 'result'),
    ).toHaveLength(2);
  });

  it('does not resume in a folder that was unlinked', async () => {
    const runs = create(fakeClaude(() => []));
    const { id } = await runs.start({
      projectId,
      prompt: 'Hi',
      permissionMode: 'plan',
    });
    await settled(runs, id);
    const other = join(dir, 'other');
    mkdirSync(other);
    projects.addFolder(projectId, other);
    projects.removeFolder(projectId, folder);
    await expect(runs.reply(id, 'Again')).rejects.toThrow('no longer linked');
    expect(runs.get(id).status).toBe('done');
  });

  it('declines pending requests and interrupts when the host shuts down', async () => {
    let answer: unknown;
    const claude = fakeClaude(async function* (_text, options) {
      answer = await options.canUseTool!('Bash', { command: 'ls' }, {
        signal: new AbortController().signal,
      } as Parameters<NonNullable<Options['canUseTool']>>[2]);
      yield assistant({ type: 'text', text: 'never' });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'Look',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');
    await runs.close();
    expect(runs.get(id)).toMatchObject({ status: 'interrupted', pending: [] });
    expect(answer).toMatchObject({ behavior: 'deny' });
    expect(tracker.active).toBe(false);
  });

  it('refuses a run that was still being set up when shutdown began', async () => {
    const runs = create(fakeClaude(() => []));
    const starting = runs.start({
      projectId,
      prompt: 'Late',
      permissionMode: 'plan',
    });
    await runs.close();
    await expect(starting).rejects.toThrow('shutting down');
    expect(runs.list()).toEqual([]);
  });

  it('marks runs a stopped host left working as interrupted, and resumes them', async () => {
    const now = new Date().toISOString();
    database.db
      .insert(agentRuns)
      .values({
        id: '00000000-0000-4000-8000-000000000001',
        projectId,
        folder,
        title: 'Old',
        permissionMode: 'acceptEdits',
        status: 'waiting',
        sessionId: 'old-session',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const claude = fakeClaude(function* () {
      yield assistant({ type: 'text', text: 'Back.' });
    });
    const runs = create(claude);
    const id = '00000000-0000-4000-8000-000000000001';
    expect(runs.get(id).status).toBe('interrupted');
    expect(kinds(runs.read(id).events)).toEqual(['note']);

    await runs.reply(id, 'Go on');
    expect((await settled(runs, id)).status).toBe('done');
    expect(claude.calls[0]!.resume).toBe('old-session');
  });

  it('interrupts working runs when the host shuts down', async () => {
    // A Claude Code that never answers, not even to an abort.
    const claude = fakeClaude(() => ({
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
    }));
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'Long',
      permissionMode: 'acceptEdits',
    });
    await until(runs, () => runs.get(id).sessionId !== null);
    await runs.close();
    expect(runs.get(id).status).toBe('interrupted');
    await expect(
      runs.start({ projectId, prompt: 'x', permissionMode: 'plan' }),
    ).rejects.toThrow(RunError);
  });

  it('only runs in folders linked to the project', async () => {
    const runs = create(fakeClaude(() => []));
    const other = mkdtempSync(join(tmpdir(), 'ariadne-other-'));
    try {
      await expect(
        runs.start({
          projectId,
          folder: other,
          prompt: 'x',
          permissionMode: 'plan',
        }),
      ).rejects.toThrow('not linked');
      await expect(
        runs.start({
          projectId,
          folder: 'relative/path',
          prompt: 'x',
          permissionMode: 'plan',
        }),
      ).rejects.toThrow();

      const sub = join(folder, 'tools');
      mkdirSync(sub);
      const inSub = await runs.start({
        projectId,
        folder: sub,
        prompt: 'x',
        permissionMode: 'plan',
      });
      expect(inSub.folder).toBe(sub);
      await settled(runs, inSub.id);

      projects.addFolder(projectId, other);
      await expect(
        runs.start({ projectId, prompt: 'x', permissionMode: 'plan' }),
      ).rejects.toThrow("Pick one of the project's folders");

      const empty = projects.create('Empty', '', []).id;
      await expect(
        runs.start({ projectId: empty, prompt: 'x', permissionMode: 'plan' }),
      ).rejects.toThrow('Link a folder');

      rmSync(other, { recursive: true });
      await expect(
        runs.start({
          projectId,
          folder: other,
          prompt: 'x',
          permissionMode: 'plan',
        }),
      ).rejects.toThrow('is not there');
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('links a run to its task and lists runs by project and task', async () => {
    const runs = create(fakeClaude(() => []));
    const task = tasks.create('Jump', 'todo');
    const first = await runs.start({
      projectId,
      taskId: task.id,
      prompt: 'For the task',
      permissionMode: 'plan',
    });
    await settled(runs, first.id);
    const second = await runs.start({
      projectId,
      prompt: 'Not for it',
      permissionMode: 'plan',
    });
    await settled(runs, second.id);

    expect(runs.list({ taskId: task.id }).map((run) => run.id)).toEqual([
      first.id,
    ]);
    expect(runs.list({ projectId })).toHaveLength(2);
    await expect(
      runs.start({
        projectId,
        taskId: '00000000-0000-4000-8000-000000000009',
        prompt: 'x',
        permissionMode: 'plan',
      }),
    ).rejects.toThrow();

    // A task in another project keeps its runs with it.
    const elsewhere = projects.create('Other', '', [folder]).id;
    const theirs = tasks.create('Theirs', 'todo', undefined, {
      projectId: elsewhere,
    });
    await expect(
      runs.start({
        projectId,
        taskId: theirs.id,
        prompt: 'x',
        permissionMode: 'plan',
      }),
    ).rejects.toThrow('another project');

    // Deleting the task keeps its runs, unlinked.
    tasks.delete(task.id);
    expect(runs.get(first.id).taskId).toBeNull();
    expect(() => runs.get('00000000-0000-4000-8000-000000000009')).toThrow(
      RunError,
    );
  });
});
