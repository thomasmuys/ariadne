import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { RpcMethods, type HostEvent, type RpcResult } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Connection } from '../host-feature.ts';
import {
  assistant,
  create,
  database,
  fakeClaude,
  projectId,
  settled,
  until,
  useRunsFixture,
} from '../runs/runs-test-setup.ts';
import type { AgentRuns } from '../runs/runs.ts';
import { needsYouFeature } from './rpc.ts';

useRunsFixture();

type CanUseTool = NonNullable<Options['canUseTool']>;

/** A Claude Code that asks to run `npm test` and keeps the answer. */
function asker(answers: unknown[]) {
  return fakeClaude(async function* (_text, options) {
    answers.push(
      await options.canUseTool!('Bash', { command: 'npm test' }, {
        signal: new AbortController().signal,
      } as Parameters<CanUseTool>[2]),
    );
    yield assistant({ type: 'text', text: 'Tests pass.' });
  });
}

/** The feature over `runs`, with what it broadcast and a typed caller. */
function feature(runs: AgentRuns) {
  const sent: { event: HostEvent; to: unknown }[] = [];
  const built = needsYouFeature(
    {
      db: database.db,
      clients: { broadcast: (event, to) => sent.push({ event, to }) },
    },
    runs,
  );
  // As the RPC server does: params through the contract first.
  const call = async <M extends keyof typeof built.handlers>(
    method: M,
    params?: unknown,
  ): Promise<RpcResult<M>> => {
    const parsed: unknown = RpcMethods[method].params.parse(params);
    const handler = built.handlers[method] as (
      p: unknown,
      c: Connection,
    ) => unknown;
    return RpcMethods[method].result.parse(
      await handler(parsed, {} as Connection),
    ) as RpcResult<M>;
  };
  return { sent, call, close: () => built.close?.() };
}

describe('Needs you over agent runs', () => {
  it('lists a permission prompt, answers it as the run would, and tells every window', async () => {
    const answers: unknown[] = [];
    const runs = create(asker(answers));
    const { sent, call, close } = feature(runs);
    const { id } = await runs.start({
      projectId,
      prompt: 'Test it',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');

    const { items, count } = await call('needsYou.list');
    expect(count).toBe(1);
    expect(items).toMatchObject([
      {
        kind: 'permission',
        group: 'questions',
        projectId,
        runId: id,
        title: 'Test it',
        tool: 'Bash',
        input: '{"command":"npm test"}',
        read: false,
      },
    ]);
    // Sent to every client, with the counts: no window is left out.
    expect(sent.at(-1)).toEqual({
      event: {
        type: 'event',
        event: 'needsYou.changed',
        data: { count: 1, byProject: { [projectId]: 1 } },
      },
      to: undefined,
    });
    expect(await call('needsYou.count')).toEqual({
      count: 1,
      byProject: { [projectId]: 1 },
    });
    expect(
      await call('runs.attention', { since: '2026-01-01T00:00:00.000Z' }),
    ).toMatchObject([{ id }]);

    // Opening the run reads it.
    expect(await call('needsYou.markRead', { runId: id })).toEqual({
      changed: 1,
    });
    expect((await call('needsYou.list')).items[0]!.read).toBe(true);

    const key = items[0]!.key;
    expect(
      await call('needsYou.answer', {
        key,
        answer: { kind: 'permission', allow: true },
      }),
    ).toEqual({ answered: true });
    await settled(runs, id);
    expect(answers).toEqual([
      { behavior: 'allow', updatedInput: { command: 'npm test' } },
    ]);
    expect(await call('needsYou.count')).toEqual({ count: 0, byProject: {} });
    expect((await call('needsYou.history')).entries).toMatchObject([
      { key, outcome: 'answered', answer: 'Allowed', runId: id },
    ]);
    expect(sent.at(-1)?.event).toEqual({
      type: 'event',
      event: 'needsYou.changed',
      data: { count: 0, byProject: {} },
    });
    await close();
  });

  it('notes a prompt answered in the run itself', async () => {
    const answers: unknown[] = [];
    const runs = create(asker(answers));
    const { call, close } = feature(runs);
    const { id } = await runs.start({
      projectId,
      prompt: 'Test it',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');
    const [request] = runs.get(id).pending;
    runs.answer(id, request!.requestId, false, 'Not now');
    await settled(runs, id);

    expect(await call('needsYou.count')).toEqual({ count: 0, byProject: {} });
    expect((await call('needsYou.history')).entries).toMatchObject([
      { kind: 'permission', outcome: 'resolved', answer: null },
    ]);
    await close();
  });

  it('lists a failed run as a problem until it is marked done', async () => {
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
    const { call, close } = feature(runs);
    const { id } = await runs.start({
      projectId,
      prompt: 'Sync',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);

    const [item] = (await call('needsYou.list')).items;
    expect(item).toMatchObject({
      kind: 'failed',
      group: 'problems',
      runId: id,
    });
    if (item?.kind !== 'failed') throw new Error('Expected a failed run');
    expect(item.error).toContain('Sign in under Settings');
    expect(await call('needsYou.done', { keys: [item.key] })).toEqual({
      done: 1,
      keys: [item.key],
    });
    expect(await call('needsYou.list')).toEqual({ items: [], count: 0 });
    // Undo brings it back, without the history entry Done wrote.
    expect(await call('needsYou.undone', { keys: [item.key] })).toEqual({
      undone: 1,
    });
    expect((await call('needsYou.list')).count).toBe(1);
    expect((await call('needsYou.history')).entries).toEqual([]);
    expect(await call('needsYou.done', { keys: [item.key] })).toEqual({
      done: 1,
      keys: [item.key],
    });
    // Home no longer lists it as waiting; it ended long after this time.
    expect(
      await call('runs.attention', { since: '2099-01-01T00:00:00.000Z' }),
    ).toEqual([]);
    await close();
  });

  it('refuses to mark a question done, and answers no key that waits on nothing', async () => {
    const runs = create(asker([]));
    const { call, close } = feature(runs);
    const { id } = await runs.start({
      projectId,
      prompt: 'Test it',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');
    const [item] = (await call('needsYou.list')).items;
    await expect(call('needsYou.done', { keys: [item!.key] })).rejects.toThrow(
      'waits for your answer',
    );
    expect(
      await call('needsYou.answer', {
        key: 'permission:00000000-0000-4000-8000-000000000000:x',
        answer: { kind: 'permission', allow: true },
      }),
    ).toEqual({ answered: false });
    await close();
  });
});
