import { isArchived, type Project } from '@ariadne/contracts';
import { armOnce } from '../../armed-button.ts';
import { button, el } from '../../dom.ts';
import type { ProjectSettingsGroup } from '../group.ts';

/**
 * Archive (or Restore) and Delete project. Archiving offers Undo; a delete
 * asks twice and leaves the project's pages and tasks in no project.
 */
export const archiveGroup: ProjectSettingsGroup = {
  id: 'archive',
  title: 'Archive or delete',
  settings: [
    {
      label: 'Archive project',
      help: 'Takes a finished project out of the rail, lists, Home and search.',
      keywords: ['finish', 'hide', 'restore', 'unarchive'],
      anchor: 'project-settings-archive-button',
    },
    {
      label: 'Delete project',
      help: 'Deletes the project; its pages and tasks stay, in no project.',
      keywords: ['remove'],
      anchor: 'project-settings-delete',
    },
  ],
  mount(context) {
    function toggle(project: Project): HTMLButtonElement {
      const archived = isArchived(project);
      const element = button(
        archived ? 'Restore project' : 'Archive project',
        () => {
          element.disabled = true;
          context
            .setArchived(project, !archived)
            .catch(context.onError)
            .finally(() => {
              element.disabled = false;
              // The button became its opposite: keep the keyboard on it.
              context.focus('archive');
            });
        },
      );
      element.id = 'project-settings-archive-button';
      element.dataset['focusKey'] = 'archive';
      return element;
    }

    function remove(project: Project): HTMLButtonElement {
      const element = button('Delete project', () => {});
      element.id = 'project-settings-delete';
      element.className = 'project-delete';
      element.dataset['focusKey'] = 'delete';
      armOnce(element, {
        armedText:
          'Delete project and run copies? Uncommitted work will be lost',
        armedLabel: `Confirm deleting ${project.name} and its run copies. Uncommitted work will be lost.`,
        onConfirm: () => {
          element.disabled = true;
          context.api
            .call('projects.delete', { id: project.id })
            .then(() => {
              context.deleted(project.id);
              context.showNotice(
                `Deleted ${project.name}. Its pages and tasks are now in no project.`,
              );
            })
            .catch((error: unknown) => {
              element.disabled = false;
              context.onError(error);
            });
        },
      });
      return element;
    }

    return {
      draw: (project) => [
        el('p', {
          className: 'settings-intro',
          textContent: isArchived(project)
            ? 'Archived: out of the rail, the project lists, Home and search. Restore puts it back where it was.'
            : 'Archiving takes a finished project out of the rail, the project lists, Home and search; its pages, tasks and settings stay. Deleting asks twice and leaves its pages and tasks in no project.',
        }),
        el(
          'div',
          { className: 'settings-actions' },
          toggle(project),
          remove(project),
        ),
      ],
    };
  },
};
