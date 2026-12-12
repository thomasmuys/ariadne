import type { Project } from '@ariadne/contracts';
import type { Command } from './commands/registry.ts';
import type { Shell } from './shell.ts';
import { projectLabel } from './archived-projects.ts';

/**
 * Commands to switch to each project but `selected`, and to all of them when
 * one is chosen. `pick` takes a project's id, or `''` for all.
 */
export function switchCommands(
  projects: readonly Project[],
  selected: string | undefined,
  pick: (id: string) => void,
): Command[] {
  const all: Command = {
    id: 'project.all',
    title: 'Show all projects',
    keywords: ['switch', 'every'],
    run: () => pick(''),
  };
  return [
    ...(selected === undefined ? [] : [all]),
    ...projects
      .filter((project) => project.id !== selected)
      .map((project) => ({
        id: `project.${project.id}`,
        title: `Switch to project ${projectLabel(project)}`,
        run: () => pick(project.id),
      })),
  ];
}

/**
 * Commands to archive the chosen project, and to restore each archived one.
 */
export function archiveCommands(
  { projects, archivedProjects, selectedProject }: Shell,
  set: (project: Project, archived: boolean) => void,
): Command[] {
  const chosen = projects.find((p) => p.id === selectedProject);
  return [
    ...(chosen
      ? [
          {
            id: 'project.archive',
            title: `Archive project ${projectLabel(chosen)}`,
            keywords: ['finish', 'hide', 'done'],
            run: () => set(chosen, true),
          },
        ]
      : []),
    ...archivedProjects.map((project) => ({
      id: `project.restore.${project.id}`,
      title: `Restore project ${projectLabel({ ...project, archivedAt: null })}`,
      keywords: ['archived', 'unarchive', 'bring back'],
      run: () => set(project, false),
    })),
  ];
}

/** **Project settings** in Ctrl+K, while there is a project to set. */
export function projectSettingsCommand(
  shell: Pick<Shell, 'connected' | 'projects' | 'archivedProjects'>,
  open: () => void,
): Command {
  return {
    id: 'projects.settings',
    title: 'Project settings',
    keywords: [
      'edit project',
      'rename',
      'icon',
      'colour',
      'folders',
      'repository instructions',
      'model',
      'identity',
    ],
    enabled: () =>
      shell.connected &&
      shell.projects.length + shell.archivedProjects.length > 0,
    run: open,
  };
}
