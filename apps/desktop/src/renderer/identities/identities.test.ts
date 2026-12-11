// @vitest-environment happy-dom
import type { HostEvent, IdentitySetup, Project } from '@ariadne/contracts';
import { NO_GIT } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  resetConnectionNames,
  useConnectionNames,
} from '../connection-names.ts';
import {
  AGENT_PROFILE_ID,
  type BrowserProfiles,
} from '../../browser-tabs/profiles.ts';
import type { Picker } from '../picker/picker.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import {
  connectionChoices,
  deleteWords,
  identitiesSection,
} from './identities-section.ts';
import {
  connectionIn,
  hasIdentities,
  identityOf,
  resetIdentities,
  useIdentitySetup,
} from './identity-setup.ts';
import { browserChoices, browserPick } from './identity-browser.ts';
import {
  createIdentitySuggestions,
  shownSuggestion,
} from './identity-suggestions.ts';
import {
  identityChoices,
  projectIdentityField,
} from './project-identity-field.ts';

const PERSONAL = '00000000-0000-4000-8000-0000000000a1';
const WORK = '00000000-0000-4000-8000-0000000000a2';
const OWN = { claude: 'claude', codex: 'codex', gemini: 'gemini' } as const;
const SETUP: IdentitySetup = {
  defaultId: PERSONAL,
  identities: [
    {
      id: PERSONAL,
      name: 'Personal',
      connections: OWN,
      git: NO_GIT,
      browserProfile: null,
    },
    {
      id: WORK,
      name: 'Work',
      connections: { ...OWN, claude: 'claude-0a1b2c3d' },
      git: NO_GIT,
      browserProfile: 'p-work',
    },
  ],
};
const WORK_CLAUDE = {
  id: 'claude-0a1b2c3d' as const,
  harness: 'claude' as const,
  name: 'Claude at work',
  folder: '/w',
  own: true,
};

const PROFILES: BrowserProfiles = {
  version: 1,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-work', name: 'Work' },
  ],
  agentProfile: AGENT_PROFILE_ID,
  siteRules: [],
};

const project = (fields: Partial<Project>): Project =>
  ({ id: 'p1', name: 'Day job', identityId: null, ...fields }) as Project;

afterEach(() => {
  resetIdentities();
  resetConnectionNames();
  document.body.innerHTML = '';
});

describe('who a project works as', () => {
  it('is its own identity, or the default for none or a deleted one', () => {
    expect(identityOf(project({}))).toBeUndefined();
    useIdentitySetup(SETUP);
    expect(identityOf(project({ identityId: WORK }))?.name).toBe('Work');
    expect(identityOf(project({}))?.name).toBe('Personal');
    expect(identityOf(null)?.name).toBe('Personal');
    expect(identityOf(project({ identityId: 'gone' }))?.name).toBe('Personal');
    expect(connectionIn(project({ identityId: WORK }), 'claude')).toBe(
      'claude-0a1b2c3d',
    );
    // Tools with one connection share it.
    expect(connectionIn(project({ identityId: WORK }), 'copilot')).toBe(
      'copilot',
    );
  });

  it('shows a choice only once there is more than one identity', () => {
    useIdentitySetup({ ...SETUP, identities: SETUP.identities.slice(0, 1) });
    expect(hasIdentities()).toBe(false);
    useIdentitySetup(SETUP);
    expect(hasIdentities()).toBe(true);
  });
});

describe('the project’s Identity field', () => {
  it('offers the default by the name it stands for, then each identity', () => {
    expect(identityChoices(SETUP)).toEqual([
      { value: '', text: 'Default (Personal)' },
      { value: PERSONAL, text: 'Personal' },
      { value: WORK, text: 'Work' },
    ]);
  });

  it('saves a pick, and shows the stored one again when saving fails', async () => {
    useIdentitySetup(SETUP);
    const saved: (string | null)[] = [];
    let fail = false;
    const field = projectIdentityField(project({}), (id) => {
      saved.push(id);
      return fail ? Promise.reject(new Error('no')) : Promise.resolve();
    });
    document.body.append(field);
    const picker = field.querySelector<Picker>('.project-identity')!;
    expect(picker.value).toBe('');
    picker.value = WORK;
    picker.dispatchEvent(new Event('change'));
    fail = true;
    picker.value = PERSONAL;
    picker.dispatchEvent(new Event('change'));
    await Promise.resolve();
    await Promise.resolve();
    expect(saved).toEqual([WORK, PERSONAL]);
    expect(picker.value).toBe('');
  });
});

