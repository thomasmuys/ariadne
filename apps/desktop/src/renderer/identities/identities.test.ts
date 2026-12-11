// @vitest-environment happy-dom
import type { IdentitySetup, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  resetConnectionNames,
  useConnectionNames,
} from '../connection-names.ts';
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
    { id: PERSONAL, name: 'Personal', connections: OWN },
    {
      id: WORK,
      name: 'Work',
      connections: { ...OWN, claude: 'claude-0a1b2c3d' },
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
    const context = {
      api: {
        call: (method: string, params?: unknown) => {
          calls.push({ method, params });
          if (method === 'projects.list') return Promise.resolve(projects);
          return Promise.resolve(answer(method, params));
        },
      },
      onError: () => {},
      connected: () => true,
    } as unknown as SettingsContext;
    const part = identitiesSection.mount(root, context);
    part?.setConnected?.(true);
    part?.show?.();
    return { root, calls };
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
});
