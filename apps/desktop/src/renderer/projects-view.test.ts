// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  fakeProjectsHost,
  testProject,
} from './project-settings/fake-projects-host.ts';
import { createProjectsView, projectSummary } from './projects-view.ts';
import type { Project } from '@ariadne/contracts';

function setup(initial: Project[] = []) {
  document.body.innerHTML = '<section id="projects" hidden></section>';
  const root = document.querySelector<HTMLElement>('#projects')!;
  const host = fakeProjectsHost(initial);
  const errors: unknown[] = [];
  const onSelect = vi.fn();
  const openSettings = vi.fn();
  const offline = { value: false };
  const view = createProjectsView({
    root,
    api: {
      call: (method: string, params?: unknown) =>
        offline.value
          ? Promise.reject(new Error('The host is away'))
          : host.call(method, params),
    } as never,
    projects: host.active,
    archived: host.archived,
    // As the window does: the host's answer, then the list.
    onArchive: async (target, archived) => {
      await host.call('projects.update', { id: target.id, archived });
    },
    onProject: (changed) => {
      host.take(changed);
      view.render();
    },
    onDeleted: () => {},
    onSelect,
    openSettings,
    onError: (error) => errors.push(error),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const names = () =>
    [...root.querySelectorAll('.project-list-title')].map(
      (name) => name.textContent,
    );
  return {
    root,
    view,
    host,
    errors,
    settle,
    names,
    onSelect,
    openSettings,
    offline,
  };
}

const press = (root: HTMLElement, label: string) =>
  root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click();

describe('projects view', () => {
  it('creates a project and puts the keyboard on its settings', async () => {
    const { root, view, settle, names } = setup();
    view.show();
    const input = root.querySelector<HTMLInputElement>('.new-project input')!;
    input.value = 'Ember Run';
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(names()).toEqual(['Ember Run']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Settings of Ember Run',
    );
    expect(input.value).toBe('');
  });

  it('gives the typed name back when the host refuses it', async () => {
    const { root, view, settle, errors, offline } = setup();
    offline.value = true;
    view.show();
    const input = root.querySelector<HTMLInputElement>('.new-project input')!;
    input.value = 'Ember Run';
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(input.value).toBe('Ember Run');
    expect(errors).toHaveLength(1);
  });

  it('shows the empty state until the first project, then the list', async () => {
    const { root, view, settle } = setup();
    view.show();
    const empty = root.querySelector<HTMLElement>('.empty-state')!;
    expect(empty.hidden).toBe(false);
    expect(document.activeElement).toBe(
      root.querySelector('.new-project input'),
    );
    const input = root.querySelector<HTMLInputElement>('.new-project input')!;
    input.value = 'Ember Run';
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(empty.hidden).toBe(true);
  });

  it('opens a project’s settings, and the project to work in', () => {
    const game = testProject('Game', {
      folders: [
        { path: '/code/game', missing: false },
        { path: '/old', missing: true },
      ],
    });
    const { root, view, openSettings, onSelect } = setup([game]);
    view.show();
    expect(root.querySelector('.project-summary')?.textContent).toBe(
      '2 folders, 1 not found',
    );
    press(root, 'Settings of Game');
    expect(openSettings).toHaveBeenCalledWith(game.id);
    press(root, 'Show only Game');
    expect(onSelect).toHaveBeenCalledWith(game.id);
  });

  it('says how many folders a project links', () => {
    expect(projectSummary(testProject('A'))).toBe('No folders linked');
    expect(
      projectSummary(
        testProject('B', { folders: [{ path: '/b', missing: false }] }),
      ),
    ).toBe('1 folder');
  });
});

describe('archived projects', () => {
  it('restores an archived project with the keyboard on its settings', async () => {
    const done = testProject('Done', {
      archivedAt: '2026-12-11T10:00:00.000Z',
    });
    const { root, view, settle, names } = setup([testProject('Game'), done]);
    view.show();
    expect(names()).toEqual(['Game']);
    press(root, 'Restore Done');
    await settle();
    expect(names()).toEqual(['Game', 'Done']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Settings of Done',
    );
    expect(root.querySelector<HTMLElement>('.archived-section')!.hidden).toBe(
      true,
    );
  });

  it('deletes an archived project on the second press', async () => {
    const done = testProject('Done', {
      archivedAt: '2026-12-11T10:00:00.000Z',
    });
    const { root, view, settle, host } = setup([done]);
    view.show();
    const remove = root.querySelector<HTMLButtonElement>(
      '.archived-projects .project-delete',
    )!;
    remove.click();
    expect(host.calls).toEqual([]);
    remove.click();
    await settle();
    expect(host.calls).toEqual([
      { method: 'projects.delete', params: { id: done.id } },
    ]);
  });

  it('says so when every project is archived', () => {
    const { root, view } = setup([
      testProject('Done', { archivedAt: '2026-12-11T10:00:00.000Z' }),
    ]);
    view.show();
    expect(root.querySelector('.empty-state')?.textContent).toContain(
      'Every project is archived',
    );
  });
});
