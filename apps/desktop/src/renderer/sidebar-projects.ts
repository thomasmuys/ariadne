import type { Project } from '@ariadne/contracts';
import { withLocalTitle } from './page-sidebar.ts';
import type { MoveTarget } from './page-tree.ts';
import {
  createProjectHome,
  type ProjectHomeImprove,
  type ProjectHomeRuns,
} from './project-home.ts';
import { createProjectsView } from './projects-view.ts';
import type { Command } from './commands/registry.ts';
import { $, PROJECT_KEY, type Shell } from './shell.ts';
import type { TasksView } from './tasks-view.ts';
import { errorText } from './error-text.ts';
import { createMenuButton, type MenuChoice } from './menu-button.ts';

export interface SidebarProjectsOptions {
  tasksView: TasksView;
  movePage(id: string, target: MoveTarget): Promise<void>;
  /** Hides the comments panel when another view takes the page's place. */
  hideComments(): void;
  /** The chosen project, or a project's AI model, may have changed. */
  projectChanged(): void;
  /** The user switched to another project, or to all of them. */
  switched(): void;
  /** Agent runs on the project home. */
  runs: Omit<ProjectHomeRuns, 'api'>;
  /** Improve Ariadne on the Ariadne project's home. */
  improve: ProjectHomeImprove;
}

export interface SidebarProjects {
  loadProjects(): Promise<void>;
  /** The open page's project, in the menu beside its title. */
  renderPageProject(): void;
  renderHome(): void;
  /** After a reconnect: loads what the home shows from the host again. */
  catchUpHome(): Promise<void>;
  showProjects(): void;
  hideProjects(): void;
  hideHome(): void;
  readonly projectsVisible: boolean;
  /** Enables the project controls while the host is connected. */
  setConnected(connected: boolean): void;
}

function projectLabel(project: Project): string {
  return project.icon ? `${project.icon} ${project.name}` : project.name;
}

/** The project switcher's entry that opens the Projects view. */
const EDIT_PROJECTS = 'edit';

/** An entry in the project switcher: a project's id, or `''` for all. */
export interface SwitchChoice extends MenuChoice {
  id: string;
}

/**
 * What the project switcher offers: all projects, each project with its
 * icon, the one shown checked, then a way to create and edit them.
 */
export function switchChoices(
  projects: readonly Project[],
  selected: string | undefined,
): SwitchChoice[] {
  return [
    { id: '', label: 'All projects', checked: selected === undefined },
    ...projects.map((project, index) => ({
      id: project.id,
      label: projectLabel(project),
      checked: project.id === selected,
      ...(index === 0 ? { group: 'Projects' } : {}),
    })),
    { id: EDIT_PROJECTS, label: 'Create or edit projects…' },
  ];
}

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
 * Projects in the main window: the sidebar's project menu, the project an
 * open page is in, the Projects view and the chosen project's home.
 */
