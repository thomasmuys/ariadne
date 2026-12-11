import type {
  IdentitySetup,
  IdentitySuggestion,
  Project,
} from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { agentRuns } from '../db/schema.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { IdentityStore } from './store.ts';
import {
  pickSuggestion,
  pullRequestOwner,
  suggestIdentity,
} from './suggest.ts';

describe('pullRequestOwner', () => {
  it('reads the owner of a GitHub pull request’s address', () => {
    expect(pullRequestOwner('https://github.com/acme-corp/game/pull/12')).toBe(
      'acme-corp',
    );
    expect(
      pullRequestOwner('https://gitlab.com/acme/game/-/merge_requests/1'),
    ).toBeUndefined();
    expect(pullRequestOwner('https://github.com/-bad/game/pull/1')).toBe(
      undefined,
    );
  });
});

describe('pickSuggestion', () => {
  const known = new Map([
    ['personal', ['me']],
    ['work', ['me-work', 'Acme-Corp']],
    ['other', ['shared']],
    ['second', ['shared']],
  ]);

  it('suggests the one identity that knows the folder’s owner, in any case', () => {
    expect(
      pickSuggestion({ owners: ['acme-corp'], known, current: 'personal' }),
    ).toEqual({ identityId: 'work', owner: 'acme-corp' });
  });

  it('suggests nothing when the project already works as it', () => {
    expect(
      pickSuggestion({ owners: ['acme-corp'], known, current: 'work' }),
    ).toBeNull();
  });

  it('suggests nothing for an owner two identities know, or none does', () => {
    expect(
      pickSuggestion({
        owners: ['shared', 'stranger'],
        known,
        current: 'personal',
      }),
    ).toBeNull();
  });

  it('goes by the first folder whose owner settles it', () => {
    expect(
      pickSuggestion({
        owners: ['stranger', 'me-work'],
        known,
        current: 'personal',
      }),
    ).toEqual({ identityId: 'work', owner: 'me-work' });
  });
});

describe('suggestIdentity', () => {
  let database: OpenedDatabase;
  let store: IdentityStore;
  let workId: string;

  beforeEach(() => {
    database = openDatabase(':memory:');
    store = new IdentityStore({
      db: database.db,
      connections: { find: () => undefined },
    });
    workId = store
      .add('Work')
      .identities.find((one) => one.name === 'Work')!.id;
  });
  afterEach(() => database.close());

  const suggest = (remote: string | undefined, identityId: string | null) =>
    suggestIdentity(
      {
        db: database.db,
        identities: () => store.setup(),
        project: () => ({ identityId, folders: ['/game'] }),
        originOf: () => Promise.resolve(remote),
      },
      'project',
    );

  /** A run of `identity` that opened a pull request at `url`. */
  const openedPullRequest = (identity: string, url: string) => {
    const at = new Date().toISOString();
    database.db
      .insert(agentRuns)
      .values({
        id: url,
        folder: '/old',
        title: 'Fix',
        permissionMode: 'acceptEdits',
        status: 'done',
        identityId: identity,
        identityName: 'Work',
        pullRequestUrl: url,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  };

  it('suggests the identity whose runs opened pull requests under the owner', async () => {
    openedPullRequest(workId, 'https://github.com/acme-corp/site/pull/3');
    expect(await suggest('git@github.com:acme-corp/game.git', null)).toEqual({
      identityId: workId,
      owner: 'acme-corp',
    });
    // Already working as Work: nothing to suggest.
    expect(
      await suggest('git@github.com:acme-corp/game.git', workId),
    ).toBeNull();
  });

  it('suggests nothing for a folder off GitHub, or with no remote', async () => {
    openedPullRequest(workId, 'https://github.com/acme-corp/site/pull/3');
    expect(
      await suggest('https://gitlab.com/acme-corp/game.git', null),
    ).toBeNull();
    expect(await suggest(undefined, null)).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')(
  'identities.suggest over RPC',
  () => {
    const TOKEN = createHostToken();
    let dir: string;
    let host: RunningHost | undefined;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'ariadne-suggest-'));
    });
    afterEach(async () => {
      await host?.close();
      host = undefined;
      rmSync(dir, { recursive: true, force: true });
    });

    it('suggests Work once a folder of a repository on Work’s GitHub account is linked', async () => {
      const folder = join(dir, 'game');
      mkdirSync(folder);
      execFileSync('git', ['init', '-q'], { cwd: folder });
      execFileSync(
        'git',
        ['remote', 'add', 'origin', 'https://github.com/me-work/game.git'],
        { cwd: folder },
      );
      host = await startHost({
        token: TOKEN,
        databasePath: join(dir, 'workspace.db'),
        port: 0,
      });
      const app = await connectClient(host.url, TOKEN);
      const setup = result<IdentitySetup>(
        await app.call('identities.add', { name: 'Work' }),
      );
      const work = setup.identities.find((one) => one.name === 'Work')!;
      await app.call('identities.update', {
        id: work.id,
        git: { github: 'me-work' },
      });
      const project = result<Project>(
        await app.call('projects.create', { name: 'Game' }),
      );
      const ask = async () =>
        result<IdentitySuggestion | null>(
          await app.call('identities.suggest', { projectId: project.id }),
        );
      expect(await ask()).toBeNull();
      await app.call('projects.addFolder', { id: project.id, path: folder });
      expect(await ask()).toEqual({ identityId: work.id, owner: 'me-work' });
      // Picked: the project works as Work, so nothing is left to suggest.
      await app.call('projects.update', {
        id: project.id,
        identityId: work.id,
      });
      expect(await ask()).toBeNull();
    });
  },
);
