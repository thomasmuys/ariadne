import type { RunEvent } from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { IdentityStore } from '../identities/store.ts';
import { RunError } from './run-error.ts';
import { lastTestRun } from './review/review.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  toolResult,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

describe('lastTestRun', () => {
  const at = '2026-12-09T00:00:00.000Z';
  const base = { runId: '00000000-0000-4000-8000-000000000000', at };
  it('finds the last test command and its output', () => {
    const events: RunEvent[] = [
      {
        ...base,
        id: 1,
        kind: 'tool',
        toolUseId: 'a',
        name: 'Bash',
        input: '{"command":"pnpm test"}',
      },
      {
        ...base,
        id: 2,
        kind: 'toolResult',
        toolUseId: 'a',
        text: '1 failed',
        isError: true,
      },
      {
        ...base,
        id: 3,
        kind: 'tool',
        toolUseId: 'b',
        // Codex's shell tool counts too.
        name: 'Shell',
        input: '{"command":"pnpm check","cwd":"/work"}',
      },
      {
        ...base,
        id: 4,
        kind: 'toolResult',
        toolUseId: 'b',
        text: 'all passed',
        isError: false,
      },
      {
        ...base,
        id: 5,
        kind: 'tool',
        toolUseId: 'c',
        name: 'Bash',
        input: '{"command":"git status"}',
      },
      {
        ...base,
        id: 6,
        kind: 'toolResult',
        toolUseId: 'c',
        text: 'clean',
        isError: false,
      },
      {
        ...base,
        id: 7,
        kind: 'tool',
        toolUseId: 'd',
        name: 'Read',
        input: '{"file_path":"test.ts"}',
      },
    ];
    expect(lastTestRun(events)).toEqual({
      command: 'pnpm check',
      output: 'all passed',
      isError: false,
    });
    expect(lastTestRun(events.slice(0, 2))).toMatchObject({ isError: true });
    expect(lastTestRun(events.slice(4))).toBeNull();
  });

  it('reads a command whose input was cut short', () => {
    const events: RunEvent[] = [
      {
        ...base,
        id: 1,
        kind: 'tool',
        toolUseId: 'a',
        name: 'Bash',
        input: '{"command":"npx vitest run && echo',
      },
      {
        ...base,
        id: 2,
        kind: 'toolResult',
        toolUseId: 'a',
        text: 'ok',
        isError: false,
      },
    ];
    expect(lastTestRun(events)?.output).toBe('ok');
  });
});

