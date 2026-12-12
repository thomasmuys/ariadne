import { isArchived } from '@ariadne/contracts';
import type { Command } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import type { CloneUi } from './clone-ui.ts';

/**
 * **Add repository** in Ctrl+K (#1199): the dialog for the project the
 * window works in; with all projects shown, Settings › Projects, where the
 * project is picked first.
 */
export function addRepositoryCommand(
  shell: Pick<Shell, 'connected' | 'projects' | 'selectedProject'>,
  clones: Pick<CloneUi, 'open'>,
  openFolders: () => void,
): Command {
  return {
    id: 'repositories.add',
    title: 'Add repository',
    keywords: ['clone', 'git', 'github', 'repo', 'download', 'folder'],
    enabled: () => shell.connected && shell.projects.length > 0,
    run: () => {
      const project = shell.projects.find(
        (each) => each.id === shell.selectedProject,
      );
      if (project && !isArchived(project))
        // Ctrl+K gave the keyboard back before running: that is the opener.
        clones.open(project, document.activeElement as HTMLElement | null);
      else openFolders();
    },
  };
}
