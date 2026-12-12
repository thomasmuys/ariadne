// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { NO_GIT } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetIdentities,
  useIdentitySetup,
} from '../identities/identity-setup.ts';
import { createCommandRegistry } from '../commands/registry.ts';
import type { NoticeAction } from '../notice.ts';
import type { Picker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { fakeShared } from '../project-shared-files/fake-shared.ts';
import { fakeClones } from '../repository-clone/fake-clones.ts';
import { fakeMemory } from '../project-memory/fake-memory.ts';
import { fakeInstructions } from '../project-instructions/fake-instructions.ts';
import { fakeProjectsHost, testProject } from './fake-projects-host.ts';
import {
  createProjectSettings,
  projectChoices,
  shownProject,
} from './project-settings.ts';

function setup(
  initial: Project[],
  {
    chosen,
    loaded = true,
    folders = ['/code/game'],
    suggest = null,
  }: {
    chosen?: string;
    loaded?: boolean;
    folders?: string[];
    suggest?: { identityId: string; owner: string } | null;
  } = {},
) {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const host = fakeProjectsHost(initial);
  const errors: unknown[] = [];
  const notices: { text: string; action?: NoticeAction }[] = [];
  const online = { value: true };
  const state = { loaded, chosen };
  const opened: string[] = [];
  const openProjects = vi.fn();
  const deleted = vi.fn();
  const instructions = fakeInstructions();
  const memory = fakeMemory();
  const shared = fakeShared();
  const clones = fakeClones();
  const settings = createProjectSettings({
    instructions,
    memory: memory.follower,
    shared,
    clones,
    api: {
      call: (method: string, params?: unknown) =>
        method === 'identities.suggest'
          ? Promise.resolve(suggest)
          : host.call(method, params),
      pickFolders: () => Promise.resolve(folders),
    } as never,
    projects: host.active,
    archived: host.archived,
    loaded: () => state.loaded,
    chosen: () => state.chosen,
    take: (project) => {
      host.take(project);
      settings.render();
    },
    setArchived: async (project, archived) => {
      await host.call('projects.update', { id: project.id, archived });
      settings.render();
    },
    deleted: (id) => {
      deleted(id);
      settings.render();
    },
    openProjects,
    openSettings: (target) => {
      opened.push(target);
      part.show?.();
    },
    showNotice: (text, action) =>
      notices.push(action ? { text, action } : { text }),
    onError: (error) => errors.push(error),
  });
  const part: SettingsPart =
    settings.section.mount(root, {
      api: {} as never,
      commands: createCommandRegistry(() => {}),
      onError: (error) => errors.push(error),
      connected: () => online.value,
      attention: vi.fn(),
      title: document.createElement('h2'),
      open: vi.fn(),
      openView: vi.fn(),
    }) ?? {};
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const calls = (method: string) =>
    host.calls.filter((call) => call.method === method).map((c) => c.params);
  return {
    root,
    host,
    clones,
    settings,
    part,
    errors,
    notices,
    online,
    state,
    opened,
    openProjects,
    deleted,
    settle,
    q,
    calls,
  };
}

const PERSONAL = '00000000-0000-4000-8000-0000000000a1';
const WORK = '00000000-0000-4000-8000-0000000000a2';
const OWN = { claude: 'claude', codex: 'codex', gemini: 'gemini' } as const;

/** The labels of the groups, as the pane shows them. */
const headings = (root: HTMLElement) =>
  [...root.querySelectorAll('.project-settings-group h3')].map(
    (h) => h.textContent,
  );

// Tests share workers: identities set here must not reach the next file.
afterEach(() => resetIdentities());
describe('Settings › Projects', () => {
  it('shows the project the window works in, with every group', () => {
    const game = testProject('Game');
    const site = testProject('Site');
    const t = setup([game, site], { chosen: site.id });
    t.part.show?.();
    expect(t.q<Picker>('#project-settings-project').value).toBe(site.id);
    expect(t.q<HTMLInputElement>('#project-settings-name').value).toBe('Site');
    expect(headings(t.root)).toEqual([
      'Name and tile',
      'Folders',
      'Repository instructions',
      'Memory',
      'Shared files',
      'AI and identity',
      'Cloud runs',
      'Archive or delete',
    ]);
  });

  it('switches to another project from its picker', () => {
    const game = testProject('Game');
    const site = testProject('Site');
    const t = setup([game, site]);
    t.part.show?.();
    expect(t.q<HTMLInputElement>('#project-settings-name').value).toBe('Game');
    const picker = t.q<Picker>('#project-settings-project');
    picker.value = site.id;
    picker.dispatchEvent(new Event('change'));
    expect(t.q<HTMLInputElement>('#project-settings-name').value).toBe('Site');
  });

  it('opens on the project asked for, with the keyboard on a field', () => {
    const game = testProject('Game');
    const site = testProject('Site');
    const t = setup([game, site], { chosen: game.id });
    t.settings.open(site.id, 'folders');
    expect(t.opened).toEqual(['projects#project-settings-link-folder']);
    expect(t.q<Picker>('#project-settings-project').value).toBe(site.id);
    t.settings.open();
    expect(t.opened.at(-1)).toBe('projects');
    expect(t.q<Picker>('#project-settings-project').value).toBe(game.id);
  });

  it('lists archived projects after the rest, marked', () => {
    const game = testProject('Game');
    const done = testProject('Done', {
      archivedAt: '2026-12-11T10:00:00.000Z',
    });
    expect(projectChoices([game], [done])).toEqual([
      { value: game.id, text: 'Game' },
      { value: done.id, text: 'Done (archived)' },
    ]);
    expect(shownProject([game], [done], [done.id])).toBe(done);
    expect(shownProject([game], [done], ['gone'])).toBe(game);
    expect(shownProject([], [done], [undefined])).toBe(done);
  });

  it('renames on Enter and puts back an emptied name', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    const name = t.q<HTMLInputElement>('#project-settings-name');
    name.value = '  Ember Run ';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, name: 'Ember Run' },
    ]);
    const renamed = t.q<HTMLInputElement>('#project-settings-name');
    renamed.value = '   ';
    renamed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(renamed.value).toBe('Ember Run');
    expect(t.calls('projects.update')).toHaveLength(1);
  });

  it('shows, edits and clears the project description', async () => {
    const game = testProject('Game', { description: 'Explore a planet' });
    const t = setup([game]);
    t.part.show?.();
    const field = () => t.q<HTMLInputElement>('#project-settings-description');
    expect(field().value).toBe('Explore a planet');
    field().value = '  Reach the moon ';
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(field().value).toBe('Reach the moon');
    field().value = '';
    field().dispatchEvent(new Event('blur'));
    await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, description: 'Reach the moon' },
      { id: game.id, description: '' },
    ]);
  });

  it('holds a redraw while a name is being typed', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    const name = t.q<HTMLInputElement>('#project-settings-name');
    name.focus();
    name.value = 'Emb';
    name.dispatchEvent(new Event('input'));
    // An agent changes the colour meanwhile.
    t.host.take({ ...game, color: 'red' });
    t.settings.render();
    expect(t.q('#project-settings-name')).toBe(name);
    expect(name.value).toBe('Emb');
  });

  it('sets the tile’s icon and colour', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    t.q<HTMLButtonElement>('#project-settings-icon').click();
    const choice = t.root.querySelector<HTMLButtonElement>('.icon-choice')!;
    choice.click();
    await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, icon: choice.textContent },
    ]);
    const color = t.q<Picker>('#project-settings-color');
    color.value = 'teal';
    color.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls('projects.update').at(-1)).toEqual({
      id: game.id,
      color: 'teal',
    });
    expect(t.q<Picker>('#project-settings-color').value).toBe('teal');
  });

  it('adds a repository from Folders, and says where a cloned folder came from', () => {
    const game = testProject('Game', {
      folders: [
        {
          path: '/code/game',
          missing: false,
          cloned: {
            url: 'https://github.com/acme/game.git',
            defaultBranch: 'main',
          },
        },
      ],
    });
    const t = setup([game]);
    t.part.show?.();
    expect(t.root.querySelector('.folder-cloned')?.textContent).toBe(
      'Cloned from github.com/acme/game · default branch main',
    );
    t.q<HTMLButtonElement>('#project-settings-add-repository').click();
    expect(t.clones.calls).toEqual([`open:${game.id}`]);
  });

  it('links a folder, and unlinks it with Undo', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    t.q<HTMLButtonElement>('#project-settings-link-folder').click();
    await t.settle();
    await t.settle();
    const paths = () =>
      [...t.root.querySelectorAll('.folder-path')].map((p) => p.textContent);
    expect(paths()).toEqual(['/code/game']);
    expect(t.notices.at(-1)?.text).toBe('Linked 1 folder to Game.');
    t.q<HTMLButtonElement>('[aria-label="Unlink /code/game"]').click();
    await t.settle();
    expect(paths()).toEqual([]);
    expect(document.activeElement?.id).toBe('project-settings-link-folder');
    const undo = t.notices.at(-1)!;
    expect(undo.text).toBe('Unlinked /code/game.');
    undo.action!.run();
    await t.settle();
    expect(paths()).toEqual(['/code/game']);
  });

  it('shows the folders that were linked when a later one fails', async () => {
    const game = testProject('Game');
    const t = setup([game], { folders: ['/code/game', 'relative'] });
    t.part.show?.();
    t.q<HTMLButtonElement>('#project-settings-link-folder').click();
    for (let i = 0; i < 4; i += 1) await t.settle();
    expect(
      [...t.root.querySelectorAll('.folder-path')].map((p) => p.textContent),
    ).toEqual(['/code/game']);
    expect(t.notices.at(-1)?.text).toBe('Linked 1 folder to Game.');
    expect(t.errors).toHaveLength(1);
  });

  it('offers the identity a linked folder’s GitHub owner points at', async () => {
    useIdentitySetup({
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
          connections: OWN,
          git: NO_GIT,
          browserProfile: null,
        },
      ],
    });
    const game = testProject('Game');
    const t = setup([game], { suggest: { identityId: WORK, owner: 'acme' } });
    t.part.show?.();
    t.q<HTMLButtonElement>('#project-settings-link-folder').click();
    for (let i = 0; i < 4; i += 1) await t.settle();
    expect(t.q('.identity-suggestion').textContent).toContain('under acme');
    t.q<HTMLButtonElement>('.identity-suggestion button').click();
    for (let i = 0; i < 3; i += 1) await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, identityId: WORK },
    ]);
    expect(t.root.querySelector('.identity-suggestion')).toBeNull();
    expect(document.activeElement?.id).toBe('project-settings-identity');
  });

  it('sets the AI model and the identity', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    await t.settle();
    const model = t.q<Picker>('#project-settings-model');
    expect(model.choices.some((c) => c.text === 'qwen3:8b')).toBe(true);
    model.value = 'local:qwen3:8b';
    model.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, ai: { provider: 'local', model: 'qwen3:8b' } },
    ]);
    expect(t.q('#project-settings-identity')).toBeTruthy();
  });

  it('ticks cloud runs for each agent on its own', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    const boxes = [
      ...t.root.querySelectorAll<HTMLInputElement>(
        '#project-settings-cloud input',
      ),
    ];
    expect(boxes.map((box) => box.checked)).toEqual([false, false]);
    boxes[1]!.click();
    await t.settle();
    expect(t.calls('projects.update')).toEqual([
      { id: game.id, codexCloudRuns: true },
    ]);
    expect(t.host.all()[0]!.codexCloudRuns).toBe(true);
  });

  it('archives and restores, keeping the keyboard on the button', async () => {
    const game = testProject('Game');
    const t = setup([game]);
    t.part.show?.();
    t.q<HTMLButtonElement>('#project-settings-archive-button').click();
    await t.settle();
    const toggle = t.q<HTMLButtonElement>('#project-settings-archive-button');
    expect(toggle.textContent).toBe('Restore project');
    expect(document.activeElement).toBe(toggle);
    expect(t.q<Picker>('#project-settings-project').choices[0]?.text).toBe(
      'Game (archived)',
    );
    toggle.click();
    await t.settle();
    expect(
      t.q<HTMLButtonElement>('#project-settings-archive-button').textContent,
    ).toBe('Archive project');
  });

  it('deletes on the second press and shows the next project', async () => {
    const game = testProject('Game');
    const site = testProject('Site');
    const t = setup([game, site]);
    t.part.show?.();
    const remove = t.q<HTMLButtonElement>('#project-settings-delete');
    remove.click();
    expect(t.calls('projects.delete')).toEqual([]);
    remove.click();
    await t.settle();
    expect(t.calls('projects.delete')).toEqual([{ id: game.id }]);
    expect(t.deleted).toHaveBeenCalledWith(game.id);
    expect(t.notices.at(-1)?.text).toBe(
      'Deleted Game. Its pages and tasks are now in no project.',
    );
    expect(t.q<HTMLInputElement>('#project-settings-name').value).toBe('Site');
    expect(document.activeElement?.id).toBe('project-settings-project');
  });

  it('says it is loading, and offers to create the first project', () => {
    const t = setup([], { loaded: false });
    t.part.show?.();
    expect(t.q('.settings-status').textContent).toBe('Loading projects…');
    expect(t.q('.project-settings-groups').hidden).toBe(true);
    t.state.loaded = true;
    t.settings.render();
    expect(t.q('.settings-status').hidden).toBe(true);
    const create = t.q<HTMLButtonElement>('.empty-state button');
    expect(create.textContent).toBe('Create a project');
    create.click();
    expect(t.openProjects).toHaveBeenCalled();
  });

  it('turns its fields off while the host is away', () => {
    const t = setup([testProject('Game')]);
    t.part.show?.();
    t.online.value = false;
    t.part.setConnected?.(false);
    expect(t.q('.project-settings-groups').inert).toBe(true);
    expect(t.q('.settings-status').textContent).toContain('isn’t connected');
    t.online.value = true;
    t.part.setConnected?.(true);
    expect(t.q('.project-settings-groups').inert).toBe(false);
  });

  it('finds each of its settings by an element it draws', () => {
    const t = setup([testProject('Game')]);
    t.part.show?.();
    for (const setting of t.settings.section.settings ?? [])
      expect(
        t.root.querySelector(`#${setting.anchor}`),
        setting.label,
      ).not.toBeNull();
  });
});
