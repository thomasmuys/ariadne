import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hostExecutableName,
  pruneHostRuntimes,
  stageHostRuntime,
  windowsRuntimeRoot,
} from './host-runtime.ts';

let dir: string;
let installDir: string;
let root: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-runtime-'));
  installDir = join(dir, 'Programs', 'ariadne');
  root = join(dir, 'ariadne-host');
  mkdirSync(join(installDir, 'resources', 'app', 'out', 'host'), {
    recursive: true,
  });
  writeFileSync(join(installDir, 'ariadne.exe'), 'exe v1');
  writeFileSync(join(installDir, 'ffmpeg.dll'), 'dll');
  writeFileSync(
    join(installDir, 'resources', 'app', 'out', 'host', 'main.mjs'),
    'host v1',
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const stage = (version: string) =>
  stageHostRuntime({
    installDir,
    exePath: join(installDir, 'ariadne.exe'),
    root,
    version,
  });

describe('host runtime copies', () => {
  it('copies the install folder with a renamed executable', async () => {
    const staged = await stage('0.1.5');
    expect(staged.nodePath).toBe(join(root, '0.1.5', 'ariadne-host.exe'));
    expect(readFileSync(staged.nodePath, 'utf8')).toBe('exe v1');
    // The installer stops anything named like the app.
    expect(existsSync(join(root, '0.1.5', 'ariadne.exe'))).toBe(false);
    const entry = staged.relocate(
      join(installDir, 'resources', 'app', 'out', 'host', 'main.mjs'),
    );
    expect(entry).toBe(
      join(root, '0.1.5', 'resources', 'app', 'out', 'host', 'main.mjs'),
    );
    expect(readFileSync(entry, 'utf8')).toBe('host v1');
    expect(readdirSync(root)).toEqual(['0.1.5']);
  });

  it('reuses a finished copy and redoes a half-made one', async () => {
    await stage('0.1.5');
    writeFileSync(join(installDir, 'ariadne.exe'), 'exe changed');
    expect(readFileSync((await stage('0.1.5')).nodePath, 'utf8')).toBe(
      'exe v1',
    );

    // A copy that stopped halfway has no executable yet.
    mkdirSync(join(root, '0.1.6'));
    const staged = await stage('0.1.6');
    expect(readFileSync(staged.nodePath, 'utf8')).toBe('exe changed');
  });

  it('refuses a version that is not a plain folder name', async () => {
    await expect(stage('../escape')).rejects.toThrow();
    await expect(stage('')).rejects.toThrow();
  });

  it('removes other versions and half-made copies', async () => {
    await stage('0.1.5');
    await stage('0.1.6');
    mkdirSync(join(root, '0.1.6.partial-123'));
    await pruneHostRuntimes(root, '0.1.6');
    expect(readdirSync(root)).toEqual(['0.1.6']);
    // No folder yet: nothing to do.
    await pruneHostRuntimes(join(dir, 'missing'), '0.1.6');
  });

  it('names the executable and the folder outside the install folder', () => {
    expect(hostExecutableName('ariadne.exe')).toBe('ariadne-host.exe');
    expect(hostExecutableName('ariadne')).toBe('ariadne-host');
    const base = windowsRuntimeRoot(
      { LOCALAPPDATA: 'C:\\Users\\t\\AppData\\Local' },
      'C:\\Users\\t',
      'ariadne',
    );
    expect(base).toBe(join('C:\\Users\\t\\AppData\\Local', 'ariadne-host'));
    // The installer stops whatever runs from a path that starts with its
    // install folder, `<LOCALAPPDATA>\Programs\ariadne`.
    expect(
      base.startsWith(join('C:\\Users\\t\\AppData\\Local', 'Programs')),
    ).toBe(false);
  });
});
