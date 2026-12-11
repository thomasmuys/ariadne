import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_RULES, withoutLeftOut } from './left-out.ts';
import { filesOf } from './search.ts';

/**
 * One folder holding a Unity, a Godot and a .NET project side by side, a
 * Unity project two folders down, and folders that only share a name with
 * generated ones.
 */
const KEPT = [
  'Ember/Assets/Director.cs',
  'Ember/ProjectSettings/ProjectVersion.txt',
  'Games/Jams/Spark/Assets/Spark.cs',
  'Games/Jams/Spark/ProjectSettings/ProjectVersion.txt',
  'Hollow/project.godot',
  'Hollow/scenes/main.tscn',
  'Notes/bin/readme.md',
  'Notes/Library/books.md',
  'Notes/Logs/2026-12-10.md',
  'Tools/Program.cs',
  'Tools/Tools.csproj',
];
const GENERATED = [
  'Ember/Library/ArtifactDB',
  'Ember/Temp/lock',
  'Ember/obj/Debug/Assembly.dll',
  'Ember/Logs/AssetImportWorker0.log',
  'Ember/UserSettings/Layouts/default.dwlt',
  'Games/Jams/Spark/Library/SourceAssetDB',
  'Hollow/.godot/imported/icon.png-1.ctex',
  'Tools/bin/Debug/Tools.dll',
  'Tools/obj/project.assets.json',
  'web/node_modules/left-pad/index.js',
  'scripts/__pycache__/tool.cpython-313.pyc',
  '.venv/pyvenv.cfg',
  '.venv/lib/site.py',
];

let scratch: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-generated-')));
  for (const path of [...KEPT, ...GENERATED]) {
    const full = join(scratch, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, 'text');
  }
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('filesOf leaves out generated folders', () => {
  it('outside Git, without opening them', async () => {
    const { files, cut } = await filesOf(scratch);
    expect(cut).toBe(false);
    expect(files.sort()).toEqual([...KEPT].sort());
  });

  it('in a Git repository that ignores none of them', async () => {
    execFileSync('git', ['init', '-q'], { cwd: scratch });
    const { files } = await filesOf(scratch);
    expect(files.sort()).toEqual([...KEPT].sort());
  });
});

const withoutGenerated = (files: readonly string[]) =>
  withoutLeftOut(files, NO_RULES).files;

describe('withoutLeftOut with no rules of the user’s', () => {
  it('applies a rule next to its marker only, ignoring case', () => {
    expect(
      withoutGenerated([
        'Game/ProjectSettings/ProjectVersion.txt',
        'Game/library/cache',
        'Game/Assets/Library/mine.cs',
        'Other/Library/cache',
        'Engine/Engine.uproject',
        'Engine/Saved/Logs/run.log',
        'Engine/Source/Main.cpp',
        'crate/Cargo.toml',
        'crate/target/debug/app',
        'android/settings.gradle.kts',
        'android/build/out.apk',
        'android/.gradle/cache',
        'android/app/build.gradle.kts',
      ]),
    ).toEqual([
      'Game/ProjectSettings/ProjectVersion.txt',
      'Game/Assets/Library/mine.cs',
      'Other/Library/cache',
      'Engine/Engine.uproject',
      'Engine/Source/Main.cpp',
      'crate/Cargo.toml',
      'android/settings.gradle.kts',
      'android/app/build.gradle.kts',
    ]);
  });

  it('takes a file named only like the marker’s ending for no marker', () => {
    expect(withoutGenerated(['x/.csproj', 'x/bin/tool'])).toEqual([
      'x/.csproj',
      'x/bin/tool',
    ]);
  });
});
