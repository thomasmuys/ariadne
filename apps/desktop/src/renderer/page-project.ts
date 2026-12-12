import { $, type Shell } from './shell.ts';
import type { MoveTarget } from './page-tree/tree.ts';
import { createPicker } from './picker/picker.ts';
import { projectLabel } from './archived-projects.ts';

export interface PageProject {
  /** Shows the open page's project; false when no page is open. */
  render(): boolean;
  setConnected(connected: boolean): void;
}

/**
 * The open page's project, in the menu beside its title: a top-level page
 * moves to another project with its subpages; a subpage says it is in its
 * top page's project instead.
 */
export function createPageProject(
  shell: Shell,
  movePage: (id: string, target: MoveTarget) => Promise<void>,
): PageProject {
  const { run } = shell;
  const note = $('#page-project-note');
  const picker = createPicker({ className: 'field small' });
  picker.id = 'page-project';
  picker.setAttribute('aria-label', 'Page project');
  picker.title = 'Move this page and its subpages to a project';
  note.before(picker);
  let busy = false;

  const openPage = () => shell.pages.find((p) => p.id === shell.current?.id);

  function render(): boolean {
    const { projects } = shell;
    const page = openPage();
    if (!page) return false;
    const choices = [
      { value: '', text: 'No project' },
      ...projects.map((p) => ({ value: p.id, text: projectLabel(p) })),
    ];
    const archived = shell.archivedProjects.find(
      (p) => p.id === page.projectId,
    );
    if (page.projectId && !projects.some((p) => p.id === page.projectId)) {
      const text = archived ? projectLabel(archived) : 'Project';
      choices.push({ value: page.projectId, text });
    }
    if (document.activeElement !== picker) {
      picker.setChoices(choices);
      picker.value = page.projectId ?? '';
    }
    picker.disabled = !shell.connected || busy;
    // A subpage is in its top page's project: say so instead of a menu.
    const subpage = page.parentId != null;
    picker.hidden = subpage;
    note.hidden = !subpage || page.projectId === null;
    const project = projects.find((p) => p.id === page.projectId) ?? archived;
    note.textContent = project
      ? `In ${projectLabel(project)}, with its top page`
      : '';
    return true;
  }

  async function moveTo(projectId: string | null): Promise<void> {
    const page = openPage();
    if (!page) return;
    // Only top-level pages move between projects.
    if (page.parentId !== null || page.projectId === projectId) return;
    busy = true;
    picker.disabled = true;
    try {
      // Last among the project's top-level pages.
      await movePage(page.id, {
        parentId: null,
        index: Number.MAX_SAFE_INTEGER,
        projectId,
      });
    } catch (error) {
      picker.value = page.projectId ?? '';
      throw error;
    } finally {
      busy = false;
      shell.renderPageProject();
    }
    if (
      shell.selectedProject !== undefined &&
      projectId !== shell.selectedProject
    ) {
      const to = shell.projects.find((p) => p.id === projectId);
      shell.showNotice(
        `Moved to ${to ? to.name : 'no project'}. It stays open here; choose All projects to find it in the list.`,
      );
    }
  }

  picker.addEventListener('change', () => run(moveTo(picker.value || null)));

  return {
    render,
    setConnected(connected) {
      picker.disabled = !connected || busy;
    },
  };
}
