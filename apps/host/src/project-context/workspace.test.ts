import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { projectContextFeature } from './rpc.ts';

describe('a project workspace', () => {
  let scratch: string;
  let database: OpenedDatabase;
  let workspace: Workspace;

  /** Runs Git in `cwd` with a fixed identity, as CI machines may have none. */
  function git(cwd: string, ...args: string[]): void {
    execFileSync('git', args, {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Thomas',
        GIT_AUTHOR_EMAIL: 'thomas@example.com',
        GIT_COMMITTER_NAME: 'Thomas',
        GIT_COMMITTER_EMAIL: 'thomas@example.com',
      },
    });
  }

  function repository(name: string, branch: string): string {
    const folder = join(scratch, name);
    mkdirSync(folder);
    git(folder, 'init', '-q', '-b', branch);
    git(folder, 'commit', '--allow-empty', '-q', '-m', 'Start');
    return folder;
  }

  beforeAll(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-workspace-')));
    database = openDatabase(':memory:');
    workspace = openWorkspace(database.db, {});
  });
  afterAll(() => {
    database.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  function read(projectId: string) {
    const feature = projectContextFeature({
      workspace,
      clients: { broadcast: () => {} },
    });
    // The handler reads no connection.
    return feature.handlers['projects.workspace'](
      { projectId },
      undefined as never,
    );
  }

  it('says what each linked folder is: a repository on a branch, a plain folder, or gone', async () => {
    const game = repository('game', 'main');
    const server = join(repository('server', 'develop'), 'src');
    mkdirSync(server);
    const notes = join(scratch, 'notes');
    mkdirSync(notes);
    const gone = join(scratch, 'gone');
    mkdirSync(gone);
    const project = workspace.projects.create('Game', '', [
      game,
      server,
      notes,
      gone,
    ]);
    rmSync(gone, { recursive: true });

    expect(await read(project.id)).toEqual({
      projectId: project.id,
      git: true,
      folders: [
        { state: 'repository', path: game, root: game, branch: 'main' },
        {
          state: 'repository',
          path: server,
          root: join(scratch, 'server'),
          branch: 'develop',
        },
        { state: 'folder', path: notes },
        { state: 'missing', path: gone },
      ],
    });
  });

  it('has no branch while HEAD is detached', async () => {
    const tool = repository('tool', 'main');
    git(tool, 'checkout', '-q', '--detach');
    const project = workspace.projects.create('Tool', '', [tool]);
    expect((await read(project.id)).folders).toEqual([
      { state: 'repository', path: tool, root: tool, branch: null },
    ]);
  });

  it('is empty for a project with no linked folder', async () => {
    const project = workspace.projects.create('Book', '', []);
    expect(await read(project.id)).toEqual({
      projectId: project.id,
      git: true,
      folders: [],
    });
  });

  it('refuses a project that does not exist', async () => {
    await expect(
      read('5f1f9c9e-7f54-4a43-9d8a-1c1d1c1d1c1d'),
    ).rejects.toThrow();
  });
});
