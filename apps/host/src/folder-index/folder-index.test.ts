import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  index = new FolderIndex({ folder: indexFolder, freshMs: 0, pauseMs: 0 });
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
    expect(await found('EndWave')).toEqual([]);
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
    expect(readdirSync(indexFolder)).toEqual([]);
  });

  it('carries on from what an earlier run kept', async () => {
    index.track([linked]);
    await index.settled();
    await index.close();
    index = new FolderIndex({
      folder: indexFolder,
      freshMs: 60_000,
      pauseMs: 0,
    });
    index.track([linked]);
    // The index file was kept: hits come before any new read.
    expect(await found('SpawnWave')).toContain('Ember/Assets/Director.cs:5');
    expect(existsSync(indexFolder)).toBe(true);
  });
});
