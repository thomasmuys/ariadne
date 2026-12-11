import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

/** Searches until `query` is found, for at most `ms`. */
async function foundWithin(query: string, ms: number): Promise<string[]> {
  const until = Date.now() + ms;
  for (;;) {
    const hits = await found(query);
    if (hits.length > 0 || Date.now() > until) return hits;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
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
    expect(await foundWithin('SpawnWave', 5000)).toEqual([
      'Assets/Director.cs:2',
    ]);
  });

  it('forgets a deleted file and finds a new one with a whole check', async () => {
    indexes = new FolderIndexes(
      { folder: undefined, freshMs: 0, pauseMs: 0, watch: true, quietMs: 20 },
      { watch: system.watch },
    );
    await indexes.track([linked]);
    await indexes.settled();
    write('Assets/Waves.cs', '// SpawnWave helper');
    changed('Assets/Waves.cs');
    expect(await foundWithin('SpawnWave', 5000)).toEqual(['Assets/Waves.cs:1']);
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
