import { describe, expect, it } from 'vitest';
import { AGENT_PROFILE_ID } from '../../browser-tabs/profiles.ts';
import { profileBadge } from './tab-display.ts';

const one = {
  version: 0,
  profiles: [{ id: 'personal', name: 'Personal' }],
  agentProfile: AGENT_PROFILE_ID,
  siteRules: [],
};
const two = {
  ...one,
  profiles: [...one.profiles, { id: 'p-1', name: 'Work' }],
};

describe('profileBadge', () => {
  it('names profiles once there are two to tell apart', () => {
    expect(profileBadge(one, { profile: 'personal' })).toBeUndefined();
    expect(profileBadge(two, { profile: 'p-1' })).toBe('Work');
    expect(profileBadge(undefined, { profile: 'p-1' })).toBeUndefined();
  });

  it("always names the user's profile on an agent's tab, never agents' own", () => {
    expect(profileBadge(one, { profile: 'personal', byAgent: true })).toBe(
      'Personal',
    );
    expect(
      profileBadge(two, { profile: AGENT_PROFILE_ID, byAgent: true }),
    ).toBeUndefined();
  });
});
