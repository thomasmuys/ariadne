// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { switchCommands } from './sidebar-projects.ts';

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
