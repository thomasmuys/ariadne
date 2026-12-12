import type { HostEvent } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { recordChanges, type NewChange } from '../conversations/changes.ts';
import { undoChange } from '../conversations/undo.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { FileStore } from '../files/store.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { SharedFolders } from '../project-context/shared-folder.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { sharedFileFeature } from './rpc.ts';

/** A one-pixel PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let dir: string;
let database: OpenedDatabase;
let stores: {
  db: OpenedDatabase['db'];
  pages: PageStore;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
};
let projects: ProjectStore;
let folders: SharedFolders;
let feature: ReturnType<typeof sharedFileFeature>;
let recorded: NewChange[];
let changed: string[];
let client: Client;
let game: string;
let root: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-shared-tools-'));
  database = openDatabase(':memory:');
  const pages = new PageStore(database.db);
  const tasks = new TaskStore(database.db);
  stores = {
    db: database.db,
    pages,
    tasks,
    artifacts: new ArtifactStore(database.db),
    comments: new CommentStore(database.db),
  };
  projects = new ProjectStore(database.db, pages, tasks);
  folders = new SharedFolders({
    db: database.db,
    projects,
    documentsFolder: join(dir, 'Documents'),
    dataFolder: join(dir, 'data'),
  });
  changed = [];
  feature = sharedFileFeature({
    workspace: { sharedFolders: folders, files: new FileStore(database.db) },
    clients: {
      broadcast: (event: HostEvent) => {
        if (event.event === 'sharedFiles.changed')
          changed.push(event.data.projectId);
      },
    },
  } as never);
  game = projects.create('Game', '', []).id;
  const made = await folders.make(game);
  if (made.state !== 'ready') throw new Error('no shared folder');
  root = made.path;
  recorded = [];
  const server = workspaceServer({
    ...stores,
    projects,
    sharedFolders: folders,
    sharedFiles: feature.agentTools.sharedFiles,
    around: recordChanges(stores, (change) => recorded.push(change)),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await feature.close?.();
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A tool's answer as text, and whether it failed. */
async function call(
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; failed: boolean }> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text?: string }[];
    isError?: boolean;
  };
  return {
    text: result.content.map((part) => part.text ?? '').join('\n'),
    failed: result.isError === true,
  };
}

/** Takes back the last change the chat recorded. */
const undoLast = () => {
  const change = recorded.at(-1)!;
  return undoChange(
    { ...stores, sharedFiles: feature.agentTools.sharedFiles.files },
    { targetId: change.ref.id, undo: change.undo },
  );
};

