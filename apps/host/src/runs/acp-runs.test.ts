import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { GEMINI_CLI } from '../acp/acp-agents.ts';
import {
  fakeAcp,
  says,
  shell,
  type AcpPrompt,
  type FakeAcpOptions,
} from './acp-stand-in.ts';
import {
  create,
  dir,
  fakeClaude,
  folder,
  kinds,
  projectId,
  settled,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const noClaude = fakeClaude(() => []);

let home: string;

/** Gemini CLI's user settings, signed in as `selectedType`. */
function signedIn(selectedType: string | undefined): void {
  mkdirSync(join(home, '.gemini'), { recursive: true });
  writeFileSync(
    join(home, '.gemini', 'settings.json'),
    selectedType === undefined
      ? '{}'
      : `{\n  // Chosen in Gemini CLI's /auth\n  "security": { "auth": { "selectedType": "${selectedType}" } }\n}`,
  );
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), '{"x":1}');
}

beforeEach(() => {
  home = join(dir, 'home');
  signedIn('oauth-personal');
});

function withAgent(prompt: AcpPrompt, options: FakeAcpOptions = {}) {
  const agent = fakeAcp(prompt, options);
  const runs = create(noClaude, {
    acp: { find: agent.find, spawn: agent.spawn, home },
  });
  return { agent, runs };
}

/** Waits until the stand-in got `count` prompts. */
async function prompted(agent: ReturnType<typeof fakeAcp>, count: number) {
  while (agent.sent('session/prompt').length < count)
    await new Promise((resolve) => setImmediate(resolve));
}

const start = (
  runs: ReturnType<typeof create>,
  extra: {
    prompt?: string;
    permissionMode?: 'ask' | 'acceptEdits' | 'plan';
  } = {},
) =>
  runs.start({
    projectId,
    prompt: extra.prompt ?? 'Fix the jump',
    harness: 'gemini',
    permissionMode: extra.permissionMode ?? 'ask',
  });

/** What Gemini CLI 0.73's `session/new` lists in `models`. */
const GEMINI_MODELS = [
  { modelId: 'auto-gemini-3', name: 'Auto (Gemini 3)', description: 'Picks' },
  { modelId: 'gemini-3-pro-preview' },
];

