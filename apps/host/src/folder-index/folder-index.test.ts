import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderIndex } from './folder-index.ts';

let scratch: string;
/** The linked folder. */
let linked: string;
/** Where index files go. */
let indexFolder: string;
let index: FolderIndex;

function write(within: string, text: string | Buffer): void {
  const path = join(linked, ...within.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const DIRECTOR = `using UnityEngine;

public class Director : MonoBehaviour
{
    void Start() { SpawnWave(1); }
}
`;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-index-')));
  linked = join(scratch, 'Work');
  indexFolder = join(scratch, 'folder-index');
  // A Unity, a Godot and a .NET project side by side, and a Unity project
  // two folders down; each generated folder mentions the word too.
  write('Ember/ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.0');
  write('Ember/Assets/Director.cs', DIRECTOR);
  write('Ember/Library/ScriptAssemblies/cache.txt', 'SpawnWave cached');
  write('Ember/Temp/Director.cs', 'SpawnWave copy');
  write('Hollow/project.godot', 'config_version=5');
  write('Hollow/scenes/wave.gd', 'func spawnwave():\n\tpass');
  write('Hollow/.godot/editor/wave.gd', 'func spawnwave(): generated');
  write('Tools/Tools.csproj', '<Project />');
  write('Tools/Waves.cs', '// SpawnWave helper');
  write('Tools/bin/Debug/Waves.xml', 'SpawnWave docs');
  write('Tools/obj/Waves.g.cs', 'SpawnWave generated');
  write(
    'Games/Jams/Spark/ProjectSettings/ProjectVersion.txt',
    'm_EditorVersion',
  );
  write(
    'Games/Jams/Spark/Assets/Spark.cs',
    'class Spark { void SpawnWave() {} }',
  );
  write('Games/Jams/Spark/Logs/Editor.log', 'SpawnWave logged');
  // Kept: only shares a name with a generated folder.
  write('Notes/Logs/today.md', 'Tried SpawnWave timing');
  index = new FolderIndex({
    folder: indexFolder,
    freshMs: 0,
    pauseMs: 0,
    watch: false,
    delayMs: 0,
  });
});

