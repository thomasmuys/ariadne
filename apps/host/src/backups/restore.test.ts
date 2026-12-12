import { KEPT_SET_ASIDE } from '@ariadne/contracts';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyStagedRestore,
  pruneSetAside,
  setAsideFilesFolder,
  setAsideFolder,
  setAsideUsage,
  stagedRestorePath,
} from './restore.ts';

let dir: string;
let databasePath: string;
let folder: string;

beforeEach(() => {
  // keepSecrets warns that these stand-in files are not workspaces.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-restore-'));
  mkdirSync(join(dir, 'data'));
  databasePath = join(dir, 'data', 'workspace.sqlite');
  folder = setAsideFolder(databasePath);
  writeFileSync(databasePath, 'workspace 0');
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** Stages a backup and restarts the way `startHost` does, at `minute`. */
function restoreAt(minute: number, content: string): string | undefined {
  writeFileSync(stagedRestorePath(databasePath), content);
  const kept = applyStagedRestore(
    databasePath,
    new Date(Date.UTC(2026, 11, 10, 7, minute)),
  );
  pruneSetAside(databasePath, kept);
  return kept;
}

/** What each copy in `before-restore` holds, by name. */
function copies(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(folder)
      .filter((name) => name !== 'last')
      .sort()
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  );
}

describe('copies from before a restore', () => {
  it('keeps the newest three after a fourth restore', () => {
    expect(KEPT_SET_ASIDE).toBe(3);
    for (let i = 1; i <= 4; i += 1) restoreAt(i, `workspace ${i}`);
    expect(readFileSync(databasePath, 'utf8')).toBe('workspace 4');
    expect(copies()).toEqual({
      'workspace-2026-12-10T07-02-00.sqlite': 'workspace 1',
      'workspace-2026-12-10T07-03-00.sqlite': 'workspace 2',
      'workspace-2026-12-10T07-04-00.sqlite': 'workspace 3',
    });
  });

  it('never deletes the copy the restore just made, even with the clock gone back', () => {
    for (let i = 10; i <= 12; i += 1) restoreAt(i, `workspace ${i}`);
    const kept = restoreAt(5, 'workspace 5');
    expect(kept).toBe(join(folder, 'workspace-2026-12-10T07-05-00.sqlite'));
    expect(Object.keys(copies())).toEqual([
      'workspace-2026-12-10T07-05-00.sqlite',
      'workspace-2026-12-10T07-11-00.sqlite',
      'workspace-2026-12-10T07-12-00.sqlite',
    ]);
    // A later start without a restore still keeps it.
    expect(pruneSetAside(databasePath)).toEqual([]);
    expect(Object.keys(copies())).toContain(
      'workspace-2026-12-10T07-05-00.sqlite',
    );
  });

  it('starts as usual when before-restore cannot be read', async () => {
    writeFileSync(folder, 'not a folder');
    expect(pruneSetAside(databasePath)).toEqual([]);
    expect(await setAsideUsage(databasePath)).toEqual({ count: 0, bytes: 0 });
  });

  it('deletes a copy with its WAL and leaves other files alone', () => {
    mkdirSync(folder);
    const old = 'workspace-2026-01-01T00-00-00.sqlite';
    for (const name of [old, `${old}-wal`, `${old}-shm`, 'notes.txt']) {
      writeFileSync(join(folder, name), name);
    }
    for (let i = 1; i <= 3; i += 1) restoreAt(i, `workspace ${i}`);
    expect(readdirSync(folder)).not.toContain(old);
    expect(readdirSync(folder)).not.toContain(`${old}-wal`);
    expect(readdirSync(folder)).not.toContain(`${old}-shm`);
    expect(readdirSync(folder)).toContain('notes.txt');
    expect(readFileSync(join(folder, 'last'), 'utf8')).toBe(
      'workspace-2026-12-10T07-03-00.sqlite',
    );
  });

  it('does nothing at a start without a restore or a folder', () => {
    expect(pruneSetAside(databasePath)).toEqual([]);
    for (let i = 1; i <= 3; i += 1) restoreAt(i, `workspace ${i}`);
    expect(pruneSetAside(databasePath)).toEqual([]);
    expect(Object.keys(copies())).toHaveLength(3);
  });

  it('counts the copies and the space they take, WALs included', async () => {
    expect(await setAsideUsage(databasePath)).toEqual({ count: 0, bytes: 0 });
    restoreAt(1, 'workspace 1');
    restoreAt(2, 'workspace 2');
    writeFileSync(
      join(folder, 'workspace-2026-12-10T07-01-00.sqlite-wal'),
      '1234',
    );
    // 'workspace 0' and 'workspace 1' are 11 bytes each, plus the WAL.
    expect(await setAsideUsage(databasePath)).toEqual({
      count: 2,
      bytes: 26,
    });
  });

  it('keeps the shared files of the last three restores and counts their size', async () => {
    for (const minute of [1, 2, 3, 4]) {
      const files = setAsideFilesFolder(
        databasePath,
        new Date(Date.UTC(2026, 11, 10, 7, minute)),
      );
      mkdirSync(join(files, 'Game', 'art'), { recursive: true });
      writeFileSync(join(files, 'Game', 'art', 'a.png'), '12345');
    }
    expect(await setAsideUsage(databasePath)).toEqual({
      count: 0,
      bytes: 20,
    });
    pruneSetAside(databasePath);
    expect(readdirSync(folder).sort()).toEqual([
      'files-2026-12-10T07-02-00',
      'files-2026-12-10T07-03-00',
      'files-2026-12-10T07-04-00',
    ]);
  });
});
