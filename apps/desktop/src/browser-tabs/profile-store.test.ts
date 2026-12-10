import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileStore } from './profile-store.ts';

let folder: string | undefined;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

const file = () => {
  folder = mkdtempSync(join(tmpdir(), 'profiles-'));
  return join(folder, 'data', 'browser-profiles.json');
};

describe('ProfileStore', () => {
  it('saves and loads the profiles', () => {
    const path = file();
    const store = new ProfileStore(path);
    expect(store.load()).toEqual([]);
    store.save([{ id: 'p-1', name: 'Studio' }]);
    expect(new ProfileStore(path).load()).toEqual([
      { id: 'p-1', name: 'Studio' },
    ]);
  });

  it('reads a broken, odd or huge file as no profiles', () => {
    const path = file();
    const store = new ProfileStore(path);
    store.save([]);
    for (const text of [
      '{',
      'null',
      '{"profiles":{}}',
      JSON.stringify({ profiles: [{ id: 'p-1', name: 'x'.repeat(20_000) }] }),
    ]) {
      writeFileSync(path, text);
      expect(store.load()).toEqual([]);
    }
    writeFileSync(
      path,
      '{"profiles":[{"id":"p-1"},7,{"id":"p-2","name":"B"}]}',
    );
    expect(store.load()).toEqual([{ id: 'p-2', name: 'B' }]);
  });
});