export function createSidebarProjects(
  shell: Shell,
  {
    tasksView,
    movePage,
    hideComments,
    projectChanged,
    switched,
    runs,
    improve,
  }: SidebarProjectsOptions,
): SidebarProjects {
  const { api, run } = shell;
  const mainArea = $('main');
  const projectSwitch = $<HTMLButtonElement>('#project-switch');
  const projectSwitchLabel = $('#project-switch .label');
  const projectsButton = $<HTMLButtonElement>('#open-projects');
  const homeButton = $<HTMLButtonElement>('#open-project-home');
  const pageProject = $<HTMLSelectElement>('#page-project');
  const pageProjectNote = $('#page-project-note');

  let projectsSequence = 0;

  /** Loads the projects, and shows all of them if the chosen one is gone. */
  async function loadProjects(): Promise<void> {
    const sequence = ++projectsSequence;
    const list = await api.call('projects.list');
    if (sequence !== projectsSequence) return;
    setProjects(list);
  }

  function setProjects(list: Project[]): void {
    shell.projects = list;
    renderProjectSwitch();
    if (
      shell.selectedProject !== undefined &&
      !shell.projects.some((p) => p.id === shell.selectedProject)
    ) {
      run(selectProject(undefined));
    } else {
      shell.renderTree();
      shell.showEmpty();
    }
    projectsView.render();
    projectHome.render();
    projectChanged();
    if (tasksView.visible) void tasksView.refresh().catch(shell.showError);
  }

  function renderProjectSwitch(): void {
    const project = shell.projects.find((p) => p.id === shell.selectedProject);
    projectSwitchLabel.textContent = project
      ? projectLabel(project)
      : 'All projects';
    renderHomeButton();
  }

  /**
   * Shows only project `id`'s pages and tasks, or everything when undefined.
   * The open page stays open if it is in the project; otherwise the
   * project's first page opens.
   */
  async function selectProject(id: string | undefined): Promise<void> {
    shell.selectedProject = id;
    if (id === undefined) localStorage.removeItem(PROJECT_KEY);
    else localStorage.setItem(PROJECT_KEY, id);
    renderProjectSwitch();
    tasksView.setProject(id);
    projectChanged();
    // The home follows the project chosen; with none there is no home.
    if (id === undefined) hideHome();
    shell.renderTree();
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    if (id !== undefined && page && page.projectId !== id) {
      await shell.closePage();
      await shell.openFirstShown();
    } else if (!shell.current && shell.opening === 0) {
      await shell.openFirstShown();
    }
    shell.showEmpty();
    switched();
  }

  const projectMenu = createMenuButton({
    button: projectSwitch,
    menu: $('#project-menu'),
    choices: () =>
      switchChoices(shell.projects, shell.selectedProject),
    choose: ({ id }) => {
      if (id === EDIT_PROJECTS) showProjects();
      else run(selectProject(id || undefined));
    },
  });

  const isSubpage = () =>
    shell.pages.find((p) => p.id === shell.current?.id)?.parentId != null;
  let pageProjectBusy = false;

  function renderPageProject(): void {
    const { projects } = shell;
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    if (!page) return;
    const options = [
      new Option('No project', ''),
      ...projects.map((p) => new Option(projectLabel(p), p.id)),
    ];
    if (page.projectId && !projects.some((p) => p.id === page.projectId)) {
      options.push(new Option('Project', page.projectId));
    }
    if (document.activeElement !== pageProject) {
      pageProject.replaceChildren(...options);
      pageProject.value = page.projectId ?? '';
    }
    pageProject.disabled = !shell.connected || pageProjectBusy;
    // A subpage is in its top page's project: say so instead of a menu.
    const subpage = isSubpage();
    pageProject.hidden = subpage;
    pageProjectNote.hidden = !subpage || page.projectId === null;
    const project = projects.find((p) => p.id === page.projectId);
    pageProjectNote.textContent = project
      ? `In ${projectLabel(project)}, with its top page`
      : '';
  }

  async function movePageToProject(projectId: string | null): Promise<void> {
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    if (!page) return;
    // Only top-level pages move between projects.
    if (page.parentId !== null || page.projectId === projectId) return;
    pageProjectBusy = true;
    pageProject.disabled = true;
    try {
      // Last among the project's top-level pages.
      await movePage(page.id, {
        parentId: null,
        index: Number.MAX_SAFE_INTEGER,
        projectId,
      });
    } catch (error) {
      pageProject.value = page.projectId ?? '';
      throw error;
    } finally {
      pageProjectBusy = false;
      renderPageProject();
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

  pageProject.addEventListener('change', () =>
    run(movePageToProject(pageProject.value || null)),
  );

  const projectsView = createProjectsView({
    root: $('#projects'),
    api,
    projects: () => shell.projects,
    onProject: (project) => {
      projectsSequence += 1;
      const { projects } = shell;
      const known = projects.some((p) => p.id === project.id);
      setProjects(
        known
          ? projects.map((p) => (p.id === project.id ? project : p))
          : [...projects, project],
      );
    },
    onDeleted: (id) => {
      projectsSequence += 1;
      setProjects(shell.projects.filter((p) => p.id !== id));
      // Its pages and tasks are now in no project.
      run(shell.refresh());
      if (tasksView.visible) run(tasksView.refresh());
      else run(shell.loadTasks());
    },
    onSelect: (id) => {
      run(selectProject(id));
      showHome();
    },
    onError: shell.showError,
  });

  function showProjects(): void {
    if (!shell.connected) return;
    shell.showPages();
    hideComments();
    mainArea.dataset.view = 'projects';
    projectsButton.setAttribute('aria-pressed', 'true');
    projectsView.show();
  }

  function hideProjects(): void {
    if (!projectsView.visible) return;
    projectsView.hide();
    if (mainArea.dataset.view === 'projects') delete mainArea.dataset.view;
    projectsButton.setAttribute('aria-pressed', 'false');
  }

  projectsButton.addEventListener('click', () => {
    if (projectsView.visible) hideProjects();
    else showProjects();
  });
  shell.commands.add({
    id: 'projects.open',
    title: 'Open Projects',
    keywords: ['go', 'show', 'view', 'manage', 'folders'],
    enabled: () => shell.connected,
    run: showProjects,
  });
  shell.commands.addSource(() =>
    shell.connected
      ? switchCommands(shell.projects, shell.selectedProject, (id) =>
          run(selectProject(id || undefined)),
        )
      : [],
  );

  const projectHome = createProjectHome({
    root: $('#project-home'),
    project: () => shell.projects.find((p) => p.id === shell.selectedProject),
    // Titles still being typed, as the sidebar shows them.
    pages: () => shell.pages.map((page) => withLocalTitle(shell, page)),
    tasks: () => shell.taskList,
    tasksReady: () => shell.tasksReady,
    openPage: (id) => {
      shell.focusedId = id;
      shell.renderTree();
      shell.showPages(id);
      // The clicked button is hidden now: keep the keyboard in the page.
      run(
        shell
          .openPage(id)
          .then(() => shell.current?.editor.commands.focus('start')),
      );
    },
    openTask: (id) => shell.showTasks(id),
    openFolder: (path) =>
      api.openFolder(path).catch((error: unknown) => {
        throw new Error(errorText(error));
      }),
    editProjects: () => showProjects(),
    runs: { api, ...runs },
    improve,
    onError: shell.showError,
  });

  /** Shows the chosen project's home in place of the page. */
  function showHome(): void {
    if (!shell.connected || shell.selectedProject === undefined) return;
    shell.showPages();
    hideComments();
    mainArea.dataset.view = 'project-home';
    homeButton.setAttribute('aria-pressed', 'true');
    projectHome.show();
    // Changes made in the task view raise no event here: list them as they are.
    run(shell.loadTasks());
  }

  /** Home opens for a chosen project, and can always be closed once open. */
  function homeEnabled(): boolean {
    return (
      (shell.connected && shell.selectedProject !== undefined) ||
      document.querySelector('#project-home')?.hasAttribute('hidden') === false
    );
  }

  /** Home shows only for a chosen project, or while its view is open. */
  function renderHomeButton(): void {
    homeButton.hidden =
      shell.selectedProject === undefined && !projectHome.visible;
    homeButton.disabled = !homeEnabled();
  }

  function hideHome(): void {
    if (!projectHome.visible) return;
    projectHome.hide();
    if (mainArea.dataset.view === 'project-home') delete mainArea.dataset.view;
    homeButton.setAttribute('aria-pressed', 'false');
    renderHomeButton();
  }

  homeButton.addEventListener('click', () => {
    if (projectHome.visible) shell.showPages();
    else showHome();
  });

  return {
    loadProjects,
    renderPageProject,
    renderHome: () => projectHome.render(),
    catchUpHome: () => projectHome.catchUp(),
    showProjects,
    hideProjects,
    hideHome,
    get projectsVisible() {
      return projectsView.visible;
    },
    setConnected(connected) {
      projectSwitch.disabled = !connected;
      if (!connected) projectMenu.close();
      projectsButton.disabled = !connected;
      renderHomeButton();
      pageProject.disabled = !connected || pageProjectBusy;
    },
  };
}
