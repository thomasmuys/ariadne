import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SharedFolders } from '../project-context/shared-folder.ts';
import { fakeAcp, says } from './acp-stand-in.ts';
import { fakeCodex } from './codex-stand-in.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  settled,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';
import {
  SESSION,
  SIGNED_IN,
  cloudRepository,
  standIn,
} from './cloud-test-setup.ts';
import { sharedMissingText } from './session/session-text.ts';

useRunsFixture();

/** The project's shared folder, made and shared. */
async function shared(): Promise<{ store: SharedFolders; path: string }> {
  const store = new SharedFolders({
    db: database.db,
    projects,
    documentsFolder: join(dir, 'Documents'),
  });
  const state = await store.make(projectId);
  if (state.state !== 'ready') throw new Error('not made');
  return { store, path: state.path };
}

const done = () =>
  fakeClaude(() => [assistant({ type: 'text', text: 'Done' })]);

describe('runs and the project’s shared folder', () => {
  it('gives Claude Code the shared folder to read and write, and tells it where', async () => {
    const { store, path } = await shared();
    const claude = done();
    const runs = create(claude, { sharedFolders: store });
    const { id } = await runs.start({
      projectId,
      prompt: 'Write the report',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(path).toBe(join(dir, 'Documents', 'Ariadne', 'Game'));
    expect(claude.calls[0]?.cwd).toBe(folder);
    expect(claude.calls[0]?.additionalDirectories).toEqual([path]);
    const append = (claude.calls[0]?.systemPrompt as { append?: string })
      .append;
    expect(append).toContain('## Shared files');
    expect(append).toContain(path);
    expect(run.told?.sharedFolder).toEqual({ path, state: 'sent' });
  });

  it('starts without a shared folder that is gone, and says so', async () => {
    const { store, path } = await shared();
    rmSync(path, { recursive: true });
    const claude = done();
    const runs = create(claude, { sharedFolders: store });
    const { id } = await runs.start({
      projectId,
      prompt: 'Write the report',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(claude.calls[0]?.additionalDirectories).toEqual([]);
    expect(claude.calls[0]?.systemPrompt).not.toHaveProperty('append');
    expect(run.told?.sharedFolder).toEqual({ path, state: 'missing' });
    const { events } = runs.read(id);
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'note', text: sharedMissingText(path) }),
    );
  });

  it('runs agents in the shared folder of a project with no linked folder', async () => {
    const { store, path } = await shared();
    const book = projects.create('Book', '', []).id;
    const own = await store.make(book);
    const claude = done();
    const runs = create(claude, { sharedFolders: store });
    await expect(
      runs.start({ projectId: book, prompt: 'x', permissionMode: 'ask' }),
    ).resolves.toBeDefined();
    if (own.state !== 'ready') throw new Error('not made');
    const { id } = runs.list({ projectId: book })[0]!;
    await settled(runs, id);
    expect(claude.calls[0]?.cwd).toBe(own.path);
    // Nothing to add: it works in the shared folder.
    expect(claude.calls[0]?.additionalDirectories).toEqual([]);
    expect(own.path).not.toBe(path);
  });

  it('refuses a run in a project with neither a linked nor a shared folder', async () => {
    const book = projects.create('Book', '', []).id;
    const runs = create(done());
    await expect(
      runs.start({ projectId: book, prompt: 'x', permissionMode: 'ask' }),
    ).rejects.toThrow(/shared folder/);
  });

  it('gives Codex the shared folder as a writable root', async () => {
    const { store, path } = await shared();
    const codex = fakeCodex(() => {});
    const runs = create(done(), {
      sharedFolders: store,
      codex: {
        path: () => Promise.resolve('/found/codex'),
        spawn: codex.spawn,
      },
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix',
      harness: 'codex',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    const params = codex.sent('thread/start')[0]?.params as {
      config?: unknown;
      developerInstructions?: string;
    };
    expect(params.config).toEqual({
      sandbox_workspace_write: { writable_roots: [path] },
    });
    expect(params.developerInstructions).toContain(path);
  });

  it('gives an ACP agent the shared folder only when it takes extra folders', async () => {
    const { store, path } = await shared();
    mkdirSync(join(dir, '.gemini'));
    writeFileSync(
      join(dir, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"oauth-personal"}}}',
    );
    writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '{"x":1}');
    for (const takes of [true, false]) {
      const agent = fakeAcp((text, tools) => says(tools, `Did ${text}`), {
        additionalDirectories: takes,
      });
      const runs = create(
        fakeClaude(() => []),
        {
          sharedFolders: store,
          acp: { find: agent.find, spawn: agent.spawn, home: dir },
        },
      );
      const { id } = await runs.start({
        projectId,
        prompt: 'Fix',
        harness: 'gemini',
        permissionMode: 'ask',
      });
      await settled(runs, id);
      const params = agent.sent('session/new')[0]?.params;
      if (takes) expect(params?.['additionalDirectories']).toEqual([path]);
      else expect(params).not.toHaveProperty('additionalDirectories');
      const prompt = agent.sent('session/prompt')[0]?.params['prompt'] as {
        text: string;
      }[];
      expect(prompt[0]?.text).toContain(path);
      await runs.close();
    }
  });

  it('gives a queued run the shared folder when its turn comes', async () => {
    const { store, path } = await shared();
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args],
        { cwd: folder, stdio: 'ignore' },
      );
    git('init', '-q', '-b', 'main');
    writeFileSync(join(folder, 'README.md'), 'Game\n');
    git('add', '.');
    git('commit', '-q', '-m', 'Start');
    const claude = done();
    const runs = create(claude, {
      sharedFolders: store,
      worktrees: join(dir, 'worktrees'),
    });
    const { id, status } = await runs.start({
      projectId,
      prompt: 'Write the report',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    expect(status).toBe('queued');
    await until(runs, () => runs.get(id).status === 'done');
    const run = runs.get(id);
    expect(claude.calls[0]?.cwd).not.toBe(folder);
    expect(claude.calls[0]?.additionalDirectories).toEqual([path]);
    expect(run.told?.sharedFolder).toEqual({ path, state: 'sent' });
  });

  it.skipIf(process.platform === 'win32')(
    'records that a cloud run can’t reach the shared folder',
    async () => {
      const { store, path } = await shared();
      cloudRepository();
      projects.update(projectId, { cloudRuns: true });
      const claude = standIn(SIGNED_IN);
      const runs = create(
        fakeClaude(() => []),
        { claudePath: claude.path, sharedFolders: store },
      );
      const { id } = await runs.start({
        projectId,
        prompt: 'Make the jump higher',
        permissionMode: 'acceptEdits',
        where: 'cloud',
      });
      await until(runs, () => runs.get(id).status === 'cloud');
      expect(runs.get(id)).toMatchObject({ sessionId: SESSION });
      expect(runs.get(id).told?.sharedFolder).toEqual({
        path,
        state: 'cloud',
      });
    },
  );

  it('tells a resumed ACP agent when the shared folder changed', async () => {
    mkdirSync(join(dir, '.gemini'));
    writeFileSync(
      join(dir, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"oauth-personal"}}}',
    );
    writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '{"x":1}');
    const store = new SharedFolders({
      db: database.db,
      projects,
      documentsFolder: join(dir, 'Documents'),
    });
    const agent = fakeAcp((text, tools) => says(tools, `Did ${text}`), {
      additionalDirectories: true,
    });
    const runs = create(
      fakeClaude(() => []),
      {
        sharedFolders: store,
        acp: { find: agent.find, spawn: agent.spawn, home: dir },
      },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix',
      harness: 'gemini',
      permissionMode: 'ask',
    });
    expect((await settled(runs, id)).told?.sharedFolder).toBeNull();
    const made = await store.make(projectId);
    if (made.state !== 'ready') throw new Error('not made');
    await runs.reply(id, 'the rest');
    const run = await settled(runs, id);
    expect(agent.sent('session/resume')[0]?.params).toMatchObject({
      additionalDirectories: [made.path],
    });
    const prompt = agent.sent('session/prompt')[1]?.params['prompt'] as {
      text: string;
    }[];
    expect(prompt[0]?.text).toContain('changed this project’s shared folder');
    expect(prompt[0]?.text).toContain(made.path);
    expect(run.told?.sharedFolder).toEqual({
      path: made.path,
      state: 'sent',
    });

    // Stopping sharing tells it to stop using it.
    await store.set(projectId, null);
    await runs.reply(id, 'and more');
    await settled(runs, id);
    const last = agent.sent('session/prompt')[2]?.params['prompt'] as {
      text: string;
    }[];
    expect(last[0]?.text).toContain('you have none now');
    expect(runs.get(id).told?.sharedFolder).toBeNull();
    await runs.close();
  });
});
