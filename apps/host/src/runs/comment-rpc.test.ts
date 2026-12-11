import type { HostEvent, RpcResult } from '@ariadne/contracts';
import { RpcMethods } from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { runCommentFeature } from './comment-rpc.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  folder,
  projectId,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';
import type { AgentRuns } from './runs.ts';

useRunsFixture();

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

/** What each turn of the stand-in Claude Code was told. */
let told: string[];
let worktrees: string;

beforeEach(() => {
  told = [];
  worktrees = join(dir, 'worktrees');
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'game.ts'), 'one\ntwo\nthree\nfour\n');
  git(folder, 'add', '.');
  git(folder, 'commit', '-q', '-m', 'Start');
});

/** A Claude Code that changes line two of game.ts and adds a line. */
function editor() {
  return fakeClaude(function* (text, options) {
    told.push(text);
    writeFileSync(
      join(options.cwd!, 'game.ts'),
      'one\nTWO\nthree\nfour\nfive ```\n',
    );
    yield assistant({ type: 'text', text: 'Changed it.' });
  });
}

/** A queued run that waits for review, and the feature's handlers. */
async function reviewed(runs: AgentRuns, replyGate?: Promise<void>) {
  const events: HostEvent[] = [];
  const feature = runCommentFeature(
    {
      db: database.db,
      clients: { broadcast: (event) => events.push(event) },
    },
    {
      get: (id) => runs.get(id),
      review: (id) => runs.review(id),
      reply: async (id, text) => {
        await replyGate;
        return runs.reply(id, text);
      },
    },
    { now: () => new Date('2026-12-11T10:00:00.000Z') },
  );
  const { id } = await runs.start({
    projectId,
    prompt: 'Shout',
    permissionMode: 'acceptEdits',
    queue: true,
  });
  await until(runs, () => runs.get(id).review === 'pending');
  // As the RPC server does: params through the contract first.
  const call = async <M extends keyof typeof feature.handlers>(
    method: M,
    params: unknown,
  ): Promise<RpcResult<M>> => {
    const parsed: unknown = RpcMethods[method].params.parse(params);
    const handler = feature.handlers[method] as (p: unknown) => unknown;
    return RpcMethods[method].result.parse(
      await handler(parsed),
    ) as RpcResult<M>;
  };
  return { id, events, call };
}

