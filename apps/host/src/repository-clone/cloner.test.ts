import {
  MAX_PROJECT_FOLDERS,
  NO_GIT,
  type Identity,
  type Project,
  type RepositoryClone,
} from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { RpcError } from '../rpc.ts';
import { RepositoryCloner } from './cloner.ts';

const PROJECT_ID = '00000000-0000-4000-8000-00000000c101';
const IDENTITY: Identity = {
  id: '00000000-0000-4000-8000-00000000c1d1',
  name: 'Work',
  connections: {} as Identity['connections'],
  git: NO_GIT,
  browserProfile: null,
};

const dir = mkdtempSync(join(tmpdir(), 'ariadne-clone-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Git with a fixed identity and dates, so CI machines without one work. */
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' });

/** A bare repository on branch `trunk` with one commit, and `files` in it. */
function serve(name: string, files: Record<string, string>): void {
  const work = join(dir, `${name}-work`);
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'trunk');
  for (const [path, text] of Object.entries(files))
    writeFileSync(join(work, path), text);
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'first');
  git(dir, 'clone', '-q', '--bare', work, join(dir, 'server', `${name}.git`));
}

beforeAll(() => {
  mkdirSync(join(dir, 'server'));
  serve('game', { 'README.md': '# Game\n' });
  serve('art', {
    '.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n',
    'cover.psd': 'version https://git-lfs.github.com/spec/v1\n',
  });
});

