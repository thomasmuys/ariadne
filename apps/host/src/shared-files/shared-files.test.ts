import type { HostEvent } from '@ariadne/contracts';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import type { Connection } from '../host-feature.ts';
import { PageStore } from '../pages.ts';
import { SharedFolders } from '../project-context/shared-folder.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { DELETE_HOLD_MS } from './pending-deletes.ts';
import { sharedFileFeature } from './rpc.ts';
import { SharedFiles } from './shared-files.ts';

/** A one-pixel PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let dir: string;
let database: OpenedDatabase;
let folders: SharedFolders;
let files: SharedFiles;
let changes: { projectId: string; error?: string }[];
let game: string;
let root: string;
let clock: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-shared-files-'));
  database = openDatabase(':memory:');
  const pages = new PageStore(database.db);
  const projects = new ProjectStore(
    database.db,
    pages,
    new TaskStore(database.db),
  );
  clock = Date.now();
  folders = new SharedFolders({
    db: database.db,
    projects,
    documentsFolder: join(dir, 'Documents'),
    dataFolder: join(dir, 'data'),
    now: () => clock,
  });
  changes = [];
  files = new SharedFiles({
    folders,
    changed: (projectId, error) =>
      changes.push(error === undefined ? { projectId } : { projectId, error }),
  });
  game = projects.create('Game', '', []).id;
  const made = await folders.make(game);
  if (made.state !== 'ready') throw new Error('no shared folder');
  root = made.path;
});

afterEach(async () => {
  await files.close();
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

const names = async (path?: string) =>
  (await files.list(game, path)).entries.map((entry) => entry.name);

describe('listing a shared folder', () => {
  it('lists folders first, then files, by name, without system files', async () => {
    mkdirSync(join(root, 'shots'));
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, 'notes 10.md'), 'ten');
    writeFileSync(join(root, 'notes 9.md'), 'nine');
    writeFileSync(join(root, '.DS_Store'), '');
    const listing = await files.list(game);
    expect(listing.root).toBe(root);
    expect(listing.path).toBe(root);
    expect(listing.entries.map((e) => [e.name, e.kind, e.size])).toEqual([
      ['shots', 'folder', undefined],
      ['notes 9.md', 'file', 4],
      ['notes 10.md', 'file', 3],
    ]);
  });

  it('lists a folder inside it, and refuses one outside', async () => {
    mkdirSync(join(root, 'shots'));
    writeFileSync(join(root, 'shots', 'one.png'), 'x');
    expect(await names(join(root, 'shots'))).toEqual(['one.png']);
    await expect(files.list(game, dir)).rejects.toThrow(
      /is not in this project/,
    );
    await expect(files.list(game, join(root, '..', '..'))).rejects.toThrow();
  });

  it('leaves out links that lead out of the folder', async () => {
    writeFileSync(join(dir, 'secret.txt'), 'x');
    symlinkSync(join(dir, 'secret.txt'), join(root, 'secret.txt'));
    writeFileSync(join(root, 'mine.txt'), 'x');
    symlinkSync(join(root, 'mine.txt'), join(root, 'link.txt'));
    expect(await names()).toEqual(['link.txt', 'mine.txt']);
  });

  it('marks files added since the list was last opened, and counts them', async () => {
    writeFileSync(join(root, 'old.md'), 'x');
    expect((await files.list(game)).entries[0]?.new).toBe(false);
    folders.seen(game, new Date());
    // Files are told apart from the time they came in; a later one is new.
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeFileSync(join(root, 'report.pdf'), 'x');
    const listing = await files.list(game);
    expect(listing.entries.map((e) => [e.name, e.new])).toEqual([
      ['old.md', false],
      ['report.pdf', true],
    ]);
    const state = await folders.state(game);
    expect(state).toMatchObject({ files: 2, newFiles: 1 });
  });
});

describe('changing shared files', () => {
  it('makes folders, numbering a taken name', async () => {
    const first = await files.newFolder(game, root, 'Designs');
    const second = await files.newFolder(game, root, 'Designs');
    expect([first, second]).toEqual([
      join(root, 'Designs'),
      join(root, 'Designs 2'),
    ]);
    expect(changes).toEqual([{ projectId: game }, { projectId: game }]);
  });

  it('renames, and refuses a name that is taken or the folder itself', async () => {
    writeFileSync(join(root, 'a.md'), 'a');
    writeFileSync(join(root, 'b.md'), 'b');
    await expect(
      files.rename(game, join(root, 'a.md'), 'b.md'),
    ).rejects.toThrow('There is already a “b.md” in that folder.');
    expect(await files.rename(game, join(root, 'a.md'), 'c.md')).toBe(
      join(root, 'c.md'),
    );
    expect(await names()).toEqual(['b.md', 'c.md']);
    await expect(files.rename(game, root, 'Other')).rejects.toThrow(
      'That is the shared folder itself.',
    );
  });

  it('renames a link, not what it leads to', async () => {
    writeFileSync(join(root, 'real.md'), 'r');
    symlinkSync(join(root, 'real.md'), join(root, 'link.md'));
    expect(await files.rename(game, join(root, 'link.md'), 'other.md')).toBe(
      join(root, 'other.md'),
    );
    expect(await names()).toEqual(['other.md', 'real.md']);
  });

  it('copies files and folders in under free names, and tells when they landed', async () => {
    const outside = join(dir, 'Downloads');
    mkdirSync(join(outside, 'scans'), { recursive: true });
    writeFileSync(join(outside, 'report.pdf'), 'pdf');
    writeFileSync(join(outside, 'scans', 'one.png'), 'png');
    writeFileSync(join(root, 'report.pdf'), 'mine');
    const added = await files.copyIn(game, root, [
      join(outside, 'report.pdf'),
      join(outside, 'scans'),
    ]);
    expect(added).toEqual([join(root, 'report 2.pdf'), join(root, 'scans')]);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(readFileSync(join(root, 'report 2.pdf'), 'utf8')).toBe('pdf');
    expect(readFileSync(join(root, 'report.pdf'), 'utf8')).toBe('mine');
    expect(existsSync(join(root, 'scans', 'one.png'))).toBe(true);
    expect(changes).toEqual([{ projectId: game }]);
  });

  it('refuses to copy a folder into itself', async () => {
    mkdirSync(join(root, 'shots'));
    await expect(
      files.copyIn(game, join(root, 'shots'), [root]),
    ).rejects.toThrow('can’t be copied into itself');
  });

  it('saves a pasted picture with the extension of its bytes', async () => {
    const path = await files.savePicture({
      projectId: game,
      folder: root,
      name: 'Screenshot 1.txt',
      data: PNG,
    });
    expect(path).toBe(join(root, 'Screenshot 1.png'));
    await expect(
      files.savePicture({
        projectId: game,
        folder: root,
        name: 'x.png',
        data: Buffer.from('not a picture').toString('base64'),
      }),
    ).rejects.toThrow('That is not a picture');
  });
});

describe('deleting shared files', () => {
  beforeEach(() => {
    mkdirSync(join(root, 'shots'));
    writeFileSync(join(root, 'shots', 'one.png'), 'x');
    writeFileSync(join(root, 'notes.md'), 'x');
  });

  it('hides them from the list and the count until Undo', async () => {
    const token = await files.delete(game, [join(root, 'shots')]);
    expect(await names()).toEqual(['notes.md']);
    expect(await folders.state(game)).toMatchObject({ files: 1 });
    files.undoDelete(token);
    expect(await names()).toEqual(['shots', 'notes.md']);
    expect(() => files.undoDelete(token)).toThrow('in the trash already');
  });

  it('hands their paths to the trash once, and no Undo after', async () => {
    const token = await files.delete(game, [join(root, 'notes.md')]);
    expect(await files.takeDeleted(token)).toEqual([join(root, 'notes.md')]);
    await expect(files.takeDeleted(token)).rejects.toThrow('restarted');
    expect(() => files.undoDelete(token)).toThrow();
    // Hidden while the trash works, though the file is still there.
    expect(await names()).toEqual(['shots']);
  });

  it('shows them again when the trash refuses them', async () => {
    const token = await files.delete(game, [join(root, 'notes.md')]);
    await files.takeDeleted(token);
    changes = [];
    files.trashFailed([join(root, 'notes.md')]);
    expect(await names()).toEqual(['shots', 'notes.md']);
    // The window that asked says why; the others only list them again.
    expect(changes).toEqual([{ projectId: game }]);
  });

  it('keeps out of the trash a file whose folder became a link out meanwhile', async () => {
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'one.png'), 'x');
    const token = await files.delete(game, [join(root, 'shots', 'one.png')]);
    rmSync(join(root, 'shots'), { recursive: true });
    symlinkSync(outside, join(root, 'shots'));
    expect(await files.takeDeleted(token)).toEqual([]);
  });

  it('shows them again when nobody took them for the trash in time', async () => {
    await files.delete(game, [join(root, 'notes.md')]);
    clock += DELETE_HOLD_MS;
    expect(await names()).toEqual(['shots', 'notes.md']);
  });

  it('refuses the shared folder itself and anything outside it', async () => {
    await expect(files.delete(game, [root])).rejects.toThrow('itself');
    await expect(files.delete(game, [join(dir, 'data')])).rejects.toThrow();
  });
});

describe('windows that show the list', () => {
  const client = {} as Connection;

  it('hear changes made outside Ariadne, with the new count, until the last one leaves', async () => {
    const broadcast: HostEvent[] = [];
    const feature = sharedFileFeature(
      {
        workspace: { sharedFolders: folders } as never,
        clients: { broadcast: (event) => broadcast.push(event) },
      },
      { settleMs: 20 },
    );
    const watch = (on: boolean) =>
      feature.handlers['sharedFiles.watch']({ projectId: game, on }, client);
    await watch(true);
    await watch(true);
    await watch(false);
    writeFileSync(join(root, 'from-an-agent.md'), 'x');
    await expect
      .poll(() => broadcast.map((event) => event.event))
      .toEqual(['sharedFiles.changed', 'projects.sharedFolder']);
    expect(broadcast[1]).toMatchObject({ data: { files: 1 } });
    await watch(false);
    broadcast.length = 0;
    writeFileSync(join(root, 'unseen.md'), 'x');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(broadcast).toEqual([]);
    await feature.close?.();
  });
});