afterEach(async () => {
  await index.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function found(query: string) {
  const result = await index.search([linked], query);
  return result.hits.map((hit) => `${hit.within}:${hit.line}`).sort();
}

describe('FolderIndex', () => {
  it('finds words inside files, leaving out each project’s generated folders', async () => {
    index.track([linked]);
    await index.settled();
    const result = await index.search([linked], 'spawnwave');
    expect(
      result.hits.map((hit) => `${hit.within}:${hit.line}`).sort(),
    ).toEqual([
      'Ember/Assets/Director.cs:5',
      'Games/Jams/Spark/Assets/Spark.cs:1',
      'Hollow/scenes/wave.gd:1',
      'Notes/Logs/today.md:1',
      'Tools/Waves.cs:1',
    ]);
    const director = result.hits.find((hit) =>
      hit.within.endsWith('Director.cs'),
    );
    expect(director).toEqual({
      path: join(linked, 'Ember', 'Assets', 'Director.cs'),
      folder: linked,
      within: 'Ember/Assets/Director.cs',
      line: 5,
      text: '    void Start() { SpawnWave(1); }',
      marks: [{ start: 19, end: 28 }],
    });
    expect(result.truncated).toBe(false);
    expect(result.folders).toEqual([
      {
        folder: linked,
        state: 'ready',
        files: 9,
        leftOut: { tooLarge: 0, binary: 0, notText: 0 },
      },
    ]);
  });

  it('finds a word again after the file changed, and never a line it lost', async () => {
    index.track([linked]);
    await index.settled();
    write(
      'Ember/Assets/Director.cs',
      'class Director {}\n// call EndWave here\n',
    );
    // The index still names the file, but the line comes from disk.
    expect(await found('SpawnWave')).not.toContain(
      'Ember/Assets/Director.cs:5',
    );
    // That search started a re-check (fresh for 0 ms here).
    await index.settled();
    expect(await found('EndWave')).toEqual(['Ember/Assets/Director.cs:2']);
  });

  it('counts files left out by reason, and finds nothing for short queries', async () => {
    write('Ember/Assets/icon.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]));
    write('Ember/Assets/old.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20]));
    write('Ember/Assets/huge.txt', 'SpawnWave '.repeat(110_000));
    index.track([linked]);
    await index.settled();
    const result = await index.search([linked], 'sp');
    expect(result.hits).toEqual([]);
    expect(result.folders[0]).toMatchObject({
      state: 'ready',
      leftOut: { tooLarge: 1, binary: 1, notText: 1 },
    });
  });

  it('says a folder that is not there failed, and keeps the others', async () => {
    const gone = join(scratch, 'Gone');
    index.track([linked, gone]);
    await index.settled();
    const result = await index.search([linked, gone], 'Director');
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.folders[1]).toMatchObject({ folder: gone, state: 'failed' });
  });

  it('deletes a folder’s index file once no project links it', async () => {
    index.track([linked]);
    await index.settled();
    expect(
      readdirSync(indexFolder).some((name) => name.endsWith('.sqlite')),
    ).toBe(true);
    index.track([]);
    await index.settled();
    expect(existsSync(indexFolder)).toBe(false);
  });

  it('reads only files whose size or modified time changed, across restarts', async () => {
    // A whole second, so setting it again gives the very same time.
    const director = join(linked, 'Ember', 'Assets', 'Director.cs');
    const mtime = 1_700_000_000;
    utimesSync(director, mtime, mtime);
    index.track([linked]);
    await index.settled();
    await index.close();
    // Same size and modified time: the index trusts what it kept.
    writeFileSync(director, DIRECTOR.replace('SpawnWave', 'SpawnWavf'));
    utimesSync(director, mtime, mtime);
    index = new FolderIndex({
      folder: indexFolder,
      freshMs: 0,
      pauseMs: 0,
      watch: false,
      delayMs: 0,
    });
    index.track([linked]);
    await index.settled();
    expect(await found('SpawnWavf')).toEqual([]);
    await index.settled();
    // A new modified time gets it read again.
    utimesSync(director, new Date(), new Date(Date.now() + 5000));
    await found('SpawnWavf');
    await index.settled();
    expect(await found('SpawnWavf')).toEqual(['Ember/Assets/Director.cs:5']);
  });

  it('reads a file saved while it runs within 5 s, through the system’s own watch', async () => {
    await index.close();
    // Never stale on its own, so only the watch can bring the change in. On
    // Linux this is Node's watch per folder, which the app doesn't use there:
    // it stands in for the native watch of Windows and macOS.
    index = new FolderIndex({
      folder: indexFolder,
      freshMs: 60_000,
      pauseMs: 0,
      watch: true,
      quietMs: 50,
      delayMs: 0,
    });
    index.track([linked]);
    await index.settled();
    expect(await found('EndWave')).toEqual([]);
    write('Ember/Assets/Director.cs', 'class Director {}\n// EndWave\n');
    await vi.waitFor(
      async () => {
        expect(await found('EndWave')).toEqual(['Ember/Assets/Director.cs:2']);
      },
      { timeout: 5000, interval: 50 },
    );
  });

  it('never reads through a folder that became a link out of the linked folder', async () => {
    const outside = join(scratch, 'Outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'hunter2secret');
    write('Shared/secret.txt', 'nothing here');
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args],
        {
          cwd: linked,
        },
      );
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'files');
    rmSync(join(linked, 'Shared'), { recursive: true });
    symlinkSync(outside, join(linked, 'Shared'));
    index.track([linked]);
    await index.settled();
    expect(await found('hunter2')).toEqual([]);
  });

  it('waits before the first read, and answers meanwhile', async () => {
    await index.close();
    index = new FolderIndex({
      folder: indexFolder,
      freshMs: 0,
      pauseMs: 0,
      watch: false,
      delayMs: 400,
    });
    const started = Date.now();
    index.track([linked]);
    // A search starts the worker early; reading still waits.
    const early = await index.search([linked], 'SpawnWave');
    expect(early.hits).toEqual([]);
    expect(early.folders[0]).toMatchObject({ state: 'reading', read: 0 });
    await index.settled();
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(await found('SpawnWave')).toContain('Tools/Waves.cs:1');
  });

  it.runIf(process.platform === 'linux')(
    'reads in a process of its own at a lower priority, which ends on close',
    async () => {
      index.track([linked]);
      await index.settled();
      const [worker] = childrenOf(process.pid).filter((pid) =>
        readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('entry.ts'),
      );
      if (worker === undefined) throw new Error('No worker process');
      // Field 19 of `stat` is the nice value; every thread has it.
      const nice = (task: string) => {
        const stat = readFileSync(`/proc/${worker}/task/${task}/stat`, 'utf8');
        return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[16]);
      };
      const tasks = readdirSync(`/proc/${worker}/task`);
      expect(tasks.map(nice)).toEqual(tasks.map(() => 10));
      await index.close();
      expect(existsSync(`/proc/${worker}`)).toBe(false);
    },
  );
});

/** The processes `pid` started, from any of its threads. */
function childrenOf(pid: number): number[] {
  return readdirSync(`/proc/${pid}/task`).flatMap((task) =>
    readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8')
      .split(' ')
      .filter(Boolean)
      .map(Number),
  );
}
