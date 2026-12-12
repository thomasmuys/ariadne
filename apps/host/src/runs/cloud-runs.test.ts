import { realpathSync } from 'node:fs';
import { instructionsChanged } from '@ariadne/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cloudRepository,
  commit,
  git,
  SESSION,
  SIGNED_IN,
  standIn,
} from './cloud-test-setup.ts';
import {
  create,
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

describe.skipIf(process.platform === 'win32')('cloud runs', () => {
  let remote: string;

  beforeEach(() => {
    remote = cloudRepository();
    projects.update(projectId, { cloudRuns: true });
  });

  it('starts a cloud session with the prompt in the folder and keeps its link', async () => {
    const claude = standIn(SIGNED_IN);
    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path },
    );

    const started = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    expect(started.where).toBe('cloud');
    const run = await until(
      runs,
      () => runs.get(started.id).status === 'cloud',
    ).then(() => runs.get(started.id));

    expect(run).toMatchObject({
      status: 'cloud',
      sessionId: SESSION,
      cloudUrl: `https://claude.ai/code/${SESSION}`,
      error: null,
    });
    const [call] = claude.calls();
    expect(call).toEqual({
      args: ['--cloud=Make the jump higher'],
      cwd: realpathSync(folder),
      tty: true,
    });
    const texts = runs
      .read(started.id)
      .events.map((event) => ('text' in event ? event.text : ''));
    expect(texts).toContain('Make the jump higher');
    expect(texts).toContain(
      `Sent to a cloud session: https://claude.ai/code/${SESSION}`,
    );
  });

  it('starts the cloud session with the project’s instructions before the prompt', async () => {
    const claude = standIn(SIGNED_IN);
    const runs = create(
      fakeClaude(() => []),
      {
        claudePath: claude.path,
        instructions: () => givenInstructions('Use British English.'),
      },
    );
    const started = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    await until(runs, () => runs.get(started.id).status === 'cloud');
    expect(claude.calls()[0]?.args).toEqual([
      "--cloud=Use British English.\n\nThe user's message:\n\nMake the jump higher",
    ]);
  });

  it('starts without instructions too long for a command line, and says so', async () => {
    const claude = standIn(SIGNED_IN);
    const runs = create(
      fakeClaude(() => []),
      {
        claudePath: claude.path,
        instructions: () => givenInstructions('x'.repeat(9_000)),
      },
    );
    const started = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    await until(runs, () => runs.get(started.id).status === 'cloud');
    expect(claude.calls()[0]?.args).toEqual(['--cloud=Make the jump higher']);
    // What it was told says so too, and offers to send them.
    expect(runs.get(started.id).told?.instructions).toBeNull();
    expect(
      runs
        .read(started.id)
        .events.some(
          (event) =>
            event.kind === 'note' &&
            event.text.includes('started without the instructions'),
        ),
    ).toBe(true);
  });

  it('sends a reply to the cloud session and stays in the cloud', async () => {
    const claude = standIn(SIGNED_IN);
    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    await until(runs, () => runs.get(id).status === 'cloud');

    await runs.reply(id, 'Also add a sound');
    await until(runs, () => runs.get(id).status === 'cloud');

    expect(claude.calls()[1]).toMatchObject({
      args: ['-p', '--cloud', SESSION, '--output-format', 'json'],
      input: 'Also add a sound',
    });
    expect(runs.get(id).status).toBe('cloud');

    // Taking the project's leave back stops replies reaching the cloud too.
    projects.update(projectId, { cloudRuns: false });
    await expect(runs.reply(id, 'And a jump sound')).rejects.toThrow(
      /does not send runs to the cloud/,
    );
    expect(claude.calls()).toHaveLength(2);
  });

  it('sends changed instructions to the cloud session once, shown as a note', async () => {
    const claude = standIn(SIGNED_IN);
    let now = givenInstructions('Use British English.');
    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path, instructions: () => now },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    await until(runs, () => runs.get(id).status === 'cloud');
    now = givenInstructions('Use metric units.', { digest: 'second' });
    expect(instructionsChanged(runs.get(id), 'second')).toBe(true);

    const sent = await runs.sendInstructions(id);
    expect(sent.told?.instructions?.digest).toBe('second');
    await until(runs, () => runs.get(id).status === 'cloud');
    const input = claude.calls()[1]?.input ?? '';
    expect(input).toContain('From now on, follow this version');
    // Not sent a second time as an update before it.
    expect(input.match(/From now on/g)).toHaveLength(1);
    expect(
      runs
        .read(id)
        .events.some(
          (event) => event.kind === 'user' && event.text.includes('metric'),
        ),
    ).toBe(false);
  });

  it('refuses Claude Code signed in with an API key before starting anything', async () => {
    const claude = standIn({
      loggedIn: true,
      authMethod: 'api_key',
      apiKeySource: 'ANTHROPIC_API_KEY',
    });
    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });

    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/signed in with an API key/);
    expect(claude.calls()).toEqual([]);
  });

  it('says why when Claude Code asks to trust the folder first', async () => {
    const claude = standIn(SIGNED_IN, {
      screen:
        'Quick safety check: Is this a project you trust?\r\n> No, exit\r\n  Yes, I trust this folder\r\n',
    });
    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });

    const run = await settled(runs, id);
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/trust this folder/);
    expect(run.cloudUrl).toBeNull();
  });

  it('asks the project for leave first, and takes only agents with a cloud at once', async () => {
    const runs = create(
      fakeClaude(() => []),
      { claudePath: standIn(SIGNED_IN).path },
    );
    const start = {
      projectId,
      prompt: 'Jump',
      permissionMode: 'ask' as const,
      where: 'cloud' as const,
    };

    await expect(runs.start({ ...start, harness: 'gemini' })).rejects.toThrow(
      /Only Claude Code and Codex/,
    );
    await expect(runs.start({ ...start, queue: true })).rejects.toThrow(
      /does not go through the queue/,
    );
    projects.update(projectId, { cloudRuns: false });
    await expect(runs.start(start)).rejects.toThrow(
      /does not send runs to the cloud/,
    );
    expect(runs.list()).toEqual([]);
  });

  it('counts commits GitHub lacks and pushes them first', async () => {
    const runs = create(fakeClaude(() => []));
    expect(await runs.cloudReadiness(projectId)).toEqual({
      state: 'ready',
      repository: 'ada/game',
      branch: 'main',
      unpushed: 0,
    });
    commit('Higher jump');
    commit('Jump sound');
    expect(await runs.cloudReadiness(projectId)).toMatchObject({ unpushed: 2 });

    expect(await runs.pushForCloud(projectId)).toMatchObject({ unpushed: 0 });
    expect(git(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe(
      'Jump sound',
    );

    git(folder, 'checkout', '-q', '-b', 'sound');
    expect(await runs.cloudReadiness(projectId)).toMatchObject({
      branch: 'sound',
      unpushed: null,
    });
  });

  it('is not offered for a repository that is not on GitHub', async () => {
    git(
      folder,
      'remote',
      'set-url',
      'origin',
      'https://gitlab.com/ada/game.git',
    );
    const runs = create(
      fakeClaude(() => []),
      { claudePath: standIn(SIGNED_IN).path },
    );

    expect(await runs.cloudReadiness(projectId)).toEqual({
      state: 'unavailable',
      reason: expect.stringMatching(/no GitHub remote/) as unknown,
    });
    await expect(
      runs.start({
        projectId,
        prompt: 'Jump',
        permissionMode: 'ask',
        where: 'cloud',
      }),
    ).rejects.toThrow(/no GitHub remote/);
  });
});