/** The machine's own Git LFS, which its Git config may run as a filter. */
const REAL_LFS = (() => {
  try {
    return execFileSync('which', ['git-lfs'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
})();

/**
 * Puts a stand-in `git-lfs` first on PATH: `cases` (shell `case` arms) for
 * the calls a test is about, and the real one, if any, for filters.
 */
function fakeLfs(cases: string): void {
  const bin = mkdtempSync(join(dir, 'bin-'));
  const path = join(bin, 'git-lfs');
  const rest = REAL_LFS === '' ? 'cat' : `exec '${REAL_LFS}' "$@"`;
  writeFileSync(
    path,
    `#!/bin/sh\ncase "$1" in\n${cases}\n*) ${rest} ;;\nesac\n`,
  );
  chmodSync(path, 0o755);
  vi.stubEnv('PATH', `${bin}${delimiter}${process.env['PATH'] ?? ''}`);
}
afterEach(() => vi.unstubAllEnvs());

interface Setup {
  cloner: RepositoryCloner;
  told: RepositoryClone[][];
  linked: { path: string; url: string; defaultBranch: string | null }[];
  code: string;
  project: Project;
  ended: number;
}

function setup({ linkFails = false } = {}): Setup {
  const code = mkdtempSync(join(dir, 'code-'));
  const project = {
    id: PROJECT_ID,
    identityId: IDENTITY.id,
    archivedAt: null,
    folders: [],
  } as unknown as Project;
  const state: Setup = {
    cloner: undefined as unknown as RepositoryCloner,
    told: [],
    linked: [],
    code,
    project,
    ended: 0,
  };
  state.cloner = new RepositoryCloner({
    projects: {
      get: () => project,
      linkClone: (_id, path, cloned) => {
        if (linkFails) throw new RpcError('bad_request', 'Project not found');
        state.linked.push({ path, ...cloned });
        return project;
      },
    },
    identities: {
      resolve: () => IDENTITY,
      setup: () => ({ identities: [IDENTITY], defaultId: IDENTITY.id }),
    },
    // Sends https://example.test/… to the bare repositories here.
    gitEnvOf: () => ({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.file://${join(dir, 'server')}/.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://example.test/team/',
    }),
    changed: (clones) => state.told.push(clones),
    begin: () => () => (state.ended += 1),
    codeFolder: code,
    extraProtocols: ['file'],
    progressEveryMs: 0,
  });
  return state;
}

/** The clone once it ended. */
async function ended(state: Setup, id: string): Promise<RepositoryClone> {
  await vi.waitFor(
    () => {
      const clone = state.cloner.list().find((each) => each.id === id);
      expect(clone?.state).not.toBe('cloning');
    },
    { timeout: 10_000 },
  );
  return state.cloner.list().find((each) => each.id === id)!;
}

const phasesTold = (state: Setup, id: string) => [
  ...new Set(
    state.told.flatMap((list) =>
      list.filter((clone) => clone.id === id).map((clone) => clone.phase),
    ),
  ),
];

describe('RepositoryCloner', () => {
  it('clones as the identity, tells each phase, and links the folder with its default branch', async () => {
    const state = setup();
    // ~/Code may not be there yet.
    rmSync(state.code, { recursive: true });
    const folder = join(state.code, 'game');
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/game.git',
      folder,
    );
    expect(started).toMatchObject({
      state: 'cloning',
      phase: 'starting',
      name: 'game',
      identityName: 'Work',
    });
    const clone = await ended(state, started.id);
    expect(clone).toMatchObject({
      state: 'done',
      defaultBranch: 'trunk',
      problem: null,
      warning: null,
    });
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toBe('# Game\n');
    expect(state.linked).toEqual([
      {
        path: folder,
        url: 'https://example.test/team/game.git',
        defaultBranch: 'trunk',
      },
    ]);
    expect(phasesTold(state, started.id)).toEqual(
      expect.arrayContaining(['starting', 'receiving', 'linking']),
    );
    expect(state.ended).toBe(1);
  });

  it('fetches Git LFS files after the checkout, as a phase of its own', async () => {
    fakeLfs(
      'pull) echo "Downloading LFS objects:  50% (1/2), 1.0 MB | 512 KB/s" >&2 ;;\nversion|install) exit 0 ;;',
    );
    const state = setup();
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/art',
      join(state.code, 'art'),
    );
    const clone = await ended(state, started.id);
    expect(clone.problem).toBeNull();
    expect(clone).toMatchObject({ state: 'done', warning: null });
    expect(phasesTold(state, started.id)).toContain('lfs');
    const lfs = state.told
      .flat()
      .find(
        (each) =>
          each.id === started.id &&
          each.phase === 'lfs' &&
          each.percent !== null,
      );
    expect(lfs).toMatchObject({ percent: 50, detail: '1.0 MB, 512 KB/s' });
  });

  it('warns when the repository uses Git LFS and it is not installed', async () => {
    fakeLfs('version) exit 1 ;;');
    const state = setup();
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/art',
      join(state.code, 'art'),
    );
    const clone = await ended(state, started.id);
    expect(clone.state).toBe('done');
    expect(clone.warning).toMatch(/Git LFS, which is not installed/);
  });

  it('cancels a clone and removes the folder it made, but keeps an empty folder that was there', async () => {
    fakeLfs('pull) sleep 30 ;;\nversion|install) exit 0 ;;');
    const state = setup();
    const made = join(state.code, 'made', 'art');
    const kept = join(state.code, 'kept');
    mkdirSync(kept);
    for (const folder of [made, kept]) {
      const started = await state.cloner.start(
        PROJECT_ID,
        'https://example.test/team/art',
        folder,
      );
      await vi.waitFor(
        () =>
          expect(
            state.cloner.list().find((c) => c.id === started.id)?.phase,
          ).toBe('lfs'),
        { timeout: 10_000 },
      );
      const cancelled = await state.cloner.cancel(started.id);
      expect(cancelled).toMatchObject({ state: 'cancelled', problem: null });
    }
    expect(existsSync(made)).toBe(false);
    expect(readdirSync(kept)).toEqual([]);
    expect(state.linked).toEqual([]);
    expect(state.ended).toBe(2);
  });

  it('says plainly when the identity can’t get the repository, and cleans up', async () => {
    const state = setup();
    const folder = join(state.code, 'secret');
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/secret',
      folder,
    );
    const clone = await ended(state, started.id);
    expect(clone.state).toBe('failed');
    expect(clone.problem).toEqual({
      kind: 'access',
      message:
        'Work can’t get secret from example.test. The repository may be private or the address wrong, or Work may need to sign in to example.test.',
    });
    expect(existsSync(folder)).toBe(false);
  });

  it('keeps the finished folder when the project went meanwhile', async () => {
    const state = setup({ linkFails: true });
    const folder = join(state.code, 'game');
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/game.git',
      folder,
    );
    const clone = await ended(state, started.id);
    expect(clone.problem?.kind).toBe('project');
    expect(existsSync(join(folder, 'README.md'))).toBe(true);
  });

  it('refuses a folder that holds files, an archived project and an address Git must not get', async () => {
    const state = setup();
    const full = join(state.code, 'full');
    mkdirSync(full);
    writeFileSync(join(full, 'notes.txt'), 'mine');
    await expect(
      state.cloner.start(PROJECT_ID, 'https://example.test/team/game', full),
    ).rejects.toThrow(/already holds files/);
    await expect(
      state.cloner.start(
        PROJECT_ID,
        'ext::sh -c touch% /tmp/x',
        join(state.code, 'x'),
      ),
    ).rejects.toThrow(/https or SSH address/);
    state.project.archivedAt = '2026-01-01T00:00:00.000Z';
    await expect(
      state.cloner.start(PROJECT_ID, 'team/game', join(state.code, 'y')),
    ).rejects.toThrow(/Restore the project/);
    expect(readFileSync(join(full, 'notes.txt'), 'utf8')).toBe('mine');
  });

  it('suggests ~/Code/<name>, or the next free name past a folder that holds files', async () => {
    const state = setup();
    expect(await state.cloner.target(PROJECT_ID, 'game')).toEqual({
      folder: join(state.code, 'game'),
      taken: false,
      identityName: 'Work',
      github: null,
    });
    mkdirSync(join(state.code, 'game'));
    writeFileSync(join(state.code, 'game', 'a'), '');
    expect((await state.cloner.target(PROJECT_ID, 'game')).folder).toBe(
      join(state.code, 'game-2'),
    );
    const parent = mkdtempSync(join(dir, 'parent-'));
    expect((await state.cloner.target(PROJECT_ID, 'game', parent)).folder).toBe(
      join(parent, 'game'),
    );
  });

  it('refuses a second clone into a folder another clone is filling', async () => {
    fakeLfs('pull) sleep 30 ;;\nversion|install) exit 0 ;;');
    const state = setup();
    const folder = join(state.code, 'art');
    const [first, second] = await Promise.allSettled([
      state.cloner.start(PROJECT_ID, 'https://example.test/team/art', folder),
      state.cloner.start(PROJECT_ID, 'https://example.test/team/art', folder),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    await expect(
      state.cloner.start(
        PROJECT_ID,
        'https://example.test/team/game',
        join(folder, 'inside'),
      ),
    ).rejects.toThrow(/Another clone is going into that folder/);
    await state.cloner.close();
    expect(existsSync(folder)).toBe(false);
  });

  it('cancels every clone and cleans up when the host closes', async () => {
    fakeLfs('pull) sleep 30 ;;\nversion|install) exit 0 ;;');
    const state = setup();
    const folder = join(state.code, 'closing');
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/art',
      folder,
    );
    await vi.waitFor(
      () =>
        expect(
          state.cloner.list().find((c) => c.id === started.id)?.phase,
        ).toBe('lfs'),
      { timeout: 10_000 },
    );
    await state.cloner.close();
    expect(existsSync(folder)).toBe(false);
    expect(state.ended).toBe(1);
    await expect(
      state.cloner.start(PROJECT_ID, 'team/game', join(state.code, 'late')),
    ).rejects.toThrow(/closing/);
  });

  it('refuses a clone when the project already links as many folders as it can', async () => {
    const state = setup();
    Object.assign(state.project, {
      folders: Array.from({ length: MAX_PROJECT_FOLDERS }, (_, n) => ({
        path: join(state.code, `linked-${String(n)}`),
      })),
    });
    await expect(
      state.cloner.start(PROJECT_ID, 'team/game', join(state.code, 'more')),
    ).rejects.toThrow(/at most/);
    expect(existsSync(join(state.code, 'more'))).toBe(false);
  });

  it('dismisses an ended clone, not one still working', async () => {
    const state = setup();
    const started = await state.cloner.start(
      PROJECT_ID,
      'https://example.test/team/secret',
      join(state.code, 'secret'),
    );
    await ended(state, started.id);
    state.cloner.dismiss(started.id);
    expect(state.cloner.list()).toEqual([]);
    expect(state.told.at(-1)).toEqual([]);
  });
});
