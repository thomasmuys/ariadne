import { describe, expect, it } from 'vitest';
import { NO_CODEX_TEXT } from '../codex/codex-program.ts';
import {
  approvedCommand,
  fakeCodex,
  said,
  type CodexTurn,
  type FakeCodexOptions,
} from './codex-stand-in.ts';
import {
  create,
  fakeClaude,
  folder,
  kinds,
  projectId,
  settled,
  tasks,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const noClaude = fakeClaude(() => []);

/** Waits until the stand-in got its first `turn/start`. */
async function turnStarted(codex: ReturnType<typeof fakeCodex>) {
  while (codex.sent('turn/start').length === 0)
    await new Promise((resolve) => setImmediate(resolve));
}

function withCodex(turn: CodexTurn, options: FakeCodexOptions = {}) {
  const codex = fakeCodex(turn, options);
  const runs = create(noClaude, {
    codex: {
      path: () => Promise.resolve('/found/codex'),
      spawn: codex.spawn,
    },
  });
  return { codex, runs };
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
    harness: 'codex',
    permissionMode: extra.permissionMode ?? 'acceptEdits',
  });

describe('Codex runs', () => {
  it('works in the folder on the ChatGPT sign-in and records what Codex did', async () => {
    const { codex, runs } = withCodex((_text, tools) => {
      tools.notify('item/started', {
        item: {
          type: 'fileChange',
          id: 'patch-1',
          status: 'inProgress',
          changes: [
            {
              path: `${folder}/src/jump.ts`,
              kind: { type: 'add' },
              diff: '+x',
            },
          ],
        },
      });
      tools.notify('item/completed', {
        item: {
          type: 'fileChange',
          id: 'patch-1',
          status: 'completed',
          changes: [
            {
              path: `${folder}/src/jump.ts`,
              kind: { type: 'add' },
              diff: '+x',
            },
          ],
        },
      });
      said(tools, 'msg-1', 'Fixed the jump.');
    });
    const run = await start(runs);
    expect(run.harness).toBe('codex');
    const done = await settled(runs, run.id);
    expect(done).toMatchObject({
      status: 'done',
      sessionId: 'thread-1',
      costUsd: null,
      error: null,
    });
    const read = runs.read(run.id);
    expect(kinds(read.events)).toEqual([
      'user',
      'note',
      'tool',
      'toolResult',
      'text',
      'result',
    ]);
    // The model Codex chose, though the run asked for none.
    expect(read.events[1]).toMatchObject({
      text: 'Codex 0.175.0 started with gpt-6.2-astra.',
    });
    expect(read.events[2]).toMatchObject({ name: 'ApplyPatch' });
    expect(read.events[5]).toMatchObject({
      text: 'Fixed the jump.',
      isError: false,
    });
    expect(read.files).toMatchObject([
      { path: 'src/jump.ts', change: 'written' },
    ]);
    expect(codex.sent('thread/start')[0]?.params).toEqual({
      cwd: folder,
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
    });
    expect(codex.sent('turn/start')[0]?.params).toMatchObject({
      threadId: 'thread-1',
      input: [{ type: 'text', text: 'Fix the jump' }],
    });
  });

  it('asks the user before a command and passes on the answer', async () => {
    const answers: unknown[] = [];
    const { runs } = withCodex(async (_text, tools) => {
      answers.push(await approvedCommand(tools, 'pnpm test', 'ok'));
      answers.push(await approvedCommand(tools, 'rm -rf build', ''));
    });
    const { id } = await start(runs);
    await until(runs, () => runs.get(id).pending.length === 1);
    const first = runs.get(id);
    expect(first.status).toBe('waiting');
    expect(first.pending[0]).toMatchObject({ tool: 'Shell' });
    expect(JSON.parse(first.pending[0]!.input)).toMatchObject({
      command: 'pnpm test',
      reason: 'Runs the tests',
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
    expect(answers).toEqual([{ decision: 'accept' }, { decision: 'decline' }]);
    const results = runs
      .read(id)
      .events.filter((event) => event.kind === 'toolResult');
    expect(results).toMatchObject([
      { text: 'ok', isError: false },
      { text: 'Declined.', isError: true },
    ]);
  });

  it('refuses an API key sign-in before Codex starts any work', async () => {
    const { codex, runs } = withCodex(() => {}, {
      account: { type: 'apiKey' },
    });
    const { id } = await start(runs);
    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('API key');
    expect(codex.sent('thread/start')).toEqual([]);
    expect(codex.killed).toBe(1);
  });

  it('says how to sign in when Codex is not signed in', async () => {
    const { runs } = withCodex(() => {}, { account: null });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('codex login');
  });

  it('says how to install Codex when there is none', async () => {
    const runs = create(noClaude, {
      codex: { path: () => Promise.resolve(undefined) },
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({ status: 'failed', error: NO_CODEX_TEXT });
  });

  it('fails with words for the user when a turn fails', async () => {
    const { runs } = withCodex(() => {}, { status: 'failed' });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('Codex is not signed in');
  });

  it('resumes the thread with a reply once the run is done', async () => {
    const { codex, runs } = withCodex((text, tools) =>
      said(tools, `msg-${text}`, `Did ${text}`),
    );
    const { id } = await start(runs);
    await settled(runs, id);
    await runs.reply(id, 'Now the dash');
    const run = await settled(runs, id);
    expect(run.status).toBe('done');
    expect(codex.processes).toBe(2);
    expect(codex.sent('thread/resume')[0]?.params).toMatchObject({
      threadId: 'thread-1',
      cwd: folder,
    });
    expect(
      runs
        .read(id)
        .events.filter((event) => event.kind === 'text')
        .map((event) => (event.kind === 'text' ? event.text : '')),
    ).toEqual(['Did Fix the jump', 'Did Now the dash']);
  });

  it('gives a reply sent while Codex works its own turn after this one', async () => {
    let release: () => void = () => {};
    const { codex, runs } = withCodex(async (text, tools) => {
      if (text === 'Fix the jump')
        await new Promise<void>((resolve) => (release = resolve));
      said(tools, `msg-${text}`, `Did ${text}`);
    });
    const { id } = await start(runs);
    await turnStarted(codex);
    await runs.reply(id, 'Also the dash');
    expect(runs.get(id).status).toBe('running');
    release();
    await until(
      runs,
      () =>
        runs.read(id).events.filter((e) => e.kind === 'result').length === 2,
    );
    expect((await settled(runs, id)).status).toBe('done');
    expect(codex.processes).toBe(1);
    expect(
      codex.sent('turn/start').map((r) => r.params['input']),
    ).toMatchObject([[{ text: 'Fix the jump' }], [{ text: 'Also the dash' }]]);
  });

  it('stops Codex when the user stops the run', async () => {
    const { codex, runs } = withCodex(() => new Promise<void>(() => {}));
    const { id } = await start(runs);
    await turnStarted(codex);
    const run = await runs.stop(id);
    expect(run.status).toBe('stopped');
    expect(codex.killed).toBeGreaterThan(0);
  });

  it('only reads and plans in plan mode', async () => {
    const { codex, runs } = withCodex(() => {});
    await settled(runs, (await start(runs, { permissionMode: 'plan' })).id);
    expect(codex.sent('thread/start')[0]?.params).toMatchObject({
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: expect.stringContaining('Only read and plan'),
    });
  });

  it('lists the models Codex offers, its default first, once', async () => {
    const { codex, runs } = withCodex(() => {}, {
      models: [
        { model: 'gpt-mini', displayName: 'GPT Mini', isDefault: false },
        { model: 'gpt-big', displayName: 'GPT Big', isDefault: true },
        { model: 'gpt-old', displayName: 'Old', hidden: true },
        { model: 'bad name!', displayName: 'Bad' },
      ],
    });
    const [models] = await Promise.all([
      runs.models('codex'),
      runs.models('codex'),
    ]);
    expect(models).toEqual([
      { id: 'gpt-big', label: 'GPT Big' },
      { id: 'gpt-mini', label: 'GPT Mini' },
    ]);
    await runs.models('codex');
    expect(codex.processes).toBe(1);
    expect(codex.killed).toBe(1);
    expect((await runs.models('claude')).map((m) => m.id)).toEqual([
      'opus',
      'sonnet',
      'haiku',
    ]);
  });

  it('ends a run only once Codex has exited', async () => {
    const { codex, runs } = withCodex((_text, tools) =>
      said(tools, 'msg-1', 'Done.'),
    );
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('done');
    expect(codex.running).toBe(0);
  });

  it('fails with what Codex printed when it dies mid-run', async () => {
    const { runs } = withCodex((_text, tools) =>
      tools.crash(101, 'warming up\npanicked at sandbox\n'),
    );
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({
      status: 'failed',
      error: 'Codex stopped: it exited with code 101: panicked at sandbox',
    });
  });

  it('ignores errors Codex retries itself', async () => {
    const { runs } = withCodex((_text, tools) => {
      tools.notify('error', {
        error: { message: 'Reconnecting... 1/5', codexErrorInfo: null },
        willRetry: true,
      });
      said(tools, 'msg-1', 'Done.');
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run).toMatchObject({ status: 'done', error: null });
  });

  it('drops a request Codex no longer waits on', async () => {
    let answer: unknown;
    const { runs } = withCodex(async (_text, tools) => {
      const asked = tools.ask('item/commandExecution/requestApproval', {
        itemId: 'cmd-1',
        command: 'make',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      tools.notify('serverRequest/resolved', { requestId: 1000 });
      answer = await asked;
    });
    const { id } = await start(runs);
    await until(runs, () => runs.get(id).pending.length === 1);
    expect((await settled(runs, id)).pending).toEqual([]);
    expect(answer).toEqual({ decision: 'decline' });
    expect(
      runs.read(id).events.filter((event) => event.kind === 'permission'),
    ).toMatchObject([{ answer: 'asked' }, { answer: 'denied' }]);
  });

  it('asks before a patch, showing the files it changes', async () => {
    const { runs } = withCodex(async (_text, tools) => {
      tools.notify('item/started', {
        item: {
          type: 'fileChange',
          id: 'patch-1',
          status: 'inProgress',
          changes: [
            {
              path: `${folder}/../outside.ts`,
              kind: { type: 'update', move_path: null },
              diff: '-a\n+b',
            },
          ],
        },
      });
      await tools.ask('item/fileChange/requestApproval', {
        itemId: 'patch-1',
        reason: 'Writes outside the folder',
      });
    });
    const { id } = await start(runs, { permissionMode: 'ask' });
    await until(runs, () => runs.get(id).pending.length === 1);
    const [request] = runs.get(id).pending;
    expect(request?.tool).toBe('ApplyPatch');
    expect(JSON.parse(request!.input)).toMatchObject({
      reason: 'Writes outside the folder',
      diff: '-a\n+b',
    });
    expect(JSON.parse(request!.input).files).toMatch(/outside\.ts$/);
    runs.answer(id, request!.requestId, true);
    expect((await settled(runs, id)).status).toBe('done');
  });

  it('is interrupted by a host shutdown, and a reply resumes the thread', async () => {
    let first = true;
    const { codex, runs } = withCodex(async (text, tools) => {
      if (first) {
        first = false;
        await new Promise<void>(() => {});
      }
      said(tools, `msg-${text}`, `Did ${text}`);
    });
    const { id } = await start(runs);
    await turnStarted(codex);
    await runs.close();
    expect(runs.get(id).status).toBe('interrupted');
    const again = create(noClaude, {
      codex: {
        path: () => Promise.resolve('/found/codex'),
        spawn: codex.spawn,
      },
    });
    await again.reply(id, 'Go on');
    expect((await settled(again, id)).status).toBe('done');
    expect(codex.sent('thread/resume')[0]?.params).toMatchObject({
      threadId: 'thread-1',
    });
  });

  it('runs the same task with Claude Code and with Codex side by side', async () => {
    const claude = fakeClaude(() => []);
    const codex = fakeCodex(() => {});
    const runs = create(claude, {
      codex: {
        path: () => Promise.resolve('/found/codex'),
        spawn: codex.spawn,
      },
    });
    const task = tasks.create('Jump', 'todo', null, { projectId });
    const both = await Promise.all(
      (['claude', 'codex'] as const).map((harness) =>
        runs.start({
          projectId,
          taskId: task.id,
          prompt: 'Fix the jump',
          harness,
          permissionMode: 'acceptEdits',
        }),
      ),
    );
    for (const run of both) await settled(runs, run.id);
    expect(
      runs
        .list({ taskId: task.id })
        .map((run) => [run.harness, run.status])
        .sort(),
    ).toEqual([
      ['claude', 'done'],
      ['codex', 'done'],
    ]);
  });
});
