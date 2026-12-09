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

const hostMain = () =>
  join(installDir, 'resources', 'app', 'out', 'host', 'main.mjs');
const stage = (version: string) =>
  stageHostRuntime({
    installDir,
    exePath: join(installDir, 'ariadne.exe'),
    marker: hostMain(),
    root,
    version,
  });

describe('host runtime copies', () => {
  it('copies the install folder with a renamed executable', async () => {
    const staged = await stage('0.1.5');
    expect(staged.name).toMatch(/^0\.1\.5-[0-9a-f]{10}$/);
    const target = join(root, staged.name);
    expect(staged.nodePath).toBe(join(target, 'ariadne-host.exe'));
    expect(readFileSync(staged.nodePath, 'utf8')).toBe('exe v1');
    // The installer stops anything named like the app.
    expect(existsSync(join(target, 'ariadne.exe'))).toBe(false);
    const entry = staged.relocate(hostMain());
    expect(entry).toBe(
      join(target, 'resources', 'app', 'out', 'host', 'main.mjs'),
    );
    expect(readFileSync(entry, 'utf8')).toBe('host v1');
    expect(readdirSync(root)).toEqual([staged.name]);
  });

  it('reuses the copy of the same build and makes a new one for another', async () => {
    const first = await stage('0.1.5');
    expect((await stage('0.1.5')).name).toBe(first.name);

    // Another build with the same version (a local or re-run build).
    writeFileSync(hostMain(), 'host v2, longer');
    const second = await stage('0.1.5');
    expect(second.name).not.toBe(first.name);
    expect(readFileSync(second.relocate(hostMain()), 'utf8')).toBe(
      'host v2, longer',
    );
  });

  it('redoes a copy that stopped halfway', async () => {
    const first = await stage('0.1.5');
    rmSync(first.nodePath);
    const again = await stage('0.1.5');
    expect(again.name).toBe(first.name);
    expect(readFileSync(again.nodePath, 'utf8')).toBe('exe v1');
  });

  it('refuses a version that is not a plain folder name', async () => {
    await expect(stage('../escape')).rejects.toThrow();
    await expect(stage('')).rejects.toThrow();
  });

  it('removes other copies, half-made ones and old trash', async () => {
    await stage('0.1.5');
    const keep = await stage('0.1.6');
    mkdirSync(join(root, '0.1.6-abc.partial-123'));
    mkdirSync(join(root, '.trash-1-2-0.1.4'));
    await pruneHostRuntimes(root, keep.name);
    expect(readdirSync(root)).toEqual([keep.name]);
    // No folder yet: nothing to do.
    await pruneHostRuntimes(join(dir, 'missing'), keep.name);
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
