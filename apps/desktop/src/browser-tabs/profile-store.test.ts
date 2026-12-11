import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileStore } from './profile-store.ts';
import { MAX_PROFILE_NAME, MAX_PROFILES, ProfileList } from './profiles.ts';
import { MAX_SITE_RULES } from './site-rules.ts';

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
  it('reads back a full file: every profile and site rule at its longest', () => {
    const path = file();
    let next = 0;
    const newId = () => `p-${(++next).toString(16).padStart(12, '0')}`;
    const list = new ProfileList({ profiles: [] }, newId);
    for (let i = 1; i < MAX_PROFILES; i++) {
      list.create(`${i}`.padEnd(MAX_PROFILE_NAME, '"'));
    }
    const last = list.state().profiles.at(-1)!.id;
    // Each host is 253 characters, four labels of 63.
    const label = 'a'.repeat(60);
    for (let i = 0; i < MAX_SITE_RULES; i++) {
      const host = [
        `${i}`.padStart(3, '0') + label,
        label,
        label,
        label + 'abc',
      ]
        .join('.')
        .slice(0, 253);
      list.setSiteRule(`*.${host}`, last);
    }
    new ProfileStore(path).save(list.saved());
    const read = new ProfileList(new ProfileStore(path).load(), newId).state();
    expect(read.profiles).toHaveLength(MAX_PROFILES);
    expect(read.siteRules).toHaveLength(MAX_SITE_RULES);
  });

  it('saves and loads the profiles', () => {
    const path = file();
    const store = new ProfileStore(path);
    expect(store.load()).toEqual({ profiles: [] });
    store.save({
      profiles: [{ id: 'p-1', name: 'Studio' }],
      agentProfile: 'p-1',
    });
    expect(new ProfileStore(path).load()).toEqual({
      profiles: [{ id: 'p-1', name: 'Studio' }],
      agentProfile: 'p-1',
    });
  });

  it('reads a broken, odd or huge file as no profiles', () => {
    const path = file();
    const store = new ProfileStore(path);
    store.save({ profiles: [] });
    for (const text of [
      '{',
      'null',
      '{"profiles":{}}',
      JSON.stringify({ profiles: [{ id: 'p-1', name: 'x'.repeat(70_000) }] }),
    ]) {
      writeFileSync(path, text);
      expect(store.load()).toEqual({ profiles: [] });
    }
    // A file from before agents had a profile of their own reads too.
    writeFileSync(
      path,
      '{"profiles":[{"id":"p-1"},7,{"id":"p-2","name":"B"}]}',
    );
    expect(store.load()).toStrictEqual({
      profiles: [{ id: 'p-2', name: 'B' }],
      agentProfile: undefined,
      siteRules: undefined,
    });
  });
});