describe('run review comments', () => {
  it('quotes the commented lines and keeps comments as drafts', async () => {
    const runs = create(editor(), { worktrees });
    const { id, events, call } = await reviewed(runs);

    // Picked bottom to top: stored in diff order.
    const comment = await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'new', line: 2 },
      to: { side: 'old', line: 2 },
      text: '  Keep it lower case  ',
    });
    expect(comment).toMatchObject({
      runId: id,
      from: { side: 'old', line: 2 },
      to: { side: 'new', line: 2 },
      quote: '-two\n+TWO',
      text: 'Keep it lower case',
      sentAt: null,
    });
    expect(events).toEqual([
      { type: 'event', event: 'runComments.changed', data: { runId: id } },
    ]);

    const edited = await call('runComments.edit', {
      id: comment.id,
      text: 'Lower case, please',
    });
    expect(edited.text).toBe('Lower case, please');
    expect(await call('runComments.list', { id })).toEqual([edited]);

    await expect(
      call('runComments.add', {
        runId: id,
        path: 'game.ts',
        from: { side: 'new', line: 40 },
        to: { side: 'new', line: 40 },
        text: 'Nowhere',
      }),
    ).rejects.toThrow(/not in the changes to game.ts/);
    await expect(
      call('runComments.add', {
        runId: id,
        path: 'other.ts',
        from: { side: 'new', line: 1 },
        to: { side: 'new', line: 1 },
        text: 'Nowhere',
      }),
    ).rejects.toThrow(/not among this run’s changes/);
  });

  it('deletes a comment and answers with it, to put back', async () => {
    const runs = create(editor(), { worktrees });
    const { id, call } = await reviewed(runs);
    const comment = await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'new', line: 5 },
      to: { side: 'new', line: 5 },
      text: 'Why five?',
    });
    expect(await call('runComments.delete', { id: comment.id })).toEqual(
      comment,
    );
    expect(await call('runComments.list', { id })).toEqual([]);
    await expect(
      call('runComments.edit', { id: comment.id, text: 'Gone' }),
    ).rejects.toThrow(/no longer exists/);
  });

  it('sends every draft back as one message, and the run works again', async () => {
    const runs = create(editor(), { worktrees });
    const { id, call } = await reviewed(runs);
    await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'new', line: 5 },
      to: { side: 'new', line: 5 },
      text: 'No backticks here.',
    });
    await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'old', line: 2 },
      to: { side: 'new', line: 2 },
      text: 'Lower case.',
    });
    // Written last, but its removed line comes first in the diff.
    await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'old', line: 2 },
      to: { side: 'old', line: 2 },
      text: 'Why remove it?',
    });

    const back = await call('runComments.send', { id, note: 'Nearly there.' });
    expect(back.review).toBeNull();
    await until(runs, () => runs.get(id).review === 'pending');
    expect(told[1]).toBe(
      [
        'I reviewed your changes and left 3 comments. Please address each of them.',
        'Nearly there.',
        '1. `game.ts`, old line 2:\n```diff\n-two\n```\nWhy remove it?',
        '2. `game.ts`, old line 2 to line 2:\n```diff\n-two\n+TWO\n```\nLower case.',
        '3. `game.ts`, line 5:\n````diff\n+five ```\n````\nNo backticks here.',
      ].join('\n\n'),
    );
    const comments = await call('runComments.list', { id });
    expect(comments.map((each) => each.sentAt)).toEqual([
      '2026-12-11T10:00:00.000Z',
      '2026-12-11T10:00:00.000Z',
      '2026-12-11T10:00:00.000Z',
    ]);
    // Sent comments are what the agent read: they stay as they were.
    await expect(
      call('runComments.edit', { id: comments[0]!.id, text: 'Changed' }),
    ).rejects.toThrow(/already sent/);
  });

  it('refuses an empty review and comments on a run not waiting for review', async () => {
    const runs = create(editor(), { worktrees });
    const { id, call } = await reviewed(runs);
    await expect(call('runComments.send', { id, note: ' ' })).rejects.toThrow(
      /Add a comment or a note/,
    );
    await runs.discard(id);
    await expect(
      call('runComments.add', {
        runId: id,
        path: 'game.ts',
        from: { side: 'new', line: 2 },
        to: { side: 'new', line: 2 },
        text: 'Too late',
      }),
    ).rejects.toThrow(/while it waits for your review/);
  });

  it('holds comments still while their review is on its way', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const runs = create(editor(), { worktrees });
    const { id, call } = await reviewed(runs, gate);
    const comment = await call('runComments.add', {
      runId: id,
      path: 'game.ts',
      from: { side: 'new', line: 2 },
      to: { side: 'new', line: 2 },
      text: 'Lower case',
    });
    const first = call('runComments.send', { id, note: '' });
    await expect(call('runComments.send', { id, note: '' })).rejects.toThrow(
      /being sent/,
    );
    await expect(
      call('runComments.edit', { id: comment.id, text: 'Changed' }),
    ).rejects.toThrow(/being sent/);
    await expect(
      call('runComments.delete', { id: comment.id }),
    ).rejects.toThrow(/being sent/);
    await expect(
      call('runComments.add', {
        runId: id,
        path: 'game.ts',
        from: { side: 'new', line: 5 },
        to: { side: 'new', line: 5 },
        text: 'Late',
      }),
    ).rejects.toThrow(/being sent/);
    release();
    await first;
    await until(runs, () => told.length === 2);
    expect((await call('runComments.list', { id }))[0]).toMatchObject({
      text: 'Lower case',
    });
  });

  it('keeps at most 100 drafts on a run', async () => {
    const runs = create(editor(), { worktrees });
    const { id, call } = await reviewed(runs);
    const add = () =>
      call('runComments.add', {
        runId: id,
        path: 'game.ts',
        from: { side: 'new', line: 2 },
        to: { side: 'new', line: 2 },
        text: 'Again',
      });
    for (let i = 0; i < 100; i += 1) await add();
    await expect(add()).rejects.toThrow(/at most 100 comments/);
  });
});
