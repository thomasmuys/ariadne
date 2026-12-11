import type { GitHubSignIn, IdentitySetup } from '@ariadne/contracts';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { GitHubSignIns } from './github-sign-in.ts';
import { IdentityStore } from './store.ts';

/**
 * `gh` as its sign-in behaves without a terminal: prints a one-time code
 * and the page, waits for the browser (here, for a `go` file), then keeps
 * the account in its folder. `api user` answers it; `auth logout` forgets
 * it. Notes any token it was started with.
 */
const dir = mkdtempSync(join(tmpdir(), 'github-sign-in-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const gh = join(dir, 'gh');
writeFileSync(
  gh,
  `#!/bin/sh
f="$GH_CONFIG_DIR"
case "$1 $2" in
  "auth login")
    echo "token=\${GH_TOKEN:-none} $*" > "$f/started"
    echo "! First copy your one-time code: ABCD-1234"
    echo "Open this URL to continue in your web browser: https://github.com/login/device"
    while [ ! -e "$f/go" ]; do sleep 0.05; done
    cp "$f/go" "$f/login"
    echo "✓ Logged in as $(cat "$f/login")" ;;
  "api user") cat "$f/login" 2>/dev/null || exit 4 ;;
  "auth logout") echo "$*" > "$f/logged-out"; rm -f "$f/login" ;;
esac
`,
);
chmodSync(gh, 0o755);

describe.skipIf(process.platform === 'win32')('GitHubSignIns', () => {
  let database: OpenedDatabase;
  let store: IdentityStore;
  let signIns: GitHubSignIns;
  let workId: string;
  let events: GitHubSignIn[];
  let changes: IdentitySetup[];
  let data: string;
  const token = process.env['GH_TOKEN'];

  beforeEach(() => {
    process.env['GH_TOKEN'] = 'inherited';
    data = mkdtempSync(join(dir, 'data-'));
    database = openDatabase(':memory:');
    store = new IdentityStore({
      db: database.db,
      connections: { find: () => undefined },
    });
    workId = store
      .add('Work')
      .identities.find((identity) => identity.name === 'Work')!.id;
    events = [];
    changes = [];
    signIns = new GitHubSignIns({
      store,
      dataFolder: data,
      emit: (signIn) => events.push(signIn),
      changed: (setup) => changes.push(setup),
      gh: () => Promise.resolve(gh),
    });
  });

  afterEach(() => {
    signIns.close();
    database.close();
    if (token === undefined) delete process.env['GH_TOKEN'];
    else process.env['GH_TOKEN'] = token;
  });

  const folder = () => join(data, 'github', workId);
  const ended = () =>
    new Promise<GitHubSignIn>((resolve) => {
      const check = setInterval(() => {
        const last = events.at(-1);
        if (last && last.state !== 'waiting') {
          clearInterval(check);
          resolve(last);
        }
      }, 20);
    });
  const printed = () =>
    new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (events.some((event) => event.url)) {
          clearInterval(check);
          resolve();
        }
      }, 20);
    });

  it('signs in in the identity’s own folder, shows the code, and takes the account', async () => {
    const started = await signIns.start(workId);
    expect(started).toMatchObject({ id: workId, state: 'waiting' });
    // A second start answers with the same sign-in.
    expect((await signIns.start(workId)).state).toBe('waiting');
    await printed();
    expect(events.at(-1)).toMatchObject({
      url: 'https://github.com/login/device',
      text: expect.stringContaining('one-time code: ABCD-1234'),
    });
    expect(readFileSync(join(folder(), 'started'), 'utf8')).toBe(
      'token=none auth login --web --hostname github.com --git-protocol https --skip-ssh-key\n',
    );
    writeFileSync(join(folder(), 'go'), 'me-work\n');
    expect(await ended()).toMatchObject({ state: 'done' });
    expect(store.resolve(workId).git.github).toBe('me-work');
    expect(
      changes.at(-1)?.identities.find((i) => i.id === workId)?.git,
    ).toMatchObject({ github: 'me-work' });
  });

  it('refuses another account than the identity’s, and signs it out again', async () => {
    store.update(workId, { git: { github: 'me-work' } });
    await signIns.start(workId);
    await printed();
    writeFileSync(join(folder(), 'go'), 'someone-else\n');
    const end = await ended();
    expect(end.state).toBe('failed');
    expect(end.text).toContain(
      'That signed in as someone-else, but Work works as me-work.',
    );
    expect(readFileSync(join(folder(), 'logged-out'), 'utf8')).toContain(
      '--user someone-else',
    );
    expect(store.resolve(workId).git.github).toBe('me-work');
  });

  it('signs out, and forgets a deleted identity’s folder', async () => {
    store.update(workId, { git: { github: 'me-work' } });
    await signIns.start(workId);
    await printed();
    writeFileSync(join(folder(), 'go'), 'me-work\n');
    await ended();
    await signIns.signOut(workId);
    expect(readFileSync(join(folder(), 'logged-out'), 'utf8')).toBe(
      'auth logout --hostname github.com --user me-work\n',
    );
    await signIns.forget(workId, 'me-work');
    expect(existsSync(folder())).toBe(false);
  });

  it('stops a sign-in on request', async () => {
    await signIns.start(workId);
    signIns.stop(workId);
    expect(events.at(-1)).toMatchObject({ state: 'stopped' });
  });
});
