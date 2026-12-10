import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { createPicker } from '../../picker/picker.ts';

export interface ProjectChoice {
  /** The project and folder fields; the folder shows only when there is a choice. */
  readonly fields: HTMLElement[];
  /** The project chosen, or '' when no project links a folder. */
  readonly projectId: string;
  /** The folder chosen, when the project links more than one. */
  readonly folder: string | undefined;
  /** Whether any project links a folder. */
  readonly any: boolean;
  /** Redraws the choices, keeping the user's. */
  render(): void;
  /**
   * Starts from `projectId` when it can run, whatever was picked before.
   * With `folder` (null for the project's only one), also picks that folder
   * and says whether both could be picked as asked.
   */
  pick(projectId: string, folder?: string | null): boolean;
  /** Runs when the user picks another project or folder. */
  onChange(listener: () => void): void;
}

/** Where a new run works: a project that links a folder, and the folder. */
export function createProjectChoice(context: RunsContext): ProjectChoice {
  const projectSelect = createPicker({ className: 'field new-run-project' });
  const folderSelect = createPicker({ className: 'field new-run-folder' });
  const folderField = field('Folder', folderSelect);

  /** Projects that link a folder: only those can run Claude Code. */
  const runnable = () => context.projects().filter((p) => p.folders.length > 0);

  function render(): void {
    const choices = runnable();
    // Keep the user's choice through redraws; start from the sidebar's.
    const wanted =
      projectSelect.value || context.selectedProject() || choices[0]?.id || '';
    projectSelect.setChoices(
      choices.map((p) => ({
        value: p.id,
        text: p.icon ? `${p.icon} ${p.name}` : p.name,
      })),
    );
    projectSelect.value = choices.some((p) => p.id === wanted)
      ? wanted
      : (choices[0]?.id ?? '');
    renderFolders();
  }

  function renderFolders(): void {
    const project = context
      .projects()
      .find((p) => p.id === projectSelect.value);
    const folders = project?.folders ?? [];
    const wanted = folderSelect.value;
    folderSelect.setChoices(
      folders.map((folder) => ({ value: folder.path, text: folder.path })),
    );
    if (folders.some((folder) => folder.path === wanted))
      folderSelect.value = wanted;
    folderField.hidden = folders.length < 2;
  }

  projectSelect.addEventListener('change', renderFolders);

  return {
    fields: [field('Project', projectSelect), folderField],
    get projectId() {
      return projectSelect.value;
    },
    get folder() {
      return folderField.hidden ? undefined : folderSelect.value;
    },
    get any() {
      return runnable().length > 0;
    },
    render,
    pick(projectId, folder) {
      projectSelect.value = '';
      render();
      const project = runnable().find((p) => p.id === projectId);
      if (!project) return false;
      projectSelect.value = projectId;
      renderFolders();
      if (folder === undefined) return true;
      if (folder === null) return project.folders.length === 1;
      folderSelect.value = folder;
      return folderSelect.value === folder;
    },
    onChange(listener) {
      projectSelect.addEventListener('change', listener);
      folderSelect.addEventListener('change', listener);
    },
  };
}

/** A labelled field of the new run form. */
export function field(text: string, control: HTMLElement): HTMLLabelElement {
  return el(
    'label',
    { className: 'new-run-field' },
    el('span', {}, text),
    control,
  );
}
