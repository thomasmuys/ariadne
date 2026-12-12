import { describe, expect, it } from 'vitest';
import { CLONE_ADDRESS_HELP, cloneAddress } from './repository-clone.ts';

describe('cloneAddress', () => {
  it('takes https, SSH and owner/name addresses, and names the folder', () => {
    expect(cloneAddress(' https://github.com/acme/game.git ')).toEqual({
      url: 'https://github.com/acme/game.git',
      name: 'game',
      host: 'github.com',
    });
    expect(cloneAddress('acme/game')).toEqual({
      url: 'https://github.com/acme/game',
      name: 'game',
      host: 'github.com',
    });
    expect(cloneAddress('git@gitlab.com:team/sub/tool.git')).toEqual({
      url: 'git@gitlab.com:team/sub/tool.git',
      name: 'tool',
      host: 'gitlab.com',
    });
    expect(
      cloneAddress('ssh://git@example.com:2222/srv/site.git'),
    ).toMatchObject({
      name: 'site',
      host: 'example.com',
    });
  });

  it('takes a link to a file on GitHub as its repository', () => {
    expect(
      cloneAddress('https://github.com/acme/game/blob/main/README.md?plain=1'),
    ).toEqual({
      url: 'https://github.com/acme/game',
      name: 'game',
      host: 'github.com',
    });
  });

  it('refuses addresses Git must not get: other transports, options, local paths', () => {
    for (const typed of [
      'ext::sh -c touch% /tmp/pwned',
      'file:///etc',
      '/home/me/repo',
      '--upload-pack=touch /tmp/x',
      'ftp://example.com/repo.git',
      'https://github.com/acme/game x',
      '-oProxyCommand=touch@example.com:acme/game',
      'git@-oProxyCommand=x:acme/game',
      'git@example.com:-x/game',
      'ssh://-oProxyCommand=x@example.com/acme/game',
      'ssh://%2DoProxyCommand=x@example.com/acme/game',
    ])
      expect(cloneAddress(typed)).toBe(CLONE_ADDRESS_HELP);
    expect(cloneAddress('')).toBe('Type the repository’s address.');
  });

  it('refuses a token in the address, and an address that names no repository', () => {
    expect(cloneAddress('https://me:ghp_secret@github.com/acme/game')).toMatch(
      /Leave the password or token out/,
    );
    expect(cloneAddress('https://ghp_secret@github.com/acme/game')).toMatch(
      /Leave the password or token out/,
    );
    expect(cloneAddress('https://example.com/')).toMatch(
      /doesn’t name a repository/,
    );
    expect(cloneAddress('https://example.com/..')).toMatch(
      /doesn’t name a repository/,
    );
  });

  it('makes a name every system can use as a folder', () => {
    expect(cloneAddress('https://example.com/a/b%3Ac.git')).toMatchObject({
      name: 'b-c',
    });
  });
});
