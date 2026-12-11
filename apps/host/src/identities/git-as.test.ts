import { NO_GIT } from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitEnv } from '../git.ts';
import { gitAsEnv, pushAs, readGitAs, shownGit, type GitAs } from './git-as.ts';

const ID = '00000000-0000-4000-8000-0000000000a2';
const WORK: GitAs = {
  identityId: ID,
  identityName: 'Work',
  isDefault: false,
  name: 'Thomas at Work',
  email: 'thomas@work.example',
  github: 'thomas-work',
  sshKey: null,
};
const PERSONAL: GitAs = {
  ...NO_GIT,
  identityId: '00000000-0000-4000-8000-0000000000a1',
  identityName: 'Personal',
  isDefault: true,
};

const dir = mkdtempSync(join(tmpdir(), 'ariadne-git-as-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('gitAsEnv', () => {
  it('changes nothing for a default identity that sets nothing', () => {
    expect(
      gitAsEnv(PERSONAL, {
        gitHubFolder: '/data/github/a1',
        inherited: { GH_TOKEN: 'mine', GIT_CONFIG_COUNT: '1' },
      }),
    ).toEqual({});
  });

  it('sets the author, the gh folder and the credential helper, and drops what would win', () => {
    const env = gitAsEnv(WORK, {
      gitHubFolder: '/data/github/a2',
      gh: '/opt/gh/bin/gh',
      platform: 'linux',
      inherited: {
        PATH: '/bin',
        GH_TOKEN: 'personal',
        github_token: 'personal',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'user.email',
        GIT_CONFIG_VALUE_0: 'me@home.example',
        GIT_AUTHOR_EMAIL: 'me@home.example',
      },
    });
    expect(env).toEqual({
      GH_TOKEN: undefined,
      github_token: undefined,
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: 'Thomas at Work',
      GIT_CONFIG_KEY_1: 'user.email',
      GIT_CONFIG_VALUE_1: 'thomas@work.example',
      GIT_CONFIG_KEY_2: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_2: '',
      GIT_CONFIG_KEY_3: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_3: "!'/opt/gh/bin/gh' auth git-credential",
      GIT_CONFIG_KEY_4: 'credential.https://github.com.username',
      GIT_CONFIG_VALUE_4: 'thomas-work',
      GIT_CONFIG_COUNT: '5',
      GIT_AUTHOR_EMAIL: undefined,
      GH_CONFIG_DIR: '/data/github/a2',
    });
  });

  it('keeps an identity other than the default off the computer’s GitHub, even with no account', () => {
    const env = gitAsEnv(
      { ...WORK, name: null, email: null, github: null },
      { gitHubFolder: '/data/github/a2', gh: '/gh', inherited: {} },
    );
    expect(env['GH_CONFIG_DIR']).toBe('/data/github/a2');
    expect(env['GIT_CONFIG_COUNT']).toBe('2');
    expect(pushAs({ ...WORK, github: null }, env).refusal).toMatch(
      /Work has no GitHub account/,
    );
    expect(pushAs(WORK, env).refusal).toBeUndefined();
    expect(pushAs(PERSONAL, {}).refusal).toBeUndefined();
  });

  it('quotes an SSH key path for the shell Git runs it in', () => {
    const env = gitAsEnv(
      { ...PERSONAL, sshKey: "C:\\Users\\Tom's\\.ssh\\work" },
      { gitHubFolder: undefined, inherited: {}, platform: 'win32' },
    );
    expect(env).toMatchObject({
      GIT_CONFIG_KEY_0: 'core.sshCommand',
      GIT_CONFIG_VALUE_0: `ssh -i 'C:/Users/Tom'\\''s/.ssh/work' -o IdentitiesOnly=yes`,
      GIT_CONFIG_COUNT: '1',
    });
    // The default identity with only a key keeps the computer's GitHub,
    // and the author the environment sets.
    expect(
      gitAsEnv(
        { ...PERSONAL, sshKey: '/k' },
        {
          gitHubFolder: undefined,
          inherited: {
            GIT_SSH_COMMAND: 'ssh -i other',
            GIT_AUTHOR_EMAIL: 'a@b',
          },
        },
      ),
    ).toMatchObject({ GIT_SSH_COMMAND: undefined });
    expect(
      'GIT_AUTHOR_EMAIL' in
        gitAsEnv(
          { ...PERSONAL, sshKey: '/k' },
          { gitHubFolder: undefined, inherited: { GIT_AUTHOR_EMAIL: 'a@b' } },
        ),
    ).toBe(false);
    expect(env['GH_CONFIG_DIR']).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'makes real Git commit as the identity and ask only gh for GitHub',
    () => {
      const home = join(dir, 'home');
      mkdirSync(home);
      const marker = join(dir, 'own-helper-asked');
      // The user's own config: another email and a helper of their own.
      writeFileSync(
        join(home, '.gitconfig'),
        `[user]\n\tname = Me\n\temail = me@home.example\n[credential]\n\thelper = "!f() { touch '${marker}'; echo username=me; echo password=personal; }; f"\n`,
      );
      const gh = join(dir, 'gh');
      writeFileSync(
        gh,
        `#!/bin/sh\necho "$GH_CONFIG_DIR" > '${join(dir, 'gh-folder')}'\necho username=thomas-work\necho password=from-gh\n`,
      );
      chmodSync(gh, 0o755);
      const inherited = {
        ...gitEnv(),
        HOME: home,
        GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_EMAIL: 'me@home.example',
      };
      const overlay = gitAsEnv(WORK, {
        gitHubFolder: join(dir, 'github'),
        gh,
        inherited,
      });
      const env: Record<string, string | undefined> = { ...inherited };
      for (const [key, value] of Object.entries(overlay))
        if (value === undefined) delete env[key];
        else env[key] = value;
      const run = (input: string, ...args: string[]) =>
        execFileSync('git', args, {
          cwd: dir,
          env,
          input,
          encoding: 'utf8',
        });
      const repo = join(dir, 'repo');
      run('', 'init', '-q', repo);
      writeFileSync(join(repo, 'a.txt'), 'a\n');
      run('', '-C', repo, 'add', '.');
      run('', '-C', repo, 'commit', '-q', '-m', 'One');
      expect(run('', '-C', repo, 'log', '--format=%an <%ae>|%cn <%ce>')).toBe(
        'Thomas at Work <thomas@work.example>|Thomas at Work <thomas@work.example>\n',
      );
      const filled = run(
        'protocol=https\nhost=github.com\n\n',
        'credential',
        'fill',
      );
      expect(filled).toContain('password=from-gh');
      expect(existsSync(marker)).toBe(false);
      // Other hosts still use the user's own helper.
      expect(
        run('protocol=https\nhost=gitlab.com\n\n', 'credential', 'fill'),
      ).toContain('password=personal');
    },
  );
});

describe('readGitAs and shownGit', () => {
  it('reads what a run stored, and nothing from before', () => {
    expect(readGitAs(JSON.stringify(WORK))).toEqual(WORK);
    expect(readGitAs(null)).toBeUndefined();
    expect(readGitAs('{')).toBeUndefined();
    expect(readGitAs('{"name":1}')).toBeUndefined();
  });

  it('shows the author and the GitHub account', () => {
    expect(shownGit(WORK)).toEqual({
      author: 'Thomas at Work <thomas@work.example>',
      github: 'thomas-work',
    });
    expect(shownGit({ ...WORK, name: null })).toEqual({
      author: '<thomas@work.example>',
      github: 'thomas-work',
    });
    expect(shownGit(PERSONAL)).toBeNull();
    expect(shownGit(undefined)).toBeNull();
  });
});
