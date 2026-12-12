import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { SharedFolders } from '../project-context/shared-folder.ts';
import { TaskStore } from '../tasks/store.ts';
import { Backups } from './backups.ts';
import { applyStagedRestore, stagedRestorePath } from './restore.ts';
import { addSharedFiles } from './shared-files.ts';

let dir: string;
let nas: string;
let databasePath: string;
let database: OpenedDatabase;
let projects: ProjectStore;
let shared: SharedFolders;
let backups: Backups;
let game: string;
let gameFolder: string;

const BACKUP = 'ariadne-2026-12-12.sqlite';

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-shared-backup-'));
  nas = join(dir, 'nas');
  mkdirSync(nas);
  databasePath = join(dir, 'data', 'workspace.sqlite');
  database = openDatabase(databasePath);
  const pages = new PageStore(database.db);
  projects = new ProjectStore(database.db, pages, new TaskStore(database.db));
  shared = new SharedFolders({
    db: database.db,
    projects,
    documentsFolder: join(dir, 'Documents'),
    dataFolder: join(dir, 'data'),
  });
  backups = new Backups({
    db: database.db,
    busy: () => false,
    onChange: () => undefined,
    now: () => new Date(2026, 11, 12, 9, 0),
    placeSharedFolder: (path, name, taken) =>
      shared.restorePlace(path, name, taken),
  });
  game = projects.create('Game', '', []).id;
  const made = await shared.make(game);
  if (made.state !== 'ready') throw new Error('no shared folder');
  gameFolder = made.path;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await backups.close();
  database.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Chooses the NAS folder and waits for the first backup. */
async function backUp(): Promise<void> {
  await backups.setFolder(nas);
  await backups.backUpIfDue();
}

/** Table names in a workspace file. */
function tablesIn(path: string): string[] {
  const sqlite = new Database(path, { readonly: true });
  try {
    return sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .pluck()
      .all() as string[];
  } finally {
    sqlite.close();
  }
}

const read = (...parts: string[]) => readFileSync(join(...parts), 'utf8');

