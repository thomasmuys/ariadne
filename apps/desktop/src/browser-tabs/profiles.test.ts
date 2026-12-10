import { describe, expect, it } from 'vitest';
import {
  AGENT_PROFILE_ID,
  AGENT_TABS_PROFILE,
  cleanProfileName,
  DEFAULT_PROFILE,
  MAX_PROFILE_NAME,
  MAX_PROFILES,
  parseProfileAction,
  profilePartition,
  ProfileList,
} from './profiles.ts';

const ids = () => {
  let next = 0;
  return () => `p-${++next}`;
};
const names = (list: ProfileList) =>
  list.state().profiles.map((profile) => profile.name);

describe('ProfileList', () => {
  it('starts with the default profile', () => {
    const list = new ProfileList([], ids());
    expect(list.state()).toEqual({ version: 0, profiles: [DEFAULT_PROFILE] });
  });

  it('adds, renames and deletes profiles, counting each change', () => {
    const list = new ProfileList([], ids());
    const studio = list.create('  Studio\n work ');
    expect(studio).toEqual({ id: 'p-1', name: 'Studio work' });
    expect(list.rename(studio.id, 'Studio')).toBe(true);
    expect(list.rename(studio.id, 'Studio')).toBe(false);
    expect(names(list)).toEqual(['Personal', 'Studio']);
    list.delete(studio.id);
    expect(names(list)).toEqual(['Personal']);
    expect(list.state().version).toBe(3);
  });

  it('needs a name no other profile has, ignoring case', () => {
    const list = new ProfileList([], ids());
    list.create('Studio');
    expect(() => list.create('   ')).toThrow('Give the profile a name.');
    expect(() => list.create('studio')).toThrow('already a profile');
    expect(() => list.rename(DEFAULT_PROFILE.id, 'STUDIO')).toThrow(
      'already a profile',
    );
    // A profile may change the case of its own name.
    expect(list.rename('p-1', 'STUDIO')).toBe(true);
  });

  it('keeps the default profile, which may be renamed', () => {
    const list = new ProfileList([], ids());
    list.rename(DEFAULT_PROFILE.id, 'Home');
    expect(() => list.delete(DEFAULT_PROFILE.id)).toThrow(
      'The Home profile always stays.',
    );
    expect(() => list.delete('p-9')).toThrow('no longer exists');
  });

  it(`keeps ${MAX_PROFILES} profiles at most`, () => {
    const list = new ProfileList([], ids());
    for (let n = 1; n < MAX_PROFILES; n++) list.create(`P${n}`);
    expect(() => list.create('One more')).toThrow(`${MAX_PROFILES} profiles`);
  });

  it('reads back only sound saved profiles', () => {
    const list = new ProfileList(
      [
        { id: 'personal', name: 'Home' },
        { id: 'p-a', name: 'Studio' },
        { id: 'p-b', name: 'studio' },
        { id: 'p-a', name: 'Again' },
        { id: AGENT_PROFILE_ID, name: 'Agents' },
        { id: '../../x', name: 'Bad id' },
        { id: 'p-c', name: '  ' },
      ],
      ids(),
    );
    expect(list.state().profiles).toEqual([
      { id: 'personal', name: 'Home' },
      { id: 'p-a', name: 'Studio' },
    ]);
  });
});

describe('profiles', () => {
  it('keep the default in the partition tabs used before profiles', () => {
    expect(profilePartition(DEFAULT_PROFILE.id)).toBe('persist:browser');
    expect(profilePartition('p-1')).toBe('persist:browser-p-1');
    expect(profilePartition(AGENT_PROFILE_ID)).toBe('persist:browser-agent');
  });

  it("give agents' tabs the shared default profile until Thomas chooses", () => {
    expect(AGENT_TABS_PROFILE).toBe(DEFAULT_PROFILE.id);
  });

  it('clean names to one short line', () => {
    expect(cleanProfileName(' a b\tc ')).toBe('a b c');
    expect(cleanProfileName('x'.repeat(100))).toHaveLength(MAX_PROFILE_NAME);
  });

  it('parse what a window sends', () => {
    expect(parseProfileAction({ type: 'create', name: 'Studio' })).toEqual({
      type: 'create',
      name: 'Studio',
    });
    expect(
      parseProfileAction({ type: 'rename', id: 'p-1', name: 'Work' }),
    ).toEqual({ type: 'rename', id: 'p-1', name: 'Work' });
    expect(parseProfileAction({ type: 'delete', id: 'p-1' })).toEqual({
      type: 'delete',
      id: 'p-1',
    });
    expect(parseProfileAction({ type: 'delete', id: '../x' })).toBeUndefined();
    expect(parseProfileAction({ type: 'create' })).toBeUndefined();
    expect(parseProfileAction('create')).toBeUndefined();
  });
});
