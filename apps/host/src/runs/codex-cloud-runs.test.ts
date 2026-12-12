import { execFileSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askedBranch } from './cloud/cloud-branch.ts';
import {
  cloudRepository,
  codexStandIn,
  git,
  THREAD,
} from './cloud-test-setup.ts';
import { fakeCodex } from './codex-stand-in.ts';
import {
  create,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  settled,
  until,
  useRunsFixture,
  givenInstructions,
} from './runs-test-setup.ts';

useRunsFixture();

describe.skipIf(process.platform === 'win32')('Codex cloud runs', () => {
  let remote: string;

  beforeEach(() => {
    remote = cloudRepository();
    projects.update(projectId, { codexCloudRuns: true });
  });

  /** Agent runs whose Codex is the stand-in, signed in as `account`. */
  function codexRuns(
    path: string,
    account?: Record<string, unknown> | null,
    worktrees?: string,
  ) {
    const appServer = fakeCodex(
      () => {},
      account === undefined ? {} : { account },
    );
    return {
      appServer,
      runs: create(
        fakeClaude(() => []),
        {
          codex: { path: () => Promise.resolve(path), spawn: appServer.spawn },
          ...(worktrees ? { worktrees } : {}),
        },
      ),
    };
  }

  const start = () => ({
    projectId,
    prompt: 'Make the jump higher',
    permissionMode: 'acceptEdits' as const,
    where: 'cloud' as const,
    harness: 'codex' as const,
  });

  it('starts the thread with the project’s instructions before the prompt', async () => {
    const codex = codexStandIn();
    const appServer = fakeCodex(() => {});
    const runs = create(
      fakeClaude(() => []),
      {
        codex: {
          path: () => Promise.resolve(codex.path),
          spawn: appServer.spawn,
        },
        instructions: () => givenInstructions('Use British English.'),
      },
    );
    const started = await runs.start(start());
    await until(runs, () => runs.get(started.id).status === 'cloud');
    expect(
      codex
        .calls()[0]!
        .input!.startsWith(
          "Use British English.\n\nThe user's message:\n\nMake the jump higher\n",
        ),
    ).toBe(true);
  });

  it('starts a Codex Cloud thread from the folder and lets it work on', async () => {
    const codex = codexStandIn();
    const { runs } = codexRuns(codex.path);

    const started = await runs.start(start());
    await until(runs, () => runs.get(started.id).status === 'cloud');

    const run = runs.get(started.id);
    expect(run).toMatchObject({
      harness: 'codex',
      where: 'cloud',
      model: null,
      sessionId: THREAD,
      cloudUrl: 'https://chatgpt.com/codex',
      error: null,
    });
    const branch = askedBranch(run)!;
    expect(branch).toMatch(/^codex\/ariadne-[0-9a-f]{12}$/);
    const [call, ...rest] = codex.calls();
    expect(rest).toEqual([]); // Let go with SIGKILL: the turn is not interrupted.
    expect(call).toEqual({
      args: ['exec', '--cloud', '--json', '-'],
      cwd: realpathSync(folder),
      input: expect.stringContaining(
        `push them to the branch \`${branch}\``,
      ) as unknown,
    });
    expect(call!.input!.startsWith('Make the jump higher\n')).toBe(true);
    // The run shows the user's words only.
    const texts = runs
      .read(started.id)
      .events.map((event) => ('text' in event ? event.text : ''));
    expect(texts).toContain('Make the jump higher');
    expect(texts.some((text) => text.includes(branch))).toBe(false);
    expect(texts).toContain(`Sent to a Codex Cloud thread (${THREAD}).`);
  });

  it('sends a reply to the thread and stays in the cloud', async () => {
    const codex = codexStandIn();
    const { runs } = codexRuns(codex.path);
    const { id } = await runs.start(start());
    await until(runs, () => runs.get(id).status === 'cloud');

    await runs.reply(id, 'Also add a sound');
    await until(
      runs,
      () => runs.get(id).status === 'cloud' && codex.calls().length === 2,
    );

    expect(codex.calls()[1]).toMatchObject({
      args: ['exec', 'resume', '--cloud', THREAD, '--json', '-'],
      input: expect.stringMatching(
        /^Also add a sound\n[\s\S]*codex\/ariadne-/,
      ) as unknown,
    });
    expect(runs.get(id)).toMatchObject({ status: 'cloud', sessionId: THREAD });
  });

  it('needs the project’s leave for OpenAI, apart from Anthropic’s', async () => {
    const codex = codexStandIn();
    const { runs } = codexRuns(codex.path);
    projects.update(projectId, { cloudRuns: true, codexCloudRuns: false });

    await expect(runs.start(start())).rejects.toThrow(
      /does not send runs to the cloud/,
    );
    expect(codex.calls()).toEqual([]);
  });

  it('calls the turn off when stopped before it started', async () => {
    const codex = codexStandIn({ holdTurn: true });
    const { runs } = codexRuns(codex.path);
    const { id } = await runs.start(start());
    // The stand-in's log is a file: no run event says it changed. Each call
    // starts a Node process, which takes over Vitest's default second on a
    // busy CI machine.
    const started = { timeout: 10_000 };
    await vi.waitFor(() => expect(codex.calls()).toHaveLength(1), started);

    await runs.stop(id);
    await vi.waitFor(() => expect(codex.calls()).toHaveLength(2), started);
    expect(codex.calls()[1]).toMatchObject({ interrupted: true });
    expect(runs.get(id)).toMatchObject({ status: 'stopped', cloudUrl: null });
  });

  it('refuses Codex signed in with an API key before starting anything', async () => {
    const codex = codexStandIn();
    const { runs } = codexRuns(codex.path, { type: 'apiKey' });

    const run = await settled(runs, (await runs.start(start())).id);
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/API key, not your ChatGPT plan/);
    expect(codex.calls()).toEqual([]);
  });

  it('says to sign in with ChatGPT when Codex Cloud refuses', async () => {
    const codex = codexStandIn({ signedOut: true });
    const { runs } = codexRuns(codex.path);

    const run = await settled(runs, (await runs.start(start())).id);
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/needs your ChatGPT sign-in/);
    expect(run.cloudUrl).toBeNull();
  });

  it('brings back the work Codex pushed to the branch named for the run', async () => {
    const codex = codexStandIn();
    const worktrees = join(dir, 'worktrees');
    const { runs } = codexRuns(codex.path, undefined, worktrees);
    const { id } = await runs.start(start());
    await until(runs, () => runs.get(id).status === 'cloud');
    git(folder, 'remote', 'set-url', 'origin', remote);
    const branch = askedBranch(runs.get(id))!;

    // Codex Cloud pushes to the branch its prompt named, and other branches.
    const cloud = join(dir, 'cloud');
    git(dir, 'clone', '-q', remote, cloud);
    for (const [name, file] of [
      ['codex/other-work', 'other.txt'],
      [branch, 'jump.txt'],
    ] as const) {
      git(cloud, 'checkout', '-q', '-b', name, 'origin/main');
      writeFileSync(join(cloud, file), 'higher\n');
      git(cloud, 'add', '.');
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Codex',
          '-c',
          'user.email=codex@example.com',
          'commit',
          '-q',
          '-m',
          'Jump',
        ],
        { cwd: cloud, stdio: 'ignore' },
      );
      git(cloud, 'push', '-q', 'origin', name);
    }

    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({
      status: 'done',
      review: 'pending',
      branch,
    });
    const review = await runs.review(id);
    expect(review.files).toEqual([{ path: 'jump.txt', added: 1, removed: 0 }]);
  });
});
