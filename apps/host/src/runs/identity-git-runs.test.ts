import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { IdentityStore } from '../identities/store.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

/**
 * A stand-in `gh`, first on PATH before this file's first call (`git.ts`
 * looks it up once per process): `api user` answers the account in the
 * `login` file of its `GH_CONFIG_DIR`, `pr create` notes which folder it
 * opened the pull request from.
 */
const bin = join(
  execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim(),
  'bin',
);
mkdirSync(bin);
writeFileSync(
  join(bin, 'gh'),
  `#!/bin/sh
case "$1 $2" in
  "api user") cat "\${GH_CONFIG_DIR:-/nonexistent}/login" 2>/dev/null || { echo "not signed in" >&2; exit 4; } ;;
  "pr create") echo "\${GH_CONFIG_DIR:-computer}" > "$PR_LOG/$(echo "$4" | tr / -)"; echo "https://github.com/me/game/pull/7" ;;
  *) exit 1 ;;
esac
`,
);
chmodSync(join(bin, 'gh'), 0o755);
process.env['PATH'] = `${bin}:${process.env['PATH'] ?? ''}`;

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

describe.skipIf(process.platform === 'win32')(
  'runs work as their identity in Git and on GitHub',
  () => {
    let data: string;
    let remote: string;
    let workId: string;

    beforeEach(() => {
      data = join(dir, 'data');
      mkdirSync(data);
      process.env['PR_LOG'] = dir;
      remote = join(dir, 'remote.git');
      git(dir, 'init', '-q', '--bare', remote);
      git(folder, 'init', '-q', '-b', 'main');
      git(folder, 'config', 'user.name', 'Me');
      git(folder, 'config', 'user.email', 'me@home.example');
      writeFileSync(join(folder, 'README.md'), 'Game\n');
      git(folder, 'add', '.');
      git(folder, 'commit', '-q', '-m', 'Start');
      git(folder, 'remote', 'add', 'origin', remote);
      const identities = new IdentityStore({
        db: database.db,
        connections: { find: () => undefined },
      });
      workId = identities
        .add('Work')
        .identities.find((identity) => identity.name === 'Work')!.id;
      identities.update(workId, {
        git: {
          name: 'Me at Work',
          email: 'me@work.example',
          github: 'me-work',
        },
      });
    });

    /** A Claude Code that writes a file named after the prompt. */
    const writer = () =>
      fakeClaude(function* (text, options) {
        const name = `${text.toLowerCase()}.txt`;
        writeFileSync(join(options.cwd!, name), `${text}\n`);
        yield assistant({ type: 'text', text: 'Wrote it.' });
      });

    const signIn = (login: string) => {
      mkdirSync(join(data, 'github', workId), { recursive: true });
      writeFileSync(join(data, 'github', workId, 'login'), `${login}\n`);
    };

    const author = (branch: string) =>
      git(folder, 'log', '-1', '--format=%an <%ae>', branch).trim();

    it('commits and opens its pull request as the project’s identity, beside a run as the default', async () => {
      signIn('me-work');
      const personalProject = projects.create('Home', '', [folder]).id;
      projects.update(projectId, { identityId: workId });
      const claude = writer();
      const runs = create(claude, {
        worktrees: join(dir, 'worktrees'),
        dataFolder: data,
      });
      const start = (project: string, prompt: string) =>
        runs.start({
          projectId: project,
          prompt,
          permissionMode: 'acceptEdits',
          queue: true,
        });
      const work = await start(projectId, 'Alpha');
      const home = await start(personalProject, 'Beta');
      await until(runs, () =>
        [work.id, home.id].every((id) => runs.get(id).review === 'pending'),
      );

      // The agent's own processes work as the identity too.
      const envOf = (prompt: string) =>
        claude.calls.find((call) =>
          call.cwd?.includes(prompt === 'Alpha' ? work.id : home.id),
        )!.env!;
      expect(envOf('Alpha')).toMatchObject({
        GH_CONFIG_DIR: join(data, 'github', workId),
        GIT_CONFIG_VALUE_1: 'me@work.example',
      });
      expect(envOf('Beta')['GH_CONFIG_DIR']).toBeUndefined();
      expect(envOf('Beta')['GIT_CONFIG_COUNT']).toBeUndefined();
      expect(runs.get(work.id).git).toEqual({
        author: 'Me at Work <me@work.example>',
        github: 'me-work',
      });
      expect(runs.get(home.id).git).toBeNull();

      const [opened, kept] = await Promise.all([
        runs.accept(work.id, true),
        runs.accept(home.id, true),
      ]);
      expect(opened.pullRequestUrl).toBe('https://github.com/me/game/pull/7');
      expect(kept.pullRequestUrl).toBe('https://github.com/me/game/pull/7');
      expect(author(work.branch!)).toBe('Me at Work <me@work.example>');
      expect(author(home.branch!)).toBe('Me <me@home.example>');
      expect(
        readFileSync(join(dir, work.branch!.replace('/', '-')), 'utf8'),
      ).toBe(`${join(data, 'github', workId)}\n`);
      expect(
        readFileSync(join(dir, home.branch!.replace('/', '-')), 'utf8'),
      ).toBe('computer\n');
      expect(runs.read(work.id).events.at(-1)).toMatchObject({
        text: `Accepted: opened a pull request for ${work.branch!} as me-work.`,
      });
    });

    it('pushes nothing when GitHub is signed in as another account', async () => {
      signIn('someone-else');
      projects.update(projectId, { identityId: workId });
      const runs = create(writer(), {
        worktrees: join(dir, 'worktrees'),
        dataFolder: data,
      });
      const { id, branch } = await runs.start({
        projectId,
        prompt: 'Alpha',
        permissionMode: 'acceptEdits',
        queue: true,
      });
      await until(runs, () => runs.get(id).review === 'pending');
      await expect(runs.accept(id, true)).rejects.toThrow(
        'GitHub is signed in as someone-else, not me-work.',
      );
      expect(git(remote, 'branch', '--list')).not.toContain(branch!);
      expect(runs.get(id).review).toBe('pending');
    });
  },
);
