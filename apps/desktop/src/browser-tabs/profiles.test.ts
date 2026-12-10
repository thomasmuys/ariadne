import { describe, expect, it } from 'vitest';
import {
  AGENT_PROFILE_ID,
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
    const list = new ProfileList({ profiles: [] }, ids());
    expect(list.state()).toEqual({
      version: 0,
      profiles: [DEFAULT_PROFILE],
      agentProfile: AGENT_PROFILE_ID,
    });
  });

  it('adds, renames and deletes profiles, counting each change', () => {
    const list = new ProfileList({ profiles: [] }, ids());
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
    const list = new ProfileList({ profiles: [] }, ids());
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
    const list = new ProfileList({ profiles: [] }, ids());
    list.rename(DEFAULT_PROFILE.id, 'Home');
    expect(() => list.delete(DEFAULT_PROFILE.id)).toThrow(
      'The Home profile always stays.',
    );
    expect(() => list.delete('p-9')).toThrow('no longer exists');
  });

  it(`keeps ${MAX_PROFILES} profiles at most`, () => {
    const list = new ProfileList({ profiles: [] }, ids());
    for (let n = 1; n < MAX_PROFILES; n++) list.create(`P${n}`);
    expect(() => list.create('One more')).toThrow(`${MAX_PROFILES} profiles`);
  });

  it('reads back only sound saved profiles', () => {
    const list = new ProfileList(
      {
        profiles: [
          { id: 'personal', name: 'Home' },
          { id: 'p-a', name: 'Studio' },
          { id: 'p-b', name: 'studio' },
          { id: 'p-a', name: 'Again' },
          { id: AGENT_PROFILE_ID, name: 'Agents' },
          { id: '../../x', name: 'Bad id' },
          { id: 'p-c', name: '  ' },
        ],
        agentProfile: 'p-a',
      },
      ids(),
    );
    expect(list.state().profiles).toEqual([
      { id: 'personal', name: 'Home' },
      { id: 'p-a', name: 'Studio' },
    ]);
    expect(list.state().agentProfile).toBe('p-a');
  });

  it('sends agents to their own profile unless a known one was chosen', () => {
    for (const agentProfile of [undefined, 'p-gone', 7, AGENT_PROFILE_ID]) {
      const list = new ProfileList({ profiles: [], agentProfile }, ids());
      expect(list.state().agentProfile).toBe(AGENT_PROFILE_ID);
    }
  });

  it('points agents at a profile, and back at their own when it goes', () => {
    const list = new ProfileList({ profiles: [] }, ids());
    const work = list.create('Work');
    expect(list.setAgentProfile(work.id)).toBe(true);
    expect(list.setAgentProfile(work.id)).toBe(false);
    expect(list.saved()).toEqual({
      profiles: [DEFAULT_PROFILE, work],
      agentProfile: work.id,
    });
    expect(() => list.setAgentProfile('p-9')).toThrow('no longer exists');
    list.delete(work.id);
    expect(list.state()).toMatchObject({
      version: 3,
      agentProfile: AGENT_PROFILE_ID,
    });
    expect(list.setAgentProfile(DEFAULT_PROFILE.id)).toBe(true);
    expect(list.setAgentProfile(AGENT_PROFILE_ID)).toBe(true);
  });
});

describe('profiles', () => {
  it('keep the default in the partition tabs used before profiles', () => {
    expect(profilePartition(DEFAULT_PROFILE.id)).toBe('persist:browser');
    expect(profilePartition('p-1')).toBe('persist:browser-p-1');
    expect(profilePartition(AGENT_PROFILE_ID)).toBe('persist:browser-agent');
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
    expect(
      parseProfileAction({ type: 'agent-profile', id: AGENT_PROFILE_ID }),
    ).toEqual({ type: 'agent-profile', id: AGENT_PROFILE_ID });
    expect(parseProfileAction({ type: 'delete', id: '../x' })).toBeUndefined();
    expect(
      parseProfileAction({ type: 'agent-profile', id: 7 }),
    ).toBeUndefined();
    expect(parseProfileAction({ type: 'create' })).toBeUndefined();
    expect(parseProfileAction('create')).toBeUndefined();
  });
});