describe('Settings › Identities', () => {
  it('offers each tool’s own connection, then those added for it', () => {
    useConnectionNames({}, [WORK_CLAUDE]);
    expect(connectionChoices('claude')).toEqual([
      { value: 'claude', text: 'Claude Code' },
      { value: 'claude-0a1b2c3d', text: 'Claude at work' },
    ]);
    expect(connectionChoices('codex')).toEqual([
      { value: 'codex', text: 'Codex' },
    ]);
  });

  it('says which projects move to the default before deleting', () => {
    const work = SETUP.identities[1]!;
    expect(deleteWords(work, SETUP, [])).toBe('Confirm delete');
    expect(
      deleteWords(work, SETUP, [
        project({ name: 'Day job', identityId: WORK }),
        project({ name: 'Side', identityId: null }),
        project({ name: 'Client', identityId: WORK }),
      ]),
    ).toBe('Delete? Day job, Client move to Personal');
  });

  /** What the host answers: an update applied to the setup it holds. */
  let held: IdentitySetup = SETUP;
  function answer(method: string, params: unknown): IdentitySetup {
    if (method !== 'identities.update') return held;
    const { id, connections } = params as {
      id: string;
      connections?: IdentitySetup['identities'][number]['connections'];
    };
    held = {
      ...held,
      identities: held.identities.map((one) =>
        one.id === id && connections ? { ...one, connections } : one,
      ),
    };
    return held;
  }

  function mount(projects: Partial<Project>[] = []) {
    held = SETUP;
    useConnectionNames({}, [WORK_CLAUDE]);
    useIdentitySetup(SETUP);
    const calls: { method: string; params: unknown }[] = [];
    const root = document.createElement('div');
    document.body.append(root);
    const hostEvents = new Set<(event: HostEvent) => void>();
    const context = {
      api: {
        call: (method: string, params?: unknown) => {
          calls.push({ method, params });
          if (method === 'projects.list') return Promise.resolve(projects);
          if (method === 'identities.gitHubSignIn')
            return Promise.resolve({
              id: WORK,
              state: 'waiting',
              url: null,
              text: '',
              takesCode: false,
            });
          return Promise.resolve(answer(method, params));
        },
        onHostEvent: (listener: (event: HostEvent) => void) => {
          hostEvents.add(listener);
          return () => hostEvents.delete(listener);
        },
        onHostState: () => () => {},
        openExternal: () => Promise.resolve(),
        getBrowserProfiles: () => Promise.resolve(PROFILES),
        onBrowserProfiles: () => () => {},
      },
      onError: () => {},
      connected: () => true,
    } as unknown as SettingsContext;
    const part = identitiesSection.mount(root, context);
    part?.setConnected?.(true);
    part?.show?.();
    const emit = (event: HostEvent) => {
      for (const listener of hostEvents) listener(event);
    };
    return { root, calls, emit };
  }

  it('lists each identity with its connections, and marks the default', () => {
    const { root } = mount();
    const rows = [...root.querySelectorAll('.identity')];
    expect(
      rows.map((row) => row.querySelector<HTMLInputElement>('input')!.value),
    ).toEqual(['Personal', 'Work']);
    expect(rows[0]!.querySelector('.badge')?.textContent).toBe('Default');
    expect(rows[1]!.querySelector('.badge')).toBeNull();
    const workClaude = rows[1]!.querySelector<Picker>(
      `#identity-${WORK}-claude`,
    )!;
    expect(workClaude.value).toBe('claude-0a1b2c3d');
  });

  it('adds an identity, renames one and picks its connections', async () => {
    const { root, calls } = mount();
    const name = root.querySelector<HTMLInputElement>('#identity-new-name')!;
    name.value = ' Client ';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await Promise.resolve();
    expect(calls.at(-1)).toEqual({
      method: 'identities.add',
      params: { name: 'Client' },
    });

    const rename = root.querySelector<HTMLInputElement>(
      `#identity-name-${WORK}`,
    )!;
    rename.value = 'Office';
    rename.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(calls.at(-1)).toEqual({
      method: 'identities.update',
      params: { id: WORK, name: 'Office' },
    });

    const codex = root.querySelector<Picker>(`#identity-${PERSONAL}-codex`)!;
    codex.value = 'codex';
    codex.dispatchEvent(new Event('change'));
    expect(calls.at(-1)).toEqual({
      method: 'identities.update',
      params: { id: PERSONAL, connections: OWN },
    });
  });

  it('saves an identity’s Git fields, and says what is wrong with one', () => {
    const { root, calls } = mount();
    const email = root.querySelector<HTMLInputElement>(
      `#identity-${WORK}-git-email`,
    )!;
    email.value = 'ada@work.example';
    email.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(calls.at(-1)).toEqual({
      method: 'identities.update',
      params: { id: WORK, git: { email: 'ada@work.example' } },
    });
    const key = root.querySelector<HTMLInputElement>(
      `#identity-${WORK}-git-sshKey`,
    )!;
    key.value = 'id_work';
    key.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(calls.at(-1)?.params).toEqual({
      id: WORK,
      git: { email: 'ada@work.example' },
    });
    expect(root.querySelector('.identity-status')?.textContent).toBe(
      'Give the key file’s full path',
    );
  });

  it('signs an identity in to GitHub and shows the one-time code', async () => {
    const { root, calls, emit } = mount();
    const row = root.querySelectorAll('.identity')[1]!;
    row.querySelector<HTMLButtonElement>('[data-sign-in]')!.click();
    expect(calls.at(-1)).toEqual({
      method: 'identities.gitHubSignIn',
      params: { id: WORK },
    });
    await Promise.resolve();
    emit({
      type: 'event',
      event: 'identities.gitHubSignIn',
      data: {
        id: WORK,
        state: 'waiting',
        url: 'https://github.com/login/device',
        text: '! First copy your one-time code: ABCD-1234\n',
        takesCode: false,
      },
    });
    // The browser profiles came meanwhile and redrew the rows.
    expect(
      root.querySelectorAll('.identity')[1]!.querySelector('.ai-sign-in-said')
        ?.textContent,
    ).toContain('enter the code ABCD-1234');
    // Another identity's sign-in changes nothing here.
    expect(
      root
        .querySelectorAll('.identity')[0]!
        .querySelector('.ai-sign-in')
        ?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('keeps a first pick when a second one follows before the redraw', async () => {
    const { root, calls } = mount();
    const claude = root.querySelector<Picker>(`#identity-${WORK}-claude`)!;
    const codex = root.querySelector<Picker>(`#identity-${WORK}-codex`)!;
    claude.value = 'claude';
    claude.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve));
    codex.value = 'codex';
    codex.dispatchEvent(new Event('change'));
    expect(calls.at(-1)).toEqual({
      method: 'identities.update',
      params: { id: WORK, connections: OWN },
    });
  });

  it('names the projects that move as they are when Delete is armed', async () => {
    const { root } = mount([
      { name: 'Day job', identityId: WORK },
      { name: 'Game', identityId: null },
    ]);
    const remove = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Delete',
    )!;
    remove.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(remove.textContent).toBe('Delete? Day job moves to Personal');
  });

  it('picks the browser profile an identity’s agents use', async () => {
    const { root, calls } = mount();
    await new Promise((resolve) => setTimeout(resolve));
    const work = root.querySelector<Picker>(`#identity-${WORK}-browser`)!;
    const personal = root.querySelector<Picker>(
      `#identity-${PERSONAL}-browser`,
    )!;
    expect(work.value).toBe('p-work');
    expect(personal.value).toBe('');
    personal.value = 'personal';
    personal.dispatchEvent(new Event('change'));
    expect(calls.at(-1)).toEqual({
      method: 'identities.update',
      params: { id: PERSONAL, browserProfile: 'personal' },
    });
  });
});

