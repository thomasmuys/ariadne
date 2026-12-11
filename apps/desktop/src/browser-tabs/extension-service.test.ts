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
  const discarded: string[] = [];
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
    async load(session, { folder }) {
      if (held) await new Promise<void>((resolve) => held!.push(resolve));
      const found = folders.get(folder);
      if (!found) throw new Error(`No such folder: ${folder}`);
      if (found instanceof Error) throw found;
      session.running.set(found.id, folder);
      return found;
    },
    unload(session, id) {
      if (!session.running.delete(id)) return false;
      // The session tells of every stop it makes, as Electron's does.
      service.unloaded(session.profile, id);
      return true;
    },
    discard: (folder) => {
      discarded.push(folder);
      return Promise.resolve();
    },
    chooseFolder: () => Promise.resolve(choices.shift()),
  });
  return {
    service,
    sessions,
    broadcasts,
    saves,
    folders,
    discarded,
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
        store: false,
        name: 'Bitwarden',
        version: '2025.11.0',
        on: true,
        problem: undefined,
      },
    ]);
    expect(t.saves.at(-1)).toEqual({
      personal: [
        {
          folder: '/bw',
          store: false,
          name: 'Bitwarden',
          version: '2025.11.0',
          on: true,
        },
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

  describe('from the Chrome Web Store', () => {
    const STORE = '/store/personal/nngceckbapebfimnlniiiahkandclblb';
    const installed = (t: ReturnType<typeof setUp>, version = '2025.11.0') => {
      const session = t.sessions.get('personal')!;
      session.running.set(BW.id, STORE);
      t.service.installed('personal', STORE, { ...BW, version });
    };

    it('lists an extension the store installed, turned on, and saves it', () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      expect(t.service.state().byProfile.personal).toEqual([
        {
          folder: STORE,
          store: true,
          name: 'Bitwarden',
          version: '2025.11.0',
          on: true,
          problem: undefined,
        },
      ]);
      expect(t.saves.at(-1)).toEqual({
        personal: [
          {
            folder: STORE,
            store: true,
            name: 'Bitwarden',
            version: '2025.11.0',
            on: true,
          },
        ],
      });
    });

    it('takes a new version for the one it lists, and its own loads for none', async () => {
      const t = setUp({
        saved: {
          profiles: {
            personal: [{ folder: STORE, store: true, name: 'B', on: true }],
          },
        },
      });
      t.folders.set(STORE, BW);
      t.hold();
      t.service.sessionOf('personal');
      // Its own load, seen by the session before it finishes.
      t.service.installed('personal', STORE, { ...BW, version: '0.1' });
      t.release();
      await flush();
      expect(t.service.state().byProfile.personal![0]!.version).toBe(
        '2025.11.0',
      );
      // An update: the stop it announced is no removal.
      t.service.expectUnload('personal', BW.id);
      t.service.unloaded('personal', BW.id);
      installed(t, '2026.1.0');
      expect(t.list()).toEqual([
        { folder: STORE, on: true, problem: undefined },
      ]);
      expect(t.service.state().byProfile.personal![0]!.version).toBe(
        '2026.1.0',
      );
    });

    it('says why a new version did not load', () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      t.service.failed('personal', STORE, new Error('Bad manifest'));
      expect(t.list()).toEqual([
        { folder: STORE, on: true, problem: 'Bad manifest' },
      ]);
    });

    it('turns an extension the store installed again back on', async () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      await t.service.act({
        type: 'turn',
        profile: 'personal',
        folder: STORE,
        on: false,
      });
      expect(t.running('personal')).toEqual([]);
      installed(t);
      expect(t.list()).toEqual([
        { folder: STORE, on: true, problem: undefined },
      ]);
    });

    it('drops one the store removed, but only turns off a folder the user added', async () => {
      const t = setUp({ folders: ['/reader'] });
      t.folders.set('/reader', { ...BW, id: 'a'.repeat(32), name: 'Reader' });
      t.service.sessionOf('personal');
      installed(t);
      await t.service.act({ type: 'add', profile: 'personal' });
      t.service.unloaded('personal', BW.id);
      t.service.unloaded('personal', 'a'.repeat(32));
      expect(t.list()).toEqual([
        { folder: '/reader', on: false, problem: undefined },
      ]);
      expect(t.discarded).toEqual([]);
    });

    it('deletes the files of one removed in Settings or with its profile', async () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      await t.service.act({
        type: 'remove',
        profile: 'personal',
        folder: STORE,
      });
      expect(t.running('personal')).toEqual([]);
      expect(t.discarded).toEqual([STORE]);
      installed(t);
      t.service.forget('personal');
      expect(t.discarded).toEqual([STORE, STORE]);
    });

    it('stops and deletes an install past MAX_EXTENSIONS', () => {
      const saved = Array.from({ length: MAX_EXTENSIONS }, (_, i) => ({
        folder: `/e${i}`,
        on: false,
      }));
      const t = setUp({ saved: { profiles: { personal: saved } } });
      t.service.sessionOf('personal');
      expect(t.service.isFull('personal')).toBe(true);
      installed(t);
      expect(t.running('personal')).toEqual([]);
      expect(t.discarded).toEqual([STORE]);
      expect(t.list()).toHaveLength(MAX_EXTENSIONS);
    });

    it('tells whether a folder is listed and on', async () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      expect(t.service.isOn('personal', STORE)).toBe(true);
      await t.service.act({
        type: 'turn',
        profile: 'personal',
        folder: STORE,
        on: false,
      });
      expect(t.service.isOn('personal', STORE)).toBe(false);
      expect(t.service.isListed('personal', STORE)).toBe(true);
      expect(t.service.isListed('personal', '/other')).toBe(false);
    });

    it('still hears a removal after turning off one the updater had stopped', async () => {
      const t = setUp();
      t.service.sessionOf('personal');
      installed(t);
      // The updater stopped it; the user turns it off before the new version loads.
      t.service.expectUnload('personal', BW.id);
      t.sessions.get('personal')!.running.delete(BW.id);
      t.service.unloaded('personal', BW.id);
      await t.service.act({
        type: 'turn',
        profile: 'personal',
        folder: STORE,
        on: false,
      });
      await t.service.act({
        type: 'turn',
        profile: 'personal',
        folder: STORE,
        on: true,
      });
      installed(t);
      // Removed on the store's page: no leftover expected stop hides it.
      t.service.unloaded('personal', BW.id);
      expect(t.list()).toEqual([]);
    });
  });
});
