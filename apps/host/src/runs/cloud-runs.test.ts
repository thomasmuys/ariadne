import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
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
} from './runs-test-setup.ts';

useRunsFixture();

const SESSION = 'session_01CloudGame';

/**
 * A stand-in for the user's `claude`, like the real one (2.1.345): `auth
 * status --json` answers `auth`; `--cloud=<prompt>` starts a session only
 * in a terminal, shows its link among the screen's control codes and stays
 * open like the interactive program; `-p --cloud <id>` reads a message on
 * its input and answers in JSON. Each call is written to `log`.
 */
function standIn(
  auth: object,
  {
    screen = `Created cloud session\r\n\x1b[2mView:\x1b[22m https://claude.ai/code/${SESSION}?from=cli\r\n`,
  } = {},
): {
  path: string;
  calls: () => { args: string[]; cwd: string; tty: boolean; input?: string }[];
} {
  const path = join(dir, 'claude');
  const log = join(dir, 'claude-calls.jsonl');
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const note = (extra) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), tty: Boolean(process.stdout.isTTY), ...extra }) + '\\n');
if (args[0] === 'auth') {
  process.stdout.write(${JSON.stringify(JSON.stringify(auth))});
  process.exit(0);
}
if (args[0] === '-p') {
  let input = '';
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    note({ input });
    const id = args[2];
    process.stdout.write(JSON.stringify({ ok: true, session_id: id, url: 'https://claude.ai/code/' + id + '?from=cli&m=0' }));
  });
} else {
  note({});
  if (!process.stdout.isTTY) {
    console.error('Error: --cloud requires an interactive terminal.');
    process.exit(1);
  }
  process.stdout.write(${JSON.stringify(screen)});
  setInterval(() => {}, 1000);
}
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map(
              (line) =>
                JSON.parse(line) as ReturnType<
                  ReturnType<typeof standIn>['calls']
                >[number],
            )
        : [],
  };
}

const SIGNED_IN = {
  loggedIn: true,
  authMethod: 'claude.ai',
  email: 'ada@example.com',
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z',
        GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z',
      },
    },
  );

function commit(message: string): void {
  writeFileSync(join(folder, 'notes.txt'), `${message}\n`);
  git(folder, 'add', '.');
  git(folder, 'commit', '-q', '-m', message);
}

describe.skipIf(process.platform === 'win32')('cloud runs', () => {
  let remote: string;

  beforeEach(() => {
    git(folder, 'init', '-q', '-b', 'main');
    commit('Start');
    git(folder, 'remote', 'add', 'origin', 'https://github.com/ada/game.git');
    // Pushes reach a bare repository here, never GitHub.
    remote = join(dir, 'remote.git');
    git(dir, 'init', '-q', '--bare', remote);
    git(
      folder,
      'config',
      'url.' + remote + '.pushInsteadOf',
      'https://github.com/ada/game.git',
    );
    git(folder, 'push', '-q', '--set-upstream', 'origin', 'main');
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

  it('asks the project for leave first, and takes only Claude Code at once', async () => {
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

    await expect(runs.start({ ...start, harness: 'codex' })).rejects.toThrow(
      /Only Claude Code/,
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
