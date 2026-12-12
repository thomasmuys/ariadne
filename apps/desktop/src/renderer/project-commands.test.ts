// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { archiveCommands, switchCommands } from './project-commands.ts';
import type { Shell } from './shell.ts';

const project = (id: string, name: string, icon = '') =>
  ({
    id,
    name,
    icon,
    color: null,
    pinned: false,
    position: 0,
    folders: [],
    ai: null,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  }) as Project;

describe('switchCommands', () => {
  const projects = [project('a', 'Loom', '🧵'), project('b', 'Weave')];

  it('offers every project when all show', () => {
    const titles = switchCommands(projects, undefined, () => {}).map(
      (c) => c.title,
    );
    expect(titles).toEqual([
      'Switch to project 🧵 Loom',
      'Switch to project Weave',
    ]);
  });

  it('offers all projects and the others when one is chosen, and picks them', () => {
    const pick = vi.fn<(id: string) => void>();
    const commands = switchCommands(projects, 'a', pick);
    expect(commands.map((c) => c.title)).toEqual([
      'Show all projects',
      'Switch to project Weave',
    ]);
    for (const command of commands) command.run();
    expect(pick.mock.calls).toEqual([[''], ['b']]);
  });
});

describe('archiveCommands', () => {
  const loom = project('a', 'Loom', '🧵');
  const old = {
    ...project('c', 'Old game'),
    archivedAt: '2026-12-11T10:00:00.000Z',
  };
  const shell = (selectedProject: string | undefined) =>
    ({ projects: [loom], archivedProjects: [old], selectedProject }) as Shell;

  it('archives the chosen project and restores each archived one', () => {
    const set = vi.fn<(project: Project, archived: boolean) => void>();
    const commands = archiveCommands(shell('a'), set);
    expect(commands.map((c) => c.title)).toEqual([
      'Archive project 🧵 Loom',
      'Restore project Old game',
    ]);
    for (const command of commands) command.run();
    expect(set.mock.calls).toEqual([
      [loom, true],
      [old, false],
    ]);
  });

  it('offers no archive under All projects', () => {
    expect(
      archiveCommands(shell(undefined), () => {}).map((c) => c.id),
    ).toEqual(['project.restore.c']);
  });
});