describe('shared files in backups', () => {
  it('backs up each shared folder, says what it took and restores it', async () => {
    mkdirSync(join(gameFolder, 'art', 'empty'), { recursive: true });
    writeFileSync(join(gameFolder, 'notes.md'), 'first notes');
    // Larger than one stored part (4 MB), to cross a part's end.
    const big = randomBytes(5 * 1024 * 1024 + 17);
    writeFileSync(join(gameFolder, 'art', 'big.bin'), big);
    const book = projects.create('Book', '', []).id;
    mkdirSync(join(dir, 'gone'));
    await shared.set(book, join(dir, 'gone'));
    rmSync(join(dir, 'gone'), { recursive: true });

    await backUp();
    const status = await backups.status();
    expect(status.sharedFiles).toEqual({
      on: true,
      last: {
        at: new Date(2026, 11, 12, 9, 0).toISOString(),
        folders: 1,
        files: 2,
        bytes: big.length + 'first notes'.length,
        missing: ['Book'],
        unread: 0,
      },
      restored: null,
    });
    // The files are in the backup, never in the live workspace.
    expect(tablesIn(join(nas, BACKUP))).toContain('backup_shared_chunks');
    expect(tablesIn(databasePath)).not.toContain('backup_shared_chunks');

    // Changed, removed and new files since the backup.
    writeFileSync(join(gameFolder, 'notes.md'), 'changed since');
    rmSync(join(gameFolder, 'art'), { recursive: true });
    writeFileSync(join(gameFolder, 'new.md'), 'made after');

    const { setAside } = await backups.restore(BACKUP);
    expect(read(gameFolder, 'notes.md')).toBe('first notes');
    expect(readFileSync(join(gameFolder, 'art', 'big.bin')).equals(big)).toBe(
      true,
    );
    expect(existsSync(join(gameFolder, 'art', 'empty'))).toBe(true);
    // Nothing is deleted: a newer file stays, a replaced one is kept.
    expect(read(gameFolder, 'new.md')).toBe('made after');
    const keptIn = readdirSync(setAside).find((name) =>
      name.startsWith('files-'),
    );
    expect(keptIn).toBeDefined();
    expect(read(setAside, keptIn ?? '', 'Game', 'notes.md')).toBe(
      'changed since',
    );

    // The staged copy is the workspace alone, and says what came back.
    const staged = stagedRestorePath(databasePath);
    expect(tablesIn(staged)).not.toContain('backup_shared_chunks');
    await backups.close();
    database.close();
    applyStagedRestore(databasePath);
    database = openDatabase(databasePath);
    backups = new Backups({
      db: database.db,
      busy: () => false,
      onChange: () => undefined,
    });
    expect((await backups.status()).sharedFiles).toMatchObject({
      on: true,
      // What the newest backup took stays the workspace's own.
      last: { folders: 1, files: 2 },
      restored: {
        files: 2,
        failed: 0,
        keptIn: join(setAside, keptIn ?? ''),
      },
    });
  });

  it('leaves a file that has not changed as it is', async () => {
    writeFileSync(join(gameFolder, 'same.md'), 'same');
    await backUp();
    await backups.restore(BACKUP);
    expect(read(gameFolder, 'same.md')).toBe('same');
    // Nothing was replaced, so nothing was kept.
    expect(existsSync(join(dir, 'data', 'before-restore'))).toBe(false);
  });

  it('leaves shared files out once switched off', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    const off = await backups.setSharedFiles(false);
    expect(off.sharedFiles.on).toBe(false);
    await backUp();
    expect(tablesIn(join(nas, BACKUP))).not.toContain('backup_shared_chunks');
    expect((await backups.status()).sharedFiles.last).toBeNull();

    await backups.setSharedFiles(true);
    await backups.run();
    expect((await backups.status()).sharedFiles.last).toMatchObject({
      files: 1,
    });
  });

  it('does not follow links out of a shared folder', async () => {
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'not shared');
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    symlinkSync(outside, join(gameFolder, 'link'), 'junction');
    await backUp();
    expect((await backups.status()).sharedFiles.last).toMatchObject({
      files: 1,
    });
  });

  it('puts a folder from another computer in Documents/Ariadne', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    await backUp();
    // As if the backup came from a computer with another user folder.
    const sqlite = new Database(join(nas, BACKUP));
    const elsewhere = join(dir, 'other-user', 'Documents', 'Ariadne', 'Game');
    sqlite
      .prepare('UPDATE project_context SET shared_folder = ?')
      .run(elsewhere);
    sqlite.prepare('UPDATE backup_shared_folders SET path = ?').run(elsewhere);
    sqlite.close();
    rmSync(gameFolder, { recursive: true });

    await backups.restore(BACKUP);
    expect(read(gameFolder, 'notes.md')).toBe('notes');
    expect(existsSync(join(dir, 'other-user'))).toBe(false);
    const staged = new Database(stagedRestorePath(databasePath), {
      readonly: true,
    });
    expect(
      staged.prepare('SELECT shared_folder FROM project_context').pluck().get(),
    ).toBe(gameFolder);
    staged.close();
  });

  it('writes nothing outside a shared folder from a backup changed by hand', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    await backUp();
    const sqlite = new Database(join(nas, BACKUP));
    sqlite
      .prepare("UPDATE backup_shared_entries SET path = '../../escaped.md'")
      .run();
    sqlite.close();
    rmSync(join(gameFolder, 'notes.md'));

    await backups.restore(BACKUP);
    expect(existsSync(join(dir, 'Documents', 'escaped.md'))).toBe(false);
    expect(existsSync(join(gameFolder, 'notes.md'))).toBe(false);
  });

  it('stops a backup the host closes for', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    const copy = join(dir, 'copy.sqlite');
    database.db.$client.prepare('VACUUM INTO ?').run(copy);
    await expect(
      addSharedFiles(copy, { now: new Date(), stopped: () => true }),
    ).rejects.toThrow('shutting down');
  });

  it('counts files past the most it takes as unread', async () => {
    for (const name of ['a', 'b', 'c'])
      writeFileSync(join(gameFolder, name), name);
    const copy = join(dir, 'copy.sqlite');
    database.db.$client.prepare('VACUUM INTO ?').run(copy);
    expect(
      await addSharedFiles(copy, {
        now: new Date(),
        stopped: () => false,
        maxFiles: 2,
      }),
    ).toMatchObject({ files: 2, unread: 1 });
  });

  it('never writes where a backup changed by hand points a folder', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    await backUp();
    // A folder this workspace never shared, such as ~/.ssh.
    const private_ = join(dir, 'home', '.ssh');
    mkdirSync(private_, { recursive: true });
    const sqlite = new Database(join(nas, BACKUP));
    sqlite
      .prepare('UPDATE project_context SET shared_folder = ?')
      .run(private_);
    sqlite.prepare('UPDATE backup_shared_folders SET path = ?').run(private_);
    sqlite.close();

    await backups.restore(BACKUP);
    expect(readdirSync(private_)).toEqual([]);
    expect(read(gameFolder, 'notes.md')).toBe('notes');
  });

  it('keeps each folder’s projects when two restored folders meet', async () => {
    writeFileSync(join(gameFolder, 'game.md'), 'game');
    const site = projects.create('Site', '', []).id;
    const siteFolder = (await shared.make(site)) as { path: string };
    writeFileSync(join(siteFolder.path, 'site.md'), 'site');
    await backUp();
    // Site's folder came from another computer, under Game's name there.
    const elsewhere = join(dir, 'other', 'Documents', 'Ariadne', 'Game');
    const sqlite = new Database(join(nas, BACKUP));
    sqlite
      .prepare(
        'UPDATE project_context SET shared_folder = ? WHERE project_id = ?',
      )
      .run(elsewhere, site);
    sqlite
      .prepare('UPDATE backup_shared_folders SET path = ? WHERE path = ?')
      .run(elsewhere, siteFolder.path);
    sqlite.close();

    await backups.restore(BACKUP);
    const staged = new Database(stagedRestorePath(databasePath), {
      readonly: true,
    });
    const pathOf = (id: string) =>
      staged
        .prepare(
          'SELECT shared_folder FROM project_context WHERE project_id = ?',
        )
        .pluck()
        .get(id) as string;
    expect(pathOf(game)).toBe(gameFolder);
    expect(pathOf(site)).not.toBe(gameFolder);
    expect(read(pathOf(site), 'site.md')).toBe('site');
    staged.close();
    expect(existsSync(join(gameFolder, 'site.md'))).toBe(false);
  });

  it('backs up a shared folder that is itself a link', async () => {
    const real = join(dir, 'Dropbox', 'Game');
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, 'notes.md'), 'notes');
    const link = join(dir, 'linked-game');
    symlinkSync(real, link, 'junction');
    await shared.set(game, link);
    await backUp();
    expect((await backups.status()).sharedFiles.last).toMatchObject({
      folders: 1,
      files: 1,
      missing: [],
    });
  });

  it('does not write through a link left under the name it writes to', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    await backUp();
    rmSync(join(gameFolder, 'notes.md'));
    const outside = join(dir, 'outside.txt');
    writeFileSync(outside, 'untouched');
    symlinkSync(outside, join(gameFolder, '.notes.md.restoring'));
    await backups.restore(BACKUP);
    expect(read(outside)).toBe('untouched');
    expect(read(gameFolder, 'notes.md')).toBe('notes');
  });

  it('keeps the switch and what the newest backup took across a restore', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'notes');
    await backUp();
    await backups.setSharedFiles(false);
    await backups.restore(BACKUP);
    await backups.close();
    database.close();
    applyStagedRestore(databasePath);
    database = openDatabase(databasePath);
    backups = new Backups({
      db: database.db,
      busy: () => false,
      onChange: () => undefined,
    });
    expect((await backups.status()).sharedFiles).toMatchObject({
      on: false,
      last: { files: 1 },
      restored: { files: 1 },
    });
  });

  it('restores shared files from an encrypted backup', async () => {
    writeFileSync(join(gameFolder, 'notes.md'), 'secret notes');
    await backups.setFolder(nas);
    await backups.backUpIfDue();
    const cheap = new Backups({
      db: database.db,
      busy: () => false,
      onChange: () => undefined,
      now: () => new Date(2026, 11, 12, 9, 0),
      cost: { logN: 10, r: 8, p: 1 },
      placeSharedFolder: (path, name, taken) =>
        shared.restorePlace(path, name, taken),
    });
    await cheap.setPassphrase('correct horse battery');
    await cheap.run();
    const encrypted = 'ariadne-2026-12-12.sqlite.enc';
    expect(readdirSync(nas)).toContain(encrypted);
    expect(readFileSync(join(nas, encrypted)).includes('secret notes')).toBe(
      false,
    );
    rmSync(join(gameFolder, 'notes.md'));
    await cheap.restore(encrypted);
    expect(read(gameFolder, 'notes.md')).toBe('secret notes');
    await cheap.close();
  });

  it('stops in the middle of a large file', async () => {
    writeFileSync(join(gameFolder, 'big.bin'), Buffer.alloc(9 * 1024 * 1024));
    const copy = join(dir, 'copy.sqlite');
    database.db.$client.prepare('VACUUM INTO ?').run(copy);
    let asked = 0;
    await expect(
      addSharedFiles(copy, { now: new Date(), stopped: () => ++asked > 2 }),
    ).rejects.toThrow('shutting down');
  });
});
