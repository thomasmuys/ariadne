import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { folderSize, freeSpace } from './update-space.ts';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-space-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('folderSize', () => {
  it('adds up the files in every folder', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'resources', 'locales'), { recursive: true });
    writeFileSync(join(dir, 'Ariadne.exe'), Buffer.alloc(1000));
    writeFileSync(join(dir, 'resources', 'app.asar'), Buffer.alloc(250));
    writeFileSync(join(dir, 'resources', 'locales', 'nl.pak'), Buffer.alloc(5));
    expect(await folderSize(dir)).toBe(1255);
  });

  it('gives up on a folder too large to be an app', async () => {
    const dir = tempDir();
    for (let i = 0; i < 5; i++) writeFileSync(join(dir, `${i}.txt`), 'x');
    expect(await folderSize(dir, 4)).toBeUndefined();
    expect(await folderSize(dir, 5)).toBe(5);
  });

  it('knows nothing of a folder it cannot read', async () => {
    expect(await folderSize(join(tempDir(), 'missing'))).toBeUndefined();
  });
});

describe('freeSpace', () => {
  it('measures a folder not made yet at its nearest parent', async () => {
    const dir = tempDir();
    const here = await freeSpace(dir);
    expect(here).toBeGreaterThan(0);
    const later = await freeSpace(join(dir, 'pending', 'not-yet'));
    // Same drive, measured moments apart.
    expect(Math.abs(later - here)).toBeLessThan(512 * 1024 * 1024);
  });
});
