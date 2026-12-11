import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DownloadFolderStore, writeNewFile } from './download-folder.ts';

let folder: string | undefined;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

const file = () => {
  folder = mkdtempSync(join(tmpdir(), 'downloads-'));
  return join(folder, 'data', 'browser-downloads.json');
};
const SYSTEM = join(tmpdir(), 'Downloads');

describe('DownloadFolderStore', () => {
  it('uses the system folder until one is chosen, and keeps the choice', () => {
    const path = file();
    const store = new DownloadFolderStore(path, () => SYSTEM);
    expect(store.get()).toEqual({ folder: SYSTEM, defaultFolder: true });
    const chosen = join(tmpdir(), 'nas');
    store.set(chosen);
    expect(store.get()).toEqual({ folder: chosen, defaultFolder: false });
    expect(new DownloadFolderStore(path, () => SYSTEM).get()).toEqual({
      folder: chosen,
      defaultFolder: false,
    });
    store.set(undefined);
    expect(new DownloadFolderStore(path, () => SYSTEM).get()).toEqual({
      folder: SYSTEM,
      defaultFolder: true,
    });
  });

  it('reads a broken, odd or relative folder as the system one', () => {
    const path = file();
    new DownloadFolderStore(path, () => SYSTEM).set(undefined);
    for (const text of [
      '{',
      'null',
      '{"folder":7}',
      '{"folder":"relative/path"}',
      JSON.stringify({ folder: `/${'x'.repeat(5000)}` }),
    ]) {
      writeFileSync(path, text);
      expect(
        new DownloadFolderStore(path, () => SYSTEM).get().defaultFolder,
      ).toBe(true);
    }
  });

  it('refuses a folder that is not a full path', () => {
    const store = new DownloadFolderStore(file(), () => SYSTEM);
    expect(() => store.set('Downloads')).toThrow(/folder/);
    expect(store.get().defaultFolder).toBe(true);
  });
});

describe('writeNewFile', () => {
  it('writes a new file and never replaces one', async () => {
    folder = mkdtempSync(join(tmpdir(), 'downloads-'));
    const path = join(folder, 'a.pdf');
    await writeNewFile(path, new Uint8Array([1, 2]));
    expect([...readFileSync(path)]).toEqual([1, 2]);
    await expect(writeNewFile(path, new Uint8Array([3]))).rejects.toThrow();
    expect([...readFileSync(path)]).toEqual([1, 2]);
  });
});
