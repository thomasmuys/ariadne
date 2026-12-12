// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { addRepositoryCommand } from './clone-command.ts';

const project = (id: string, archivedAt: string | null = null) =>
  ({ id, name: id, archivedAt }) as Project;

describe('Add repository in Ctrl+K', () => {
  it('opens the dialog for the project the window works in', () => {
    const open = vi.fn();
    const folders = vi.fn();
    const shell = {
      connected: true,
      projects: [project('a'), project('b')],
      selectedProject: 'b' as string | undefined,
    };
    const command = addRepositoryCommand(shell, { open }, folders);
    expect(command.enabled?.()).toBe(true);
    command.run();
    expect(open.mock.calls[0]?.[0]).toMatchObject({ id: 'b' });
    shell.selectedProject = undefined;
    command.run();
    expect(folders).toHaveBeenCalledOnce();
  });

  it('is off with no projects or no host', () => {
    const command = addRepositoryCommand(
      { connected: false, projects: [project('a')], selectedProject: 'a' },
      { open: vi.fn() },
      vi.fn(),
    );
    expect(command.enabled?.()).toBe(false);
  });
});