describe('AgentRuns queue', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  let worktrees: string;

  beforeEach(() => {
    worktrees = join(dir, 'worktrees');
    git(folder, 'init', '-q', '-b', 'main');
    writeFileSync(join(folder, 'README.md'), 'Game\n');
    git(folder, 'add', '.');
    git(folder, 'commit', '-q', '-m', 'Start');
  });

  /**
   * A Claude Code that writes a file named after the prompt and runs tests.
   * With `hold`, turns wait until `release`.
   */
  function writer() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let open = 0;
    const state = { most: 0, hold: false, release };
    const claude = fakeClaude(async function* (text, options) {
      open += 1;
      state.most = Math.max(state.most, open);
      if (state.hold) await gate;
      const name = `${text.split(/\s/)[0]!.toLowerCase()}.txt`;
      writeFileSync(join(options.cwd!, name), `${text}\n`);
      yield assistant({
        type: 'tool_use',
        id: `w-${name}`,
        name: 'Write',
        input: { file_path: join(options.cwd!, name), content: text },
      });
      yield assistant({
        type: 'tool_use',
        id: `t-${name}`,
        name: 'Bash',
        input: { command: 'pnpm test' },
      });
      yield toolResult(`t-${name}`, '3 passed');
      open -= 1;
    });
    return Object.assign(claude, { state });
  }

  it('takes a queued run’s identity when its turn comes, not when it was queued', async () => {
    const claude = writer();
    claude.state.hold = true;
    const runs = create(claude, { worktrees });
    runs.setQueueLimit(1);
    const start = (prompt: string) =>
      runs.start({
        projectId,
        prompt,
        permissionMode: 'acceptEdits',
        queue: true,
      });
    const first = await start('Alpha task');
    const second = await start('Beta task');
    await until(runs, () => runs.get(first.id).status === 'running');
    expect(runs.get(second.id).identity).toBeNull();

    const identities = new IdentityStore({
      db: database.db,
      connections: { find: () => undefined },
    });
    const work = identities
      .add('Work')
      .identities.find((identity) => identity.name === 'Work')!;
    projects.update(projectId, { identityId: work.id });
    claude.state.release();
    await until(runs, () => runs.list().every((run) => run.status === 'done'));

    expect(runs.get(first.id).identity?.name).toBe('Personal');
    expect(runs.get(second.id).identity).toEqual({ id: work.id, name: 'Work' });
  });

  it('runs queued tasks a set number at a time, each on its own branch', async () => {
    const claude = writer();
    claude.state.hold = true;
    const runs = create(claude, { worktrees });
    expect(runs.queueLimit()).toBe(2);

    const queued = [];
    for (const word of ['Alpha', 'Beta', 'Gamma'])
      queued.push(
        await runs.start({
          projectId,
          prompt: `${word} task`,
          permissionMode: 'acceptEdits',
          queue: true,
        }),
      );
    expect(queued.map((run) => run.status)).toEqual([
      'queued',
      'queued',
      'queued',
    ]);
    expect(queued[0]!.branch).toMatch(/^ariadne\/alpha-task-[0-9a-f]{8}$/);

    // Two start; the third waits for a free place.
    await until(
      runs,
      () => runs.list().filter((run) => run.status === 'running').length === 2,
    );
    expect(runs.get(queued[2]!.id).status).toBe('queued');
    claude.state.release();
    await until(runs, () => runs.list().every((run) => run.status === 'done'));
    claude.state.release();
    expect(claude.state.most).toBeLessThanOrEqual(2);

    for (const run of runs.list()) {
      expect(run.review).toBe('pending');
      const options = claude.calls.find(
        (call) => call.cwd === join(worktrees, run.id),
      );
      expect(options).toBeDefined();
    }
    // The user's own folder is untouched.
    expect(git(folder, 'status', '--porcelain')).toBe('');

    const review = await runs.review(queued[1]!.id);
    expect(review.files).toEqual([{ path: 'beta.txt', added: 1, removed: 0 }]);
    expect(review.diff).toContain('+Beta task');
    expect(review.truncated).toBe(false);
    expect(review.summary).toBe('All done.');
    expect(review.tests).toEqual({
      command: 'pnpm test',
      output: '3 passed',
      isError: false,
    });
  });

  it('sends a run back with a comment, resuming its session', async () => {
    const claude = writer();
    const runs = create(claude, { worktrees });
    const { id } = await runs.start({
      projectId,
      prompt: 'Alpha',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    await until(runs, () => runs.get(id).review === 'pending');

    const back = await runs.reply(id, 'Omega please');
    expect(back).toMatchObject({ review: null });
    await until(runs, () => runs.get(id).review === 'pending');
    expect(runs.get(id).status).toBe('done');
    expect(claude.calls).toHaveLength(2);
    expect(claude.calls[1]).toMatchObject({
      resume: 'session-1',
      cwd: join(worktrees, id),
    });
    const review = await runs.review(id);
    expect(review.files.map((file) => file.path)).toEqual([
      'alpha.txt',
      'omega.txt',
    ]);
  });

  it('accepts a run: commits its work and keeps the branch', async () => {
    const runs = create(writer(), { worktrees });
    const { id, branch } = await runs.start({
      projectId,
      prompt: 'Alpha',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    await until(runs, () => runs.get(id).review === 'pending');

    const accepted = await runs.accept(id, false);
    expect(accepted).toMatchObject({
      review: 'accepted',
      pullRequestUrl: null,
      pairedWith: null,
    });
    expect(existsSync(join(worktrees, id))).toBe(false);
    expect(git(folder, 'log', '--format=%s', `main..${branch!}`).trim()).toBe(
      'Alpha',
    );
    // Still readable from the branch.
    expect((await runs.review(id)).files.map((f) => f.path)).toEqual([
      'alpha.txt',
    ]);
    await expect(runs.reply(id, 'more')).rejects.toThrow(/already accepted/);
    await expect(runs.discard(id)).rejects.toThrow(RunError);
  });

  it.skipIf(process.platform === 'win32')(
    'opens a pull request with gh when asked',
    async () => {
      const remote = join(dir, 'remote.git');
      git(dir, 'init', '-q', '--bare', remote);
      git(folder, 'remote', 'add', 'origin', remote);
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      const gh = join(bin, 'gh');
      writeFileSync(
        gh,
        `#!/bin/sh\necho "$@" > "${join(dir, 'gh-args')}"\necho https://github.com/me/game/pull/7\n`,
      );
      chmodSync(gh, 0o755);
      const path = process.env['PATH'];
      process.env['PATH'] = `${bin}:${path ?? ''}`;
      try {
        const runs = create(writer(), { worktrees });
        const { id, branch } = await runs.start({
          projectId,
          prompt: 'Alpha',
          permissionMode: 'acceptEdits',
          queue: true,
        });
        await until(runs, () => runs.get(id).review === 'pending');
        const accepted = await runs.accept(id, true);
        expect(accepted.pullRequestUrl).toBe(
          'https://github.com/me/game/pull/7',
        );
        expect(git(remote, 'branch', '--list', branch!)).toContain(branch!);
        expect(readFileSync(join(dir, 'gh-args'), 'utf8')).toContain(
          `pr create --head ${branch!} --base main --title Alpha --body All done.`,
        );
      } finally {
        process.env['PATH'] = path;
      }
    },
  );

  it('discards a run: its worktree and branch are gone', async () => {
    const runs = create(writer(), { worktrees });
    const { id, branch } = await runs.start({
      projectId,
      prompt: 'Alpha',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    await until(runs, () => runs.get(id).review === 'pending');
    expect(await runs.discard(id)).toMatchObject({ review: 'discarded' });
    expect(existsSync(join(worktrees, id))).toBe(false);
    expect(git(folder, 'branch', '--list', branch!)).toBe('');
    await expect(runs.review(id)).rejects.toThrow(/discarded/);
  });

  it('takes a run out of the queue, and a reply puts it back', async () => {
    const claude = writer();
    claude.state.hold = true;
    const runs = create(claude, { worktrees });
    runs.setQueueLimit(1);
    const first = await runs.start({
      projectId,
      prompt: 'Alpha',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    const second = await runs.start({
      projectId,
      prompt: 'Beta',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    await until(runs, () => runs.get(first.id).status === 'running');
    const stopped = await runs.stop(second.id);
    expect(stopped).toMatchObject({ status: 'stopped', review: null });
    claude.state.release();
    await until(runs, () => runs.get(first.id).status === 'done');
    expect(runs.get(second.id).status).toBe('stopped');

    claude.state.hold = false;
    await runs.reply(second.id, 'Beta again');
    await until(runs, () => runs.get(second.id).review === 'pending');
    expect(
      (await runs.review(second.id)).files.map((file) => file.path),
    ).toEqual(['beta.txt']);
  });

  it('offers a queued run cut off by shutdown for review', async () => {
    const claude = writer();
    claude.state.hold = true;
    const runs = create(claude, { worktrees });
    const { id } = await runs.start({
      projectId,
      prompt: 'Alpha',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    await until(runs, () => runs.get(id).status === 'running');
    await runs.close();
    expect(runs.get(id)).toMatchObject({
      status: 'interrupted',
      review: 'pending',
    });
    claude.state.release();
  });

  it('keeps the queue limit', () => {
    const runs = create(writer(), { worktrees });
    expect(runs.setQueueLimit(4)).toBe(4);
    expect(runs.queueLimit()).toBe(4);
    expect(() => runs.setQueueLimit(9)).toThrow();
  });

  it('refuses to queue a run in a folder outside Git', async () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    const other = projects.create('Plain', '', [plain]).id;
    const runs = create(writer(), { worktrees });
    await expect(
      runs.start({
        projectId: other,
        prompt: 'Alpha',
        permissionMode: 'acceptEdits',
        queue: true,
      }),
    ).rejects.toThrow(/Git repository/);
  });
});
