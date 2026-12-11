import { anyProject } from '../../archived-projects.ts';
import { FILE_ARCHIVE_COMMAND } from '../../file-archive/file-archive.ts';
import { $, type Shell } from '../../shell.ts';
import { createTrashView } from '../../trash-view.ts';

/**
 * The Trash at the bottom of the sidebar: restoring pages and tasks says
 * where they went, and it lists again when tasks are trashed anywhere.
 */
export function createSidebarTrash(
  shell: Shell,
  deps: {
    /** Lists the pages again. */
    refresh(): Promise<void>;
    onPagesChanged(): void;
    onTasksRestored(): Promise<void>;
  },
) {
  const trash = createTrashView({
    root: $<HTMLDetailsElement>('#trash'),
    api: shell.api,
    onRestored: async (restored) => {
      await deps.refresh();
      const page = restored.find((p) => p.parentId === null);
      const elsewhere =
        page &&
        shell.selectedProject !== undefined &&
        page.projectId !== shell.selectedProject;
      shell.showNotice(
        elsewhere
          ? `Restored “${page.title || 'Untitled'}” to another project. Choose All projects to see it.`
          : 'Restored from the trash.',
      );
    },
    onTasksRestored: async () => {
      await Promise.all([shell.loadTasks(), deps.onTasksRestored()]);
      deps.onPagesChanged();
      shell.showNotice('Restored from the trash.');
    },
    onError: shell.showError,
    projectName: (id) => anyProject(shell, id)?.name,
    openArchive: () => shell.commands.run(FILE_ARCHIVE_COMMAND),
  });

  // Tasks deleted or restored, here, by another window or an agent.
  shell.api.onHostEvent((event) => {
    if (
      event.event === 'tasks.changed' &&
      (event.data.trash || !event.data.rows) &&
      shell.connected
    )
      shell.run(trash.refresh());
  });
  return trash;
}