describe('where an identity’s agents browse', () => {
  it('offers Settings › Browser’s choice by name, agents’ own, then each profile', () => {
    expect(
      browserChoices({ ...PROFILES, agentProfile: 'p-work' }).map(
        (choice) => choice.text,
      ),
    ).toEqual([
      'As in Settings › Browser (Work)',
      'Agents’ own profile',
      'Personal',
      'Work',
    ]);
    expect(browserChoices(undefined)[0]?.text).toBe(
      'As in Settings › Browser (agents’ own profile)',
    );
  });

  it('shows a deleted profile as Settings › Browser’s, which agents then get', () => {
    expect(browserPick({ browserProfile: 'p-gone' }, PROFILES)).toBe('');
    expect(browserPick({ browserProfile: 'p-work' }, PROFILES)).toBe('p-work');
    expect(browserPick({ browserProfile: AGENT_PROFILE_ID }, PROFILES)).toBe(
      AGENT_PROFILE_ID,
    );
    // Before the profiles come, the pick is kept.
    expect(browserPick({ browserProfile: 'p-gone' }, undefined)).toBe('p-gone');
  });
});

describe('the identity suggested for a linked folder', () => {
  const suggestion = { identityId: WORK, owner: 'acme-corp' };

  it('is shown until the project works as it, or it is deleted', () => {
    expect(shownSuggestion(suggestion, { identityId: null }, SETUP)).toEqual({
      name: 'Work',
      owner: 'acme-corp',
    });
    expect(
      shownSuggestion(suggestion, { identityId: WORK }, SETUP),
    ).toBeUndefined();
    expect(
      shownSuggestion(
        suggestion,
        { identityId: null },
        { ...SETUP, identities: SETUP.identities.slice(0, 1) },
      ),
    ).toBeUndefined();
  });

  it('asks after a link, offers the identity, and saves it on one click', async () => {
    useIdentitySetup(SETUP);
    let redraws = 0;
    const suggestions = createIdentitySuggestions({
      api: {
        call: ((method: string) =>
          Promise.resolve(
            method === 'identities.suggest' ? suggestion : null,
          )) as never,
      },
      changed: () => redraws++,
    });
    const game = project({ id: 'p1', name: 'Game' });
    const saved: string[] = [];
    const use = (id: string) => {
      saved.push(id);
      return Promise.resolve();
    };
    expect(suggestions.element(game, use)).toBeNull();
    suggestions.ask('p1');
    await new Promise((resolve) => setTimeout(resolve));
    expect(redraws).toBe(1);
    const offer = suggestions.element(game, use)!;
    expect(offer.textContent).toContain(
      'This repository is under acme-corp on GitHub, where Work has worked before.',
    );
    const accept = [...offer.querySelectorAll('button')].find(
      (button) => button.textContent === 'Use Work',
    )!;
    accept.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(saved).toEqual([WORK]);
    expect(suggestions.element(game, use)).toBeNull();
  });

  it('goes on Not now, and an answer to an older question does not bring it back', async () => {
    useIdentitySetup(SETUP);
    let answer!: (value: unknown) => void;
    const suggestions = createIdentitySuggestions({
      api: {
        call: (() => new Promise((resolve) => (answer = resolve))) as never,
      },
      changed: () => {},
    });
    const game = project({ id: 'p1', name: 'Game' });
    const use = () => Promise.resolve();
    suggestions.ask('p1');
    const first = answer;
    suggestions.ask('p1');
    answer(suggestion);
    await new Promise((resolve) => setTimeout(resolve));
    const offer = suggestions.element(game, use)!;
    [...offer.querySelectorAll('button')]
      .find((button) => button.textContent === 'Not now')!
      .click();
    expect(suggestions.element(game, use)).toBeNull();
    first(suggestion);
    await new Promise((resolve) => setTimeout(resolve));
    expect(suggestions.element(game, use)).toBeNull();
  });
});
