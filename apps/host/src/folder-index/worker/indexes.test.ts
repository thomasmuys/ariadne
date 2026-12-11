import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { dirname, join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderIndexes } from './indexes.ts';
import type { WatchFolder } from './watcher.ts';

/**
 * The folder index with a stand-in for the system's watch, as Windows and
 * macOS report changes: the test says which file changed.
 */
function standIn() {
  const open = new Map<string, (name: string | undefined) => void>();
  const watch: WatchFolder = ({ folder, onChange }) => {
    open.set(folder, onChange);
    return { close: () => open.delete(folder) };
  };
  return { watch, open };
}

let scratch: string;
let linked: string;
let other: string;
let system: ReturnType<typeof standIn>;
let indexes: FolderIndexes;

function write(within: string, text: string): void {
  const path = join(linked, ...within.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Tells the stand-in watch that `within` changed. */
function changed(within: string): void {
  system.open.get(linked)?.(within.split('/').join(sep));
}

async function found(query: string): Promise<string[]> {
  const result = await indexes.search([linked], query);
  return result.hits.map((hit) => `${hit.within}:${hit.line}`).sort();
}

/** Searches until `query` gives `hits`, for at most 5 s. */
async function findsWithin5s(query: string, hits: string[]): Promise<void> {
  await vi.waitFor(
    async () => {
      expect(await found(query)).toEqual(hits);
    },
    { timeout: 5000, interval: 20 },
  );
}

/** Files the index holds now. */
async function indexed(): Promise<number> {
  const [state] = (await indexes.search([linked], 'x')).folders;
  return state?.state === 'ready' ? state.files : -1;
}

/** Waits for batches to be handed over and any whole check to end. */
async function quietDown(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  await indexes.settled();
}

/** Watching, and a whole check as soon as a batch asks for one. */
async function watchWithoutWaiting(): Promise<void> {
  await indexes.close();
  indexes = new FolderIndexes(
    {
      folder: undefined,
      freshMs: 0,
      pauseMs: 0,
      watch: true,
      quietMs: 20,
      holdMs: 0,
    },
    { watch: system.watch },
  );
  await indexes.track([linked]);
  await indexes.settled();
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-watch-')));
  linked = join(scratch, 'Work');
  other = join(scratch, 'Other');
  mkdirSync(other);
  write('Assets/Director.cs', 'class Director {\n  void Start() {}\n}\n');
  write('ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.0');
  system = standIn();
  indexes = new FolderIndexes(
    // Never stale on its own: only the watch brings changes in.
    {
      folder: undefined,
      freshMs: 60_000,
      pauseMs: 0,
      watch: true,
      quietMs: 20,
      holdMs: 0,
    },
    { watch: system.watch },
  );
});

afterEach(async () => {
  await indexes.close();
  rmSync(scratch, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('FolderIndexes watching folders', () => {
  it('finds a line saved in another editor within 5 s', async () => {
    await indexes.track([linked]);
    await indexes.settled();
    expect(await found('SpawnWave')).toEqual([]);
    write('Assets/Director.cs', 'class Director {\n  void SpawnWave() {}\n}\n');
    changed('Assets/Director.cs');
    await findsWithin5s('SpawnWave', ['Assets/Director.cs:2']);
  });

  it('forgets a deleted file and finds a new one with a whole check', async () => {
    await watchWithoutWaiting();
    write('Assets/Waves.cs', '// SpawnWave helper');
    changed('Assets/Waves.cs');
    await findsWithin5s('SpawnWave', ['Assets/Waves.cs:1']);
    rmSync(join(linked, 'Assets'), { recursive: true });
    changed('Assets');
    await vi.waitFor(
      async () => {
        const result = await indexes.search([linked], 'Director');
        expect(result.folders[0]).toMatchObject({ state: 'ready', files: 1 });
      },
      { timeout: 5000 },
    );
  });

  // A file deleted without telling the watch shows whether a whole check ran.
  it('never checks the whole folder for generated folders or a folder Windows names', async () => {
    write('Notes/old.md', 'old');
    write('Library/cache.txt', 'cached');
    await watchWithoutWaiting();
    expect(await indexed()).toBe(3);
    rmSync(join(linked, 'Notes', 'old.md'));
    write('Library/cache.txt', 'SpawnWave cached');
    changed('Library/cache.txt');
    changed('Library');
    // Windows names the folder too when a file inside it changes.
    changed('Assets');
    await quietDown();
    expect(await indexed()).toBe(3);
    // A new file still asks for one, which also forgets the deleted file.
    write('Fresh.md', 'fresh notes');
    changed('Fresh.md');
    await findsWithin5s('fresh', ['Fresh.md:1']);
    expect(await indexed()).toBe(3);
    expect(await found('SpawnWave')).toEqual([]);
  });

  it('stops checking the whole folder for files Git ignores', async () => {
    write('.gitignore', 'dist/\n');
    write('Notes/old.md', 'old');
    execFileSync('git', ['init', '-q'], { cwd: linked });
    await watchWithoutWaiting();
    expect(await indexed()).toBe(4);
    // The first new file asks for a whole check, which leaves it out.
    write('dist/app.js', 'built');
    changed('dist/app.js');
    rmSync(join(linked, 'Notes', 'old.md'));
    await vi.waitFor(async () => expect(await indexed()).toBe(3), {
      timeout: 5000,
    });
    // The whole check may still be reading: let it end, or it would see
    // the file removed below.
    await indexes.settled();
    // From then on, the build's output is not news.
    rmSync(join(linked, 'Assets', 'Director.cs'));
    write('dist/vendor.js', 'built');
    changed('dist/vendor.js');
    changed('dist');
    await quietDown();
    expect(await indexed()).toBe(3);
  });

  it('closes the watch of an unlinked folder and every watch on close', async () => {
    await indexes.track([linked, other]);
    await indexes.settled();
    expect([...system.open.keys()].sort()).toEqual([linked, other].sort());
    await indexes.track([linked]);
    expect([...system.open.keys()]).toEqual([linked]);
    await indexes.close();
    expect(system.open.size).toBe(0);
  });
});