describe('shared file tools', () => {
  it('lists the shared folder and a folder inside it, by its place in it', async () => {
    mkdirSync(join(root, 'reports'));
    writeFileSync(join(root, 'reports', 'week 1.md'), 'one');
    writeFileSync(join(root, 'notes.md'), 'hello');
    const top = await call('list_shared_files', { project: 'Game' });
    expect(top.failed).toBe(false);
    expect(top.text).toContain(`Shared folder of Game: ${root}`);
    expect(top.text).toMatch(
      /- reports\/ \(folder\)\n- notes\.md · 1 KB · added /,
    );
    const inside = await call('list_shared_files', {
      project: game,
      folder: 'reports',
    });
    expect(inside.text).toContain('In reports/:');
    expect(inside.text).toContain('- reports/week 1.md');
  });

  it('says when a project has no shared folder, and refuses paths outside it', async () => {
    projects.create('Book', '', []);
    const none = await call('list_shared_files', { project: 'Book' });
    expect(none).toEqual({
      failed: true,
      text: 'Book has no shared folder yet. The user can make one from Shared files on the project’s home.',
    });
    writeFileSync(join(dir, 'secret.txt'), 'x');
    const outside = await call('read_shared_file', {
      project: 'Game',
      path: join(dir, 'secret.txt'),
    });
    expect(outside.failed).toBe(true);
    const climbing = await call('read_shared_file', {
      project: 'Game',
      path: '../../secret.txt',
    });
    expect(climbing).toEqual({
      failed: true,
      text: `${join(dir, 'Documents', 'secret.txt')} is not in this project's folders.`,
    });
  });

  it('reads a text file, and says a picture or a program can’t be read', async () => {
    writeFileSync(join(root, 'plan.md'), '# Plan\nShip it.');
    writeFileSync(join(root, 'shot.png'), PNG);
    writeFileSync(join(root, 'tool.bin'), Buffer.from([0, 1, 2, 3]));
    expect(
      await call('read_shared_file', { project: 'Game', path: 'plan.md' }),
    ).toEqual({
      failed: false,
      text: 'plan.md:\n\n# Plan\nShip it.',
    });
    const picture = await call('read_shared_file', {
      project: 'Game',
      path: 'shot.png',
    });
    expect(picture.failed).toBe(true);
    expect(picture.text).toContain('is a picture');
    const program = await call('read_shared_file', {
      project: 'Game',
      path: 'tool.bin',
    });
    expect(program).toEqual({
      failed: true,
      text: 'tool.bin can’t be read: It is not text.',
    });
  });

  it('adds a text file under a free name, never over one, with Undo', async () => {
    writeFileSync(join(root, 'summary.md'), 'the user’s own');
    const added = await call('add_shared_file', {
      project: 'Game',
      name: 'summary.md',
      text: 'From the chat',
    });
    expect(added.text).toContain('Wrote summary 2.md');
    expect(readFileSync(join(root, 'summary.md'), 'utf8')).toBe(
      'the user’s own',
    );
    expect(readFileSync(join(root, 'summary 2.md'), 'utf8')).toBe(
      'From the chat',
    );
    expect(changed).toContain(game);
    expect(recorded.map((c) => [c.ref, c.summary, c.undo.kind])).toEqual([
      [
        { kind: 'file', id: join(root, 'summary 2.md'), title: 'summary 2.md' },
        'Added to shared files',
        'shared-file-added',
      ],
    ]);
    await undoLast();
    expect(existsSync(join(root, 'summary 2.md'))).toBe(false);
    expect(existsSync(join(root, 'summary.md'))).toBe(true);
    // Already gone is as good as undone.
    await expect(undoLast()).resolves.toBeUndefined();
  });

  it('leaves a file the user changed since when its add is undone', async () => {
    await call('add_shared_file', {
      project: 'Game',
      name: 'notes.md',
      text: 'draft',
    });
    writeFileSync(join(root, 'notes.md'), 'draft, edited by the user');
    await expect(undoLast()).rejects.toThrow(
      'Could not undo that: notes.md was changed since. Delete it in Shared files instead.',
    );
    expect(readFileSync(join(root, 'notes.md'), 'utf8')).toBe(
      'draft, edited by the user',
    );
  });

  it('keeps an add undoable while the shared folder or the file is out of reach', async () => {
    await call('add_shared_file', {
      project: 'Game',
      name: 'notes.md',
      text: 'draft',
    });
    const path = join(root, 'notes.md');
    // A Delete waiting for its Undo hides the file: the chat's Undo waits.
    const token = await feature.agentTools.sharedFiles.files.delete(game, [
      path,
    ]);
    await expect(undoLast()).rejects.toThrow('is being moved to the trash');
    feature.agentTools.sharedFiles.files.undoDelete(token);
    // Sharing stopped: refused, so the row can be tried again later.
    await folders.set(game, null);
    await expect(undoLast()).rejects.toThrow('no shared folder yet');
    expect(existsSync(path)).toBe(true);
    await folders.set(game, root);
    await undoLast();
    expect(existsSync(path)).toBe(false);
  });

  it('makes a folder and writes into it; undo removes the folder only while empty', async () => {
    const made = await call('new_shared_folder', {
      project: 'Game',
      name: 'Interviews',
    });
    expect(made.text).toContain('Made the folder Interviews/');
    const folderUndo = recorded.at(-1)!;
    const inside = await call('add_shared_file', {
      project: 'Game',
      name: 'one.md',
      text: '1',
      folder: 'Interviews',
    });
    expect(inside.text).toContain('Wrote Interviews/one.md');
    await expect(
      undoChange(
        { ...stores, sharedFiles: feature.agentTools.sharedFiles.files },
        { targetId: folderUndo.ref.id, undo: folderUndo.undo },
      ),
    ).rejects.toThrow(/something was put in Interviews since/);
    await undoLast();
    await undoChange(
      { ...stores, sharedFiles: feature.agentTools.sharedFiles.files },
      { targetId: folderUndo.ref.id, undo: folderUndo.undo },
    );
    expect(existsSync(join(root, 'Interviews'))).toBe(false);
  });

  it('renames a file, refuses a taken name, and undo puts the old name back', async () => {
    writeFileSync(join(root, 'draft.md'), 'x');
    writeFileSync(join(root, 'final.md'), 'y');
    const taken = await call('rename_shared_file', {
      project: 'Game',
      path: 'draft.md',
      name: 'final.md',
    });
    expect(taken).toEqual({
      failed: true,
      text: 'There is already a “final.md” in that folder.',
    });
    const renamed = await call('rename_shared_file', {
      project: 'Game',
      path: 'draft.md',
      name: 'chapter 1.md',
    });
    expect(renamed.text).toBe('Renamed draft.md to chapter 1.md.');
    expect(recorded.at(-1)?.summary).toBe('Renamed “draft.md” to');
    await undoLast();
    expect(existsSync(join(root, 'draft.md'))).toBe(true);
    expect(existsSync(join(root, 'chapter 1.md'))).toBe(false);
  });
});

describe('attaching a shared file to a question', () => {
  const attach = (path: string) =>
    feature.handlers['sharedFiles.attach'](
      { projectId: game, path: join(root, path) },
      undefined as never,
    );

  it('stores a text file, a picture or a PDF, saying how it is read', async () => {
    writeFileSync(join(root, 'notes.md'), 'hello');
    writeFileSync(join(root, 'shot.png'), PNG);
    expect(await attach('notes.md')).toMatchObject({
      name: 'notes.md',
      type: 'text',
      size: 5,
    });
    expect(await attach('shot.png')).toMatchObject({
      name: 'shot.png',
      type: 'picture',
    });
  });

  it('refuses a file it can’t read, a folder, and one outside the folder', async () => {
    writeFileSync(join(root, 'tool.bin'), Buffer.from([0, 1, 2]));
    mkdirSync(join(root, 'shots'));
    writeFileSync(join(dir, 'secret.txt'), 'x');
    await expect(attach('tool.bin')).rejects.toThrow(/tool\.bin can't be read/);
    await expect(attach('shots')).rejects.toThrow(/is not a file/);
    await expect(
      feature.handlers['sharedFiles.attach'](
        { projectId: game, path: join(dir, 'secret.txt') },
        undefined as never,
      ),
    ).rejects.toThrow();
  });
});
