import { describe, expect, it, vi } from 'vitest';
import {
  ProfileService,
  type ProfileServiceOptions,
} from './profile-service.ts';
import { AGENT_PROFILE_ID, DEFAULT_PROFILE } from './profiles.ts';

function setUp(change: Partial<ProfileServiceOptions<string>> = {}) {
  let next = 0;
  const events: string[] = [];
  const options: ProfileServiceOptions<string> = {
    saved: { profiles: [] },
    save: vi.fn((list) => events.push(`save ${list.profiles.length}`)),
    newId: () => `p-${++next}`,
    broadcast: vi.fn((state) => events.push(`broadcast v${state.version}`)),
    closeProfile: (id) => events.push(`close ${id}`),
    openSession: vi.fn((partition: string) => `session ${partition}`),
    clearPartition: vi.fn((partition: string) => {
      events.push(`clear ${partition}`);
      return Promise.resolve();
    }),
    ...change,
  };
  return { service: new ProfileService(options), options, events };
}

describe('ProfileService', () => {
  it('saves a change before windows hear of it', async () => {
    const { service, events } = setUp();
    await service.act({ type: 'create', name: 'Studio' });
    await service.act({ type: 'rename', id: 'p-1', name: 'Studio' });
    expect(events).toEqual(['save 2', 'broadcast v1']);
  });

  it('closes, forgets and clears a deleted profile', async () => {
    const { service, events, options } = setUp();
    await service.act({ type: 'create', name: 'Studio' });
    expect(service.sessionOf('p-1')).toBe('session persist:browser-p-1');
    await service.act({ type: 'delete', id: 'p-1' });
    expect(events.slice(2)).toEqual([
      'save 1',
      'broadcast v2',
      'close p-1',
      'clear persist:browser-p-1',
    ]);
    expect(() => service.sessionOf('p-1')).toThrow('no longer exists');
    expect(options.openSession).toHaveBeenCalledTimes(1);
  });

  it("closes agents' tabs, then clears their own profile, keeping its session", async () => {
    const { service, events, options } = setUp();
    service.sessionOf(AGENT_PROFILE_ID);
    await service.act({ type: 'clear-agent-profile' });
    expect(events).toEqual(['close agent', 'clear persist:browser-agent']);
    expect(options.save).not.toHaveBeenCalled();
    expect(service.sessionOf(AGENT_PROFILE_ID)).toBe(
      'session persist:browser-agent',
    );
    expect(options.openSession).toHaveBeenCalledTimes(1);
  });

  it("reports a failed clear of agents' profile", async () => {
    const { service } = setUp({
      clearPartition: () => Promise.reject(new Error('busy')),
    });
    await expect(service.act({ type: 'clear-agent-profile' })).rejects.toThrow(
      'busy',
    );
  });

  it('keeps the list as it was when saving fails', async () => {
    const { service, options } = setUp({
      save: () => {
        throw new Error('Disk full');
      },
    });
    await expect(
      service.act({ type: 'create', name: 'Studio' }),
    ).rejects.toThrow('Disk full');
    expect(service.state()).toEqual({
      version: 0,
      profiles: [DEFAULT_PROFILE],
      agentProfile: AGENT_PROFILE_ID,
      siteRules: [],
    });
    expect(options.broadcast).not.toHaveBeenCalled();
  });

  it('does not report a failed clear: the profile is gone either way', async () => {
    const { service } = setUp({
      saved: { profiles: [{ id: 'p-9', name: 'Old' }] },
      clearPartition: () => Promise.reject(new Error('busy')),
    });
    await expect(
      service.act({ type: 'delete', id: 'p-9' }),
    ).resolves.toBeUndefined();
  });

  it("makes each session once, agents' own included", () => {
    const { service, options } = setUp();
    expect(service.sessionOf(DEFAULT_PROFILE.id)).toBe(
      'session persist:browser',
    );
    service.sessionOf(DEFAULT_PROFILE.id);
    expect(service.sessionOf(AGENT_PROFILE_ID)).toBe(
      'session persist:browser-agent',
    );
    expect(options.openSession).toHaveBeenCalledTimes(2);
    expect(() => service.check('p-7')).toThrow('no longer exists');
  });

  it('saves site rules and picks the profile for links from other apps', async () => {
    const { service, options } = setUp();
    await service.act({ type: 'create', name: 'Work' });
    await service.act({
      type: 'site-rule',
      site: '*.contoso.com',
      profile: 'p-1',
    });
    const saves = vi.mocked(options.save).mock.calls.length;
    // The same rule again changes nothing and saves nothing.
    await service.act({
      type: 'site-rule',
      site: '*.Contoso.com',
      profile: 'p-1',
    });
    expect(options.save).toHaveBeenCalledTimes(saves);
    expect(options.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        siteRules: [{ site: '*.contoso.com', profile: 'p-1' }],
      }),
    );
    expect(service.profileForLink('https://mail.contoso.com/x')).toBe('p-1');
    expect(service.profileForLink('https://example.com/')).toBeUndefined();
    await service.act({ type: 'remove-site-rule', site: '*.contoso.com' });
    expect(
      service.profileForLink('https://mail.contoso.com/x'),
    ).toBeUndefined();
    expect(options.broadcast).toHaveBeenLastCalledWith(
      expect.objectContaining({ siteRules: [] }),
    );
  });

  it('saves where agents browse, and sends them home with a deleted profile', async () => {
    const { service, options, events } = setUp();
    expect(service.agentProfile()).toBe(AGENT_PROFILE_ID);
    await service.act({ type: 'create', name: 'Work' });
    await service.act({ type: 'agent-profile', id: 'p-1' });
    await service.act({ type: 'agent-profile', id: 'p-1' });
    expect(service.agentProfile()).toBe('p-1');
    expect(options.save).toHaveBeenLastCalledWith({
      profiles: [DEFAULT_PROFILE, { id: 'p-1', name: 'Work' }],
      agentProfile: 'p-1',
      siteRules: [],
    });
    await service.act({ type: 'delete', id: 'p-1' });
    expect(service.agentProfile()).toBe(AGENT_PROFILE_ID);
    expect(events).toContain('close p-1');
    await expect(
      service.act({ type: 'agent-profile', id: 'p-1' }),
    ).rejects.toThrow('no longer exists');
  });

  it('opens a run’s tabs in its identity’s profile while that profile exists', async () => {
    const { service } = setUp();
    await service.act({ type: 'create', name: 'Work' });
    expect(service.agentProfile('p-1')).toBe('p-1');
    expect(service.agentProfile(AGENT_PROFILE_ID)).toBe(AGENT_PROFILE_ID);
    await service.act({ type: 'agent-profile', id: DEFAULT_PROFILE.id });
    // Deleted, or never there: Settings › Browser's choice.
    expect(service.agentProfile('p-9')).toBe(DEFAULT_PROFILE.id);
  });

  it('keeps where agents browse when saving it fails', async () => {
    const { service, options } = setUp({
      saved: {
        profiles: [{ id: 'p-1', name: 'Work' }],
        agentProfile: 'p-1',
      },
      save: () => {
        throw new Error('Disk full');
      },
    });
    await expect(
      service.act({ type: 'agent-profile', id: AGENT_PROFILE_ID }),
    ).rejects.toThrow('Disk full');
    expect(service.agentProfile()).toBe('p-1');
    expect(options.broadcast).not.toHaveBeenCalled();
  });
});
