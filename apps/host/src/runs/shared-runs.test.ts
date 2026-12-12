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
  useRunsFixture,
} from './runs-test-setup.ts';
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
});
