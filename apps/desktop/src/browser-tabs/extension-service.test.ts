import { describe, expect, it } from 'vitest';
import { ExtensionService, type LoadedExtension } from './extension-service.ts';
import { MAX_EXTENSIONS, type BrowserExtensionsState } from './extensions.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';

/** A profile's session as the service sees it: what runs in it. */
interface FakeSession {
  profile: string;
  running: Map<string, string>;
}

const BW: LoadedExtension = {
  id: 'nngceckbapebfimnlniiiahkandclblb',
  name: 'Bitwarden',
  version: '2025.11.0',
};

function setUp(
  options: { saved?: unknown; folders?: (string | undefined)[] } = {},
) {
  const sessions = new Map<string, FakeSession>();
  const broadcasts: BrowserExtensionsState[] = [];
  const saves: unknown[] = [];
  /** What each folder holds: an extension, or why it doesn't load. */
  const folders = new Map<string, LoadedExtension | Error>([
    ['/bw', BW],
    ['/broken', new Error('Manifest file is missing or unreadable')],
  ]);
  const choices = [...(options.folders ?? [])];
  let failSave = false;
  /** Loads waiting to finish, when a test holds them. */
  let held: (() => void)[] | undefined;
  const service = new ExtensionService<FakeSession>({
    saved: options.saved,
    save: (saved) => {
      if (failSave) throw new Error('Disk full');
      saves.push(saved);
    },
    broadcast: (state) => broadcasts.push(state),
    sessionOf(profile) {
      if (profile === 'gone') throw new Error('That profile no longer exists.');
      let session = sessions.get(profile);
      if (!session) {
        session = { profile, running: new Map() };
        sessions.set(profile, session);
      }
      return session;
    },
    async load(session, folder) {
      if (held) await new Promise<void>((resolve) => held!.push(resolve));
      const found = folders.get(folder);
      if (!found) throw new Error(`No such folder: ${folder}`);
      if (found instanceof Error) throw found;
      session.running.set(found.id, folder);
      return found;
    },
    unload: (session, id) => session.running.delete(id),
    chooseFolder: () => Promise.resolve(choices.shift()),
  });
  return {
    service,
    sessions,
    broadcasts,
    saves,
    folders,
    running: (profile: string) => [
      ...(sessions.get(profile)?.running.values() ?? []),
    ],
    failSaves: () => (failSave = true),
    hold: () => (held = []),
    release: () => {
      const waiting = held ?? [];
      held = undefined;
      for (const resolve of waiting) resolve();
    },
    list: (profile = 'personal') =>
      service.state().byProfile[profile]?.map(({ folder, on, problem }) => ({
        folder,
        on,
        problem,
      })),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('ExtensionService', () => {
  it('adds a folder the user picks, loads it and saves it', async () => {
    const t = setUp({ folders: ['/bw'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    expect(t.running('personal')).toEqual(['/bw']);
    expect(t.service.state().byProfile.personal).toEqual([
      {
        folder: '/bw',
        name: 'Bitwarden',
        version: '2025.11.0',
        on: true,
        problem: undefined,
      },
    ]);
    expect(t.saves.at(-1)).toEqual({
      personal: [
        { folder: '/bw', name: 'Bitwarden', version: '2025.11.0', on: true },
      ],
    });
    expect(t.broadcasts.at(-1)!.byProfile.personal).toHaveLength(1);
  });

  it('adds nothing when the user cancels, or a folder that does not load', async () => {
    const t = setUp({ folders: [undefined, '/broken'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    await expect(
      t.service.act({ type: 'add', profile: 'personal' }),
    ).rejects.toThrow('Manifest file is missing');
    expect(t.list()).toBeUndefined();
    expect(t.saves).toEqual([]);
  });

  it('loads the extensions turned on when a profile’s session opens', async () => {
    const t = setUp({
      saved: {
        profiles: {
          personal: [
            { folder: '/bw', name: 'Bitwarden', version: '1', on: true },
            { folder: '/off', name: 'Off', version: '1', on: false },
            { folder: '/broken', name: 'Broken', version: '1', on: true },
          ],
        },
      },
    });
    expect(t.running('personal')).toEqual([]);
    t.service.sessionOf('personal');
    t.service.sessionOf('personal');
    await flush();
    expect(t.running('personal')).toEqual(['/bw']);
    expect(t.list()).toEqual([
      { folder: '/bw', on: true, problem: undefined },
      { folder: '/off', on: false, problem: undefined },
      {
        folder: '/broken',
        on: true,
        problem: 'Manifest file is missing or unreadable',
      },
    ]);
    // The newer version from the manifest replaces the one saved.
    expect(t.service.state().byProfile.personal![0]!.version).toBe('2025.11.0');
  });

  it('never runs extensions in agents’ own profile', async () => {
    const t = setUp({
      saved: { profiles: { agent: [{ folder: '/bw', on: true }] } },
      folders: ['/bw'],
    });
    t.service.sessionOf(AGENT_PROFILE_ID);
    await t.service.act({ type: 'add', profile: AGENT_PROFILE_ID });
    await flush();
    expect(t.running(AGENT_PROFILE_ID)).toEqual([]);
    expect(t.service.state().byProfile).toEqual({});
  });

  it('turns an extension off and on again, and removes it', async () => {
    const t = setUp({ folders: ['/bw'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    const folder = '/bw';
    await t.service.act({
      type: 'turn',
      profile: 'personal',
      folder,
      on: false,
    });
    expect(t.running('personal')).toEqual([]);
    expect(t.list()).toEqual([{ folder, on: false, problem: undefined }]);
    await t.service.act({
      type: 'turn',
      profile: 'personal',
      folder,
      on: true,
    });
    expect(t.running('personal')).toEqual([folder]);
    await t.service.act({ type: 'remove', profile: 'personal', folder });
    expect(t.running('personal')).toEqual([]);
    expect(t.list()).toEqual([]);
    expect(t.saves.at(-1)).toEqual({});
  });

  it('stops an extension turned off or removed while it was still loading', async () => {
    const t = setUp({
      saved: { profiles: { personal: [{ folder: '/bw', on: true }] } },
    });
    t.hold();
    t.service.sessionOf('personal');
    await t.service.act({
      type: 'turn',
      profile: 'personal',
      folder: '/bw',
      on: false,
    });
    t.release();
    await flush();
    expect(t.running('personal')).toEqual([]);
    expect(t.list()).toEqual([
      { folder: '/bw', on: false, problem: undefined },
    ]);
  });

  it('keeps the list as it was when saving fails', async () => {
    const t = setUp({ folders: ['/bw'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    t.failSaves();
    await expect(
      t.service.act({
        type: 'remove',
        profile: 'personal',
        folder: '/bw',
      }),
    ).rejects.toThrow('Disk full');
    expect(t.list()).toEqual([{ folder: '/bw', on: true, problem: undefined }]);
    expect(t.running('personal')).toEqual(['/bw']);
  });

  it('undoes an added extension when saving it fails', async () => {
    const t = setUp({ folders: ['/bw'] });
    t.failSaves();
    await expect(
      t.service.act({ type: 'add', profile: 'personal' }),
    ).rejects.toThrow('Disk full');
    expect(t.list()).toEqual([]);
    expect(t.running('personal')).toEqual([]);
  });

  it('turns an added folder back on rather than adding it twice', async () => {
    const t = setUp({ folders: ['/bw', '/bw'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    await t.service.act({
      type: 'turn',
      profile: 'personal',
      folder: '/bw',
      on: false,
    });
    await t.service.act({ type: 'add', profile: 'personal' });
    expect(t.list()).toEqual([{ folder: '/bw', on: true, problem: undefined }]);
    expect(t.running('personal')).toEqual(['/bw']);
  });

  it('keeps MAX_EXTENSIONS per profile', async () => {
    const saved = Array.from({ length: MAX_EXTENSIONS }, (_, i) => ({
      folder: `/e${i}`,
      on: false,
    }));
    const t = setUp({
      saved: { profiles: { personal: saved } },
      folders: ['/bw'],
    });
    await expect(
      t.service.act({ type: 'add', profile: 'personal' }),
    ).rejects.toThrow(`${MAX_EXTENSIONS} extensions at most`);
  });

  it('stops and forgets a deleted profile’s extensions', async () => {
    const t = setUp({ folders: ['/bw'] });
    await t.service.act({ type: 'add', profile: 'personal' });
    t.service.forget('personal');
    expect(t.running('personal')).toEqual([]);
    expect(t.service.state().byProfile).toEqual({});
    expect(t.saves.at(-1)).toEqual({});
  });
});