describe('ACP runs', () => {
  it('lists the models Gemini CLI names, and switches with session/set_model', async () => {
    const { agent, runs } = withAgent(
      (_text, tools) => {
        says(tools, 'Fixed.', 'm1');
      },
      { models: GEMINI_MODELS, setModel: 'auto-gemini-3' },
    );
    expect(await runs.models('gemini')).toEqual([
      { id: 'auto-gemini-3', label: 'Auto (Gemini 3)' },
      { id: 'gemini-3-pro-preview', label: 'gemini-3-pro-preview' },
    ]);
    expect(agent.sent('session/prompt')).toEqual([]);
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      model: 'gemini-3-pro-preview',
      permissionMode: 'ask',
    });
    expect((await settled(runs, run.id)).status).toBe('done');
    expect(agent.sent('session/set_model').map((r) => r.params)).toEqual([
      { sessionId: 'session-2', modelId: 'gemini-3-pro-preview' },
    ]);
    expect(agent.sent('session/set_config_option')).toEqual([]);
    expect(runs.read(run.id).events[1]).toMatchObject({
      text: expect.stringContaining('started with gemini-3-pro-preview'),
    });
  });

  it('ends a run on a model the session no longer lists, rather than another', async () => {
    const { agent, runs } = withAgent(() => {}, {
      models: GEMINI_MODELS,
      setModel: 'auto-gemini-3',
    });
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      model: 'gemini-1-gone',
      permissionMode: 'ask',
    });
    const ended = await settled(runs, run.id);
    expect(ended.status).toBe('failed');
    expect(ended.error).toBe(
      'Gemini CLI could not switch to gemini-1-gone: it no longer offers that model. Start a new run with another model.',
    );
    expect(agent.sent('session/set_model')).toEqual([]);
    expect(agent.sent('session/prompt')).toEqual([]);
  });

  it('lists no models when an older Gemini CLI names none, and keeps its default', async () => {
    const { agent, runs } = withAgent(() => {});
    expect(await runs.models('gemini')).toEqual([]);
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      permissionMode: 'ask',
    });
    expect((await settled(runs, run.id)).status).toBe('done');
    expect(agent.sent('session/set_model')).toEqual([]);
  });

  it('works in the folder on the Google sign-in and records what the agent did', async () => {
    const { agent, runs } = withAgent((_text, tools) => {
      says(tools, 'Looking at the jump.', 'm1');
      tools.update({
        sessionUpdate: 'tool_call',
        toolCallId: 'edit-1',
        title: 'Write src/jump.ts',
        kind: 'edit',
        status: 'in_progress',
        locations: [{ path: `${folder}/src/jump.ts` }],
      });
      tools.update({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'edit-1',
        status: 'completed',
        content: [
          {
            type: 'diff',
            path: `${folder}/src/jump.ts`,
            oldText: null,
            newText: 'jump()',
          },
        ],
      });
      says(tools, 'Fixed the jump.', 'm2');
    });
    const run = await start(runs);
    expect(run.harness).toBe('gemini');
    const done = await settled(runs, run.id);
    expect(done).toMatchObject({
      status: 'done',
      sessionId: 'session-1',
      costUsd: null,
      error: null,
    });
    const read = runs.read(run.id);
    expect(kinds(read.events)).toEqual([
      'user',
      'note',
      'text',
      'tool',
      'toolResult',
      'text',
      'result',
    ]);
    expect(read.events[1]).toMatchObject({
      text: 'Gemini CLI 0.40.0 started.',
    });
    expect(read.events[2]).toMatchObject({ text: 'Looking at the jump.' });
    expect(read.events[3]).toMatchObject({ name: 'Edit' });
    expect(JSON.parse((read.events[3] as { input: string }).input)).toEqual({
      file_path: 'src/jump.ts',
      title: 'Write src/jump.ts',
    });
    expect(read.events[6]).toMatchObject({
      text: 'Fixed the jump.',
      isError: false,
    });
    expect(read.files).toMatchObject([
      { path: 'src/jump.ts', change: 'written' },
    ]);
    expect(agent.started[0]?.program).toEqual({
      command: '/found/node',
      args: ['g.js', '--acp'],
    });
    expect(agent.sent('initialize')[0]?.params).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
    });
    expect(agent.sent('session/new')[0]?.params).toEqual({
      cwd: folder,
      mcpServers: [],
    });
    expect(agent.sent('session/prompt')[0]?.params).toEqual({
      sessionId: 'session-1',
      prompt: [{ type: 'text', text: 'Fix the jump' }],
    });
    // Ariadne never picks a sign-in for the agent.
    expect(agent.sent('authenticate')).toEqual([]);
  });

  it('keeps API keys out of the agent’s environment', async () => {
    process.env['GEMINI_API_KEY'] = 'secret';
    try {
      const { agent, runs } = withAgent(() => {});
      await settled(runs, (await start(runs)).id);
      expect(agent.started[0]?.env['GEMINI_API_KEY']).toBeUndefined();
      expect(agent.started[0]?.env['GEMINI_CLI_NO_RELAUNCH']).toBe('true');
    } finally {
      delete process.env['GEMINI_API_KEY'];
    }
  });

  it('asks the user before a command and passes on the answer', async () => {
    const answers: unknown[] = [];
    const { runs } = withAgent(async (_text, tools) => {
      answers.push(await shell(tools, 'pnpm test', 'ok'));
      answers.push(await shell(tools, 'rm -rf build', ''));
    });
    const { id } = await start(runs);
    await until(runs, () => runs.get(id).pending.length === 1);
    const first = runs.get(id);
    expect(first.status).toBe('waiting');
    expect(first.pending[0]).toMatchObject({ tool: 'Shell' });
    expect(JSON.parse(first.pending[0]!.input)).toMatchObject({
      command: 'pnpm test',
    });
    runs.answer(id, first.pending[0]!.requestId, true);
    await until(
      runs,
      () =>
        runs.get(id).pending.length === 1 &&
        runs.get(id).pending[0]!.requestId !== first.pending[0]!.requestId,
    );
    runs.answer(id, runs.get(id).pending[0]!.requestId, false, 'Not that');
    expect((await settled(runs, id)).status).toBe('done');
    // Only once: an answer never changes the agent's own settings.
    expect(answers).toEqual([
      { outcome: { outcome: 'selected', optionId: 'proceed_once' } },
      { outcome: { outcome: 'selected', optionId: 'cancel' } },
    ]);
    const results = runs
      .read(id)
      .events.filter((event) => event.kind === 'toolResult');
    expect(results).toMatchObject([
      { text: 'ok', isError: false },
      { text: 'Declined.', isError: true },
    ]);
  });

  it('refuses an API key sign-in before the agent starts', async () => {
    signedIn('gemini-api-key');
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('API key');
    expect(agent.started).toEqual([]);
  });

  it('refuses an API key the project’s own settings choose', async () => {
    mkdirSync(join(folder, '.gemini'));
    writeFileSync(
      join(folder, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"vertex-ai"}}}',
    );
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('vertex-ai');
    expect(agent.started).toEqual([]);
  });

  it('says how to sign in when Gemini CLI has no sign-in', async () => {
    signedIn(undefined);
    const { runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('Sign in with Google');
  });

  it('says how to sign in when no Google login is saved', async () => {
    rmSync(join(home, '.gemini', 'oauth_creds.json'));
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('no saved Google login');
    expect(agent.started).toEqual([]);
  });

  it('says how to sign in when the agent answers that it needs one', async () => {
    const { agent, runs } = withAgent(() => {}, { authRequired: true });
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({ status: 'failed' });
    expect(run.error).toContain('Gemini CLI is not signed in');
    expect(agent.sent('authenticate')).toEqual([]);
  });

  it('ends a run whose agent does not start, which may wait for a sign-in', async () => {
    const agent = fakeAcp(() => {}, { silent: true });
    const runs = create(noClaude, {
      acp: { find: agent.find, spawn: agent.spawn, home, openTimeoutMs: 20 },
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('may be waiting for you to sign in');
    expect(agent.killed).toBe(1);
  });

  it('says how to install the agent when there is none', async () => {
    const runs = create(noClaude, {
      acp: { find: () => Promise.resolve(undefined), home },
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({
      status: 'failed',
      error: GEMINI_CLI.notInstalled,
    });
  });

  it('refuses an agent that speaks another version of the protocol', async () => {
    const { runs } = withAgent(() => {}, { protocolVersion: 2 });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('version of the Agent Client Protocol');
  });

  it('resumes the session with a reply once the run is done', async () => {
    const { agent, runs } = withAgent((text, tools) =>
      says(tools, `Did ${text}`),
    );
    const { id } = await start(runs);
    await settled(runs, id);
    await runs.reply(id, 'the rest');
    const run = await settled(runs, id);
    expect(run).toMatchObject({ status: 'done', sessionId: 'session-1' });
    expect(agent.sent('session/resume')[0]?.params).toEqual({
      sessionId: 'session-1',
      cwd: folder,
      mcpServers: [],
    });
    expect(agent.sent('session/new')).toHaveLength(1);
    const texts = runs
      .read(id)
      .events.filter((event) => event.kind === 'text')
      .map((event) => (event as { text: string }).text);
    expect(texts).toEqual(['Did Fix the jump', 'Did the rest']);
  });

  it('loads the session without recording its history again', async () => {
    const { agent, runs } = withAgent(
      (text, tools) => says(tools, `Did ${text}`),
      { resume: 'load' },
    );
    const { id } = await start(runs);
    await settled(runs, id);
    await runs.reply(id, 'the rest');
    await settled(runs, id);
    expect(agent.sent('session/load')).toHaveLength(1);
    const texts = runs
      .read(id)
      .events.filter((event) => event.kind === 'text')
      .map((event) => (event as { text: string }).text);
    expect(texts).toEqual(['Did Fix the jump', 'Did the rest']);
  });

  it('starts a new session, and says so, when the agent cannot resume', async () => {
    const { agent, runs } = withAgent(() => {}, { resume: 'none' });
    const { id } = await start(runs);
    await settled(runs, id);
    await runs.reply(id, 'the rest');
    const run = await settled(runs, id);
    expect(run.sessionId).toBe('session-2');
    expect(agent.sent('session/new')).toHaveLength(2);
    expect(
      runs
        .read(id)
        .events.some(
          (event) =>
            event.kind === 'note' && event.text.includes('could not resume'),
        ),
    ).toBe(true);
  });

  it('gives a reply sent while the agent works its own turn after this one', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { agent, runs } = withAgent(async (text, tools) => {
      if (text === 'Fix the jump') await held;
      says(tools, `Did ${text}`);
    });
    const { id } = await start(runs);
    await prompted(agent, 1);
    expect(await runs.reply(id, 'and the fall')).toBeDefined();
    release();
    await prompted(agent, 2);
    expect((await settled(runs, id)).status).toBe('done');
    expect(
      agent.sent('session/prompt').map((request) => request.params['prompt']),
    ).toEqual([
      [{ type: 'text', text: 'Fix the jump' }],
      [{ type: 'text', text: 'and the fall' }],
    ]);
  });

  it('cancels the prompt and ends the agent when the user stops the run', async () => {
    const { agent, runs } = withAgent(async (_text, tools) => {
      await tools.cancelled;
    });
    const { id } = await start(runs);
    await prompted(agent, 1);
    await runs.stop(id);
    expect((await settled(runs, id)).status).toBe('stopped');
    // No turn ended: the agent's exit after the stop is not an error.
    expect(kinds(runs.read(id).events)).toEqual(['user', 'note', 'note']);
    expect(agent.sent('session/cancel')).toHaveLength(1);
    expect(agent.killed).toBe(1);
  });

  it('sets the agent’s own mode for edits and still asks before commands', async () => {
    const { agent, runs } = withAgent(
      async (_text, tools) => {
        await shell(tools, 'pnpm test', 'ok');
      },
      { modes: ['default', 'autoEdit', 'yolo'] },
    );
    const { id } = await start(runs, { permissionMode: 'acceptEdits' });
    await until(runs, () => runs.get(id).pending.length === 1);
    expect(agent.sent('session/set_mode')[0]?.params).toEqual({
      sessionId: 'session-1',
      modeId: 'autoEdit',
    });
    runs.answer(id, runs.get(id).pending[0]!.requestId, true);
    expect((await settled(runs, id)).status).toBe('done');
  });

  it('allows edits inside the folder in accept-edits mode without asking', async () => {
    const answers: unknown[] = [];
    const { runs } = withAgent(async (_text, tools) => {
      for (const path of [`${folder}/a.ts`, '/etc/hosts'])
        answers.push(
          await tools.ask({
            toolCallId: path,
            title: `Edit ${path}`,
            kind: 'edit',
            locations: [{ path }],
          }),
        );
    });
    const { id } = await start(runs, { permissionMode: 'acceptEdits' });
    // Only the edit outside the folder asks.
    await until(runs, () => runs.get(id).pending.length === 1);
    expect(JSON.parse(runs.get(id).pending[0]!.input)).toMatchObject({
      file_path: '/etc/hosts',
    });
    runs.answer(id, runs.get(id).pending[0]!.requestId, false);
    await settled(runs, id);
    expect(answers).toEqual([
      { outcome: { outcome: 'selected', optionId: 'proceed_once' } },
      { outcome: { outcome: 'selected', optionId: 'cancel' } },
    ]);
  });

  it('only reads and plans in plan mode', async () => {
    const answers: unknown[] = [];
    const { agent, runs } = withAgent(async (_text, tools) => {
      answers.push(await shell(tools, 'rm -rf build', ''));
    });
    const { id } = await start(runs, { permissionMode: 'plan' });
    expect((await settled(runs, id)).status).toBe('done');
    expect(answers).toEqual([
      { outcome: { outcome: 'selected', optionId: 'cancel' } },
    ]);
    const prompt = agent.sent('session/prompt')[0]?.params['prompt'] as {
      text: string;
    }[];
    expect(prompt[0]?.text).toContain('Only read and plan');
    expect(prompt[1]?.text).toBe('Fix the jump');
  });

  it('falls back to a mode that asks when the agent refuses the run’s mode', async () => {
    const { agent, runs } = withAgent(() => {}, {
      modes: ['default', 'autoEdit', 'yolo'],
      currentMode: 'yolo',
      refusedModes: ['autoEdit'],
    });
    const { id } = await start(runs, { permissionMode: 'acceptEdits' });
    expect((await settled(runs, id)).status).toBe('done');
    expect(
      agent.sent('session/set_mode').map((request) => request.params['modeId']),
    ).toEqual(['autoEdit', 'default']);
  });

  it('ends a run whose agent stays in a mode that may never ask', async () => {
    const { agent, runs } = withAgent(() => {}, {
      modes: ['default', 'plan', 'yolo'],
      currentMode: 'yolo',
      refusedModes: ['plan', 'default'],
    });
    const run = await settled(
      runs,
      (await start(runs, { permissionMode: 'plan' })).id,
    );
    expect(run.status).toBe('failed');
    expect(run.error).toContain('yolo mode');
    expect(agent.sent('session/prompt')).toEqual([]);
  });

  it('uses the agent’s own plan mode when it has one', async () => {
    const { agent, runs } = withAgent(() => {}, {
      modes: ['default', 'plan'],
    });
    const { id } = await start(runs, { permissionMode: 'plan' });
    await settled(runs, id);
    expect(agent.sent('session/set_mode')[0]?.params).toMatchObject({
      modeId: 'plan',
    });
    expect(agent.sent('session/prompt')[0]?.params['prompt']).toEqual([
      { type: 'text', text: 'Fix the jump' },
    ]);
  });

  it('declines requests other than permissions, and says so', async () => {
    const answers: unknown[] = [];
    const { runs } = withAgent(async (_text, tools) => {
      answers.push(
        await tools.request('fs/read_text_file', { path: '/etc/passwd' }),
      );
    });
    const { id } = await start(runs);
    expect((await settled(runs, id)).status).toBe('done');
    expect(answers).toMatchObject([{ error: { code: -32601 } }]);
    expect(
      runs
        .read(id)
        .events.some(
          (event) =>
            event.kind === 'note' && event.text.includes('fs/read_text_file'),
        ),
    ).toBe(true);
  });

  it('fails with words for the user when a turn is refused', async () => {
    const { runs } = withAgent(() => 'refusal');
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({
      status: 'failed',
      error: 'Gemini CLI refused to go on with this request.',
    });
  });

  it('fails with what the agent printed when it dies mid-run', async () => {
    const { runs } = withAgent((_text, tools) => {
      tools.crash(1, 'boom\nout of memory');
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('out of memory');
  });
});
