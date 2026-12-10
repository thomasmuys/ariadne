import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  assistant,
  create,
  dir,
  fakeClaude,
  folder,
  projectId,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

describe('AgentRuns pairs', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  const branches = () =>
    git(folder, 'branch', '--format=%(refname:short)')
      .trim()
      .split('\n')
      .sort();
  let worktrees: string;

  beforeEach(() => {
    worktrees = join(dir, 'worktrees');
    git(folder, 'init', '-q', '-b', 'main');
    writeFileSync(join(folder, 'README.md'), 'Game\n');
    git(folder, 'add', '.');
    git(folder, 'commit', '-q', '-m', 'Start');
  });

  /**
   * A Claude Code that writes a file named after the model it runs as, so
   * the two runs of a pair leave different work. With `hold`, turns wait.
   */
  function writer() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const state = { hold: false, release };
    const claude = fakeClaude(async function* (text, options) {
      if (state.hold) await gate;
      const name = `${options.model ?? 'default'}.txt`;
      writeFileSync(join(options.cwd!, name), `${text}\n`);
      yield assistant({
        type: 'tool_use',
        id: `w-${name}`,
        name: 'Write',
        input: { file_path: join(options.cwd!, name), content: text },
      });
    });
    return Object.assign(claude, { state });
  }

  async function startPair(runs: ReturnType<typeof create>) {
    const first = await runs.start({
      projectId,
      prompt: 'Alpha task',
      harness: 'claude',
      model: 'opus',
      permissionMode: 'acceptEdits',
      queue: true,
      alsoRun: { harness: 'claude', model: 'sonnet' },
    });
    const second = runs.get(first.pairedWith!);
    return { first, second };
  }

  it('queues the prompt for both agents, each on its own branch', async () => {
    const runs = create(writer(), { worktrees });
    const { first, second } = await startPair(runs);
    expect(first).toMatchObject({ status: 'queued', model: 'opus' });
    expect(second).toMatchObject({
      status: 'queued',
      model: 'sonnet',
      title: first.title,
      pairedWith: first.id,
    });
    expect(second.branch).not.toBe(first.branch);

    await until(runs, () =>
      [first, second].every((run) => runs.get(run.id).review === 'pending'),
    );
    const one = await runs.review(first.id);
    const two = await runs.review(second.id);
    expect(one.files.map((file) => file.path)).toEqual(['opus.txt']);
    expect(two.files.map((file) => file.path)).toEqual(['sonnet.txt']);
  });

  it('keeps one run and removes the other’s branch', async () => {
    const runs = create(writer(), { worktrees });
    const { first, second } = await startPair(runs);
    await until(runs, () =>
      [first, second].every((run) => runs.get(run.id).review === 'pending'),
    );

    const kept = await runs.keep(second.id);
    expect(kept).toMatchObject({ review: 'accepted' });
    expect(runs.get(first.id)).toMatchObject({ review: 'discarded' });
    expect(branches()).toEqual(['main', second.branch].sort());
    expect(existsSync(join(worktrees, first.id))).toBe(false);
    expect(existsSync(join(worktrees, second.id))).toBe(false);
    expect(git(folder, 'show', `${second.branch!}:sonnet.txt`)).toBe(
      'Alpha task\n',
    );
  });

  it('refuses to keep one while the other still works', async () => {
    const claude = writer();
    claude.state.hold = true;
    const runs = create(claude, { worktrees });
    runs.setQueueLimit(1);
    const { first, second } = await startPair(runs);
    await until(runs, () => runs.get(first.id).status === 'running');
    await expect(runs.keep(second.id)).rejects.toThrow(
      /Wait until both runs stop working/,
    );
    claude.state.release();
    await until(runs, () =>
      [first, second].every((run) => runs.get(run.id).review === 'pending'),
    );
    await runs.keep(first.id);
    expect(runs.get(second.id).review).toBe('discarded');
  });

  it('keeps one whose partner was already discarded', async () => {
    const runs = create(writer(), { worktrees });
    const { first, second } = await startPair(runs);
    await until(runs, () =>
      [first, second].every((run) => runs.get(run.id).review === 'pending'),
    );
    await runs.discard(second.id);
    await expect(runs.keep(first.id)).resolves.toMatchObject({
      review: 'accepted',
    });
  });

  it('pairs only queued runs, and keeps only paired ones', async () => {
    const runs = create(writer(), { worktrees });
    await expect(
      runs.start({
        projectId,
        prompt: 'Now',
        permissionMode: 'acceptEdits',
        alsoRun: { harness: 'codex' },
      }),
    ).rejects.toThrow(/Only queued runs/);
    const alone = await runs.start({
      projectId,
      prompt: 'Alone',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    expect(alone.pairedWith).toBeNull();
    await until(runs, () => runs.get(alone.id).review === 'pending');
    await expect(runs.keep(alone.id)).rejects.toThrow(/not started as a pair/);
  });
});
