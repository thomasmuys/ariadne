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
    saved: [],
    save: vi.fn((list) => events.push(`save ${list.length}`)),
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
    });
    expect(options.broadcast).not.toHaveBeenCalled();
  });

  it('does not report a failed clear: the profile is gone either way', async () => {
    const { service } = setUp({
      saved: [{ id: 'p-9', name: 'Old' }],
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
});
