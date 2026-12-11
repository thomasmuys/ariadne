// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Picker } from './picker/picker.ts';
import { createProjectsView } from './projects-view.ts';

let n = 0;
function project(name: string, folders: string[] = []): Project {
  n += 1;
  return {
    id: `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`,
    name,
    icon: '',
    color: null,
    pinned: false,
    position: n,
    folders: folders.map((path) => ({ path, missing: false })),
    ai: null,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

function setup(initial: Project[] = [], picked: string[] = []) {
  document.body.innerHTML = '<section id="projects" hidden></section>';
  const root = document.querySelector<HTMLElement>('#projects')!;
  let projects = [...initial];
  const calls: { method: string; params: unknown }[] = [];
  const errors: unknown[] = [];
  const onSelect = vi.fn();
  const api = {
    pickFolders: async () => picked,
    call: async (method: string, params?: unknown) => {
      if (method === 'ai.localServer')
        return {
          url: 'http://localhost:11434/v1',
          models: ['qwen3:8b'],
          error: null,
        };
      // What the user's Claude Code lists.
      if (method === 'runs.models')
        return {
          models: [
            { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
            { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
            { id: 'claude-next-1', label: 'Claude Next 1' },
          ],
        };
      calls.push({ method, params });
      const p = params as {
        id: string;
        name?: string;
        icon?: string;
        color?: Project['color'];
        ai?: Project['ai'];
        path: string;
      };
      const change = (id: string, edit: (project: Project) => Project) => {
        projects = projects.map((x) => (x.id === id ? edit(x) : x));
        return projects.find((x) => x.id === id);
      };
      switch (method) {
        case 'projects.create': {
          const created = project(p.name!);
          projects.push(created);
          return created;
        }
        case 'projects.update':
          return change(p.id, (x) => ({
            ...x,
            ...(p.name === undefined ? {} : { name: p.name }),
            ...(p.icon === undefined ? {} : { icon: p.icon }),
            ...(p.color === undefined ? {} : { color: p.color }),
            ...(p.ai === undefined ? {} : { ai: p.ai }),
          }));
        case 'projects.addFolder':
          if (!p.path.startsWith('/'))
            throw new Error('A linked folder needs a full path');
          return change(p.id, (x) => ({
            ...x,
            folders: [...x.folders, { path: p.path, missing: false }],
          }));
        case 'projects.removeFolder':
          return change(p.id, (x) => ({
            ...x,
            folders: x.folders.filter((f) => f.path !== p.path),
          }));
        case 'projects.delete':
          projects = projects.filter((x) => x.id !== p.id);
          return { deleted: p.id };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const view = createProjectsView({
    root,
    api: api as never,
    projects: () => projects.filter((x) => x.archivedAt === null),
    archived: () => projects.filter((x) => x.archivedAt !== null),
    // As the window does: the host's answer, then the list.
    onArchive: async (target, archived) => {
      projects = projects.map((x) =>
        x.id === target.id
          ? { ...x, archivedAt: archived ? '2026-12-11T10:00:00.000Z' : null }
          : x,
      );
      await Promise.resolve();
    },
    onProject: (changed) => {
      if (!projects.some((x) => x.id === changed.id)) projects.push(changed);
      // As the window's projects list does.
      view.render();
    },
    onDeleted: () => {},
    onSelect,
    onError: (error) => errors.push(error),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const names = () =>
    [...root.querySelectorAll<HTMLInputElement>('.project-name')].map(
      (input) => input.value,
    );
  const folders = () =>
    [...root.querySelectorAll('.folder-path')].map((el) => el.textContent);
  return { root, view, calls, errors, settle, names, folders, onSelect };
}

describe('projects view', () => {
  it('creates a project and moves focus to linking its folder', async () => {
    const t = setup();
    t.view.show();
    const input = t.root.querySelector<HTMLInputElement>('.new-project input')!;
    expect(document.activeElement).toBe(input);
    input.value = '  Ember Run ';
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await t.settle();
    expect(t.calls).toEqual([
      { method: 'projects.create', params: { name: 'Ember Run' } },
    ]);
    expect(t.names()).toEqual(['Ember Run']);
    expect(document.activeElement?.textContent).toBe('Link folder…');
  });

  it('shows the empty state until the first project, then the list', async () => {
    const t = setup();
    t.view.show();
    const empty = t.root.querySelector<HTMLElement>('.empty-state')!;
    const list = t.root.querySelector<HTMLElement>('.project-list')!;
    expect(empty.hidden).toBe(false);
    expect(list.hidden).toBe(true);
    expect(empty.textContent).toContain('No projects yet.');
    const input = t.root.querySelector<HTMLInputElement>('.new-project input')!;
    input.value = 'Ember Run';
    t.root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await t.settle();
    expect(empty.hidden).toBe(true);
    expect(list.hidden).toBe(false);
  });

  it('links the folders the user picks and unlinks one', async () => {
    const game = project('Game');
    const t = setup([game], ['/games/a', '/games/b']);
    t.view.show();
    t.root.querySelector<HTMLButtonElement>('.link-folder')!.click();
    await t.settle();
    await t.settle();
    expect(t.folders()).toEqual(['/games/a', '/games/b']);
    t.root
      .querySelector<HTMLButtonElement>('[aria-label="Unlink /games/a"]')!
      .click();
    await t.settle();
    expect(t.folders()).toEqual(['/games/b']);
    expect(t.errors).toEqual([]);
  });

  it('shows the folders that were linked when a later one fails', async () => {
    const game = project('Game');
    const t = setup([game], ['/games/a', 'relative']);
    t.view.show();
    t.root.querySelector<HTMLButtonElement>('.link-folder')!.click();
    await t.settle();
    await t.settle();
    await t.settle();
    expect(t.folders()).toEqual(['/games/a']);
    expect(t.errors).toHaveLength(1);
  });

  it('shows the tile as the rail does and sets its icon from the picker', async () => {
    const game = project('game');
    const t = setup([game]);
    t.view.show();
    const tile = t.root.querySelector<HTMLButtonElement>('.project-tile')!;
    expect(tile.textContent).toBe('G');
    expect(tile.getAttribute('aria-label')).toBe('Icon for game');
    tile.click();
    const picker = t.root.querySelector<HTMLElement>('.icon-picker')!;
    expect(picker.hidden).toBe(false);
    expect(picker.getAttribute('aria-label')).toBe('Project icon');
    picker.querySelector<HTMLButtonElement>('.icon-choice')!.click();
    await t.settle();
    const [call] = t.calls;
    expect(call?.method).toBe('projects.update');
    expect((call?.params as { icon: string }).icon).not.toBe('');
    expect(t.root.querySelector('.project-tile')!.textContent).toBe(
      (call?.params as { icon: string }).icon,
    );
  });

  it('picks a colour for the tile, or goes back to the one from the name', async () => {
    const game = project('Game');
    const t = setup([game]);
    t.view.show();
    const color = () =>
      t.root.querySelector<HTMLButtonElement & { value: string }>(
        '.project-color',
      )!;
    expect(color().value).toBe('');
    color().value = 'teal';
    color().dispatchEvent(new Event('change'));
    await t.settle();
    expect(
      t.root.querySelector<HTMLElement>('.project-tile')!.dataset.color,
    ).toBe('teal');
    color().value = '';
    color().dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.map((c) => c.params)).toEqual([
      { id: game.id, color: 'teal' },
      { id: game.id, color: null },
    ]);
  });

  it('saves a name on Enter and puts back an empty one', async () => {
    const game = project('Game');
    const t = setup([game]);
    t.view.show();
    const name = t.root.querySelector<HTMLInputElement>('.project-name')!;
    name.focus();
    name.value = '';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(name.value).toBe('Game');
    name.value = 'Game Two';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls).toEqual([
      { method: 'projects.update', params: { id: game.id, name: 'Game Two' } },
    ]);
  });

  it('sets the AI model the project starts Mail and the assistant with', async () => {
    const game = project('Game');
    const t = setup([game]);
    t.view.show();
    expect(t.root.querySelector<Picker>('.project-ai-model')!.value).toBe('');
    await t.settle();
    // The local server's models are offered too, beside what Claude Code lists.
    const select = t.root.querySelector<Picker>('.project-ai-model')!;
    expect(select.choices.map((c) => c.value)).toEqual([
      '',
      'claude:claude-opus-5-5',
      'claude:claude-fable-5-2',
      'claude:claude-next-1',
      'local:qwen3:8b',
    ]);
    select.focus();
    select.value = 'claude:claude-next-1';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls).toEqual([
      {
        method: 'projects.update',
        params: {
          id: game.id,
          ai: { provider: 'claude', model: 'claude-next-1' },
        },
      },
    ]);
    // Redrawn once the field is left, with the stored model.
    select.blur();
    await t.settle();
    expect(t.root.querySelector<Picker>('.project-ai-model')!.value).toBe(
      'claude:claude-next-1',
    );
  });

  it('asks twice before deleting', async () => {
    const t = setup([project('Game')]);
    t.view.show();
    const del = t.root.querySelector<HTMLButtonElement>('.project-delete')!;
    del.click();
    expect(t.calls).toEqual([]);
    expect(del.textContent).toContain('Pages and tasks stay');
    del.click();
    await t.settle();
    expect(t.calls.map((c) => c.method)).toEqual(['projects.delete']);
    expect(t.names()).toEqual([]);
    expect(t.root.querySelector<HTMLElement>('.empty-state')!.hidden).toBe(
      false,
    );
    expect(document.activeElement).toBe(
      t.root.querySelector('.new-project input'),
    );
  });

  it('opens a project to work in', () => {
    const game = project('Game');
    const t = setup([game]);
    t.view.show();
    t.root
      .querySelector<HTMLButtonElement>('[aria-label="Show only Game"]')!
      .click();
    expect(t.onSelect).toHaveBeenCalledWith(game.id);
  });
});

describe('archived projects', () => {
  it('archives a project to its own list, and restores it with the keyboard nearby', async () => {
    const t = setup([project('Weave'), project('Loom'), project('Spindle')]);
    t.view.show();
    const button = (label: string) =>
      t.root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    const section = t.root.querySelector<HTMLElement>('.archived-section')!;
    expect(section.hidden).toBe(true);

    button('Archive Loom').click();
    await t.settle();
    expect(t.names()).toEqual(['Weave', 'Spindle']);
    expect(section.hidden).toBe(false);
    expect(
      [...section.querySelectorAll('.archived-name')].map((n) => n.textContent),
    ).toEqual(['Loom']);
    // The next project's Archive button takes the focus.
    expect(document.activeElement).toBe(button('Archive Spindle'));

    button('Open Loom').click();
    expect(t.onSelect).toHaveBeenCalledWith(expect.stringMatching(/-/));

    button('Restore Loom').click();
    await t.settle();
    expect(t.names()).toEqual(['Weave', 'Loom', 'Spindle']);
    expect(section.hidden).toBe(true);
    // The last archived one went: the restored project's name has the focus.
    expect((document.activeElement as HTMLInputElement | null)?.value).toBe(
      'Loom',
    );
  });

  it('says so when every project is archived', async () => {
    const t = setup([project('Weave')]);
    t.view.show();
    t.root
      .querySelector<HTMLButtonElement>('[aria-label="Archive Weave"]')!
      .click();
    await t.settle();
    expect(t.root.textContent).toContain('Every project is archived');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'New project name',
    );
  });
});
