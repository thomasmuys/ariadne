import type { Project } from '@ariadne/contracts';
import { withLocalTitle } from './page-tree/local-title.ts';
import type { MoveTarget } from './page-tree/tree.ts';
import {
  createProjectHome,
  type ProjectHomeImprove,
  type ProjectHomeRuns,
} from './project-home.ts';
import { createProjectsView } from './projects-view.ts';
import {
  archiveCommands,
  projectSettingsCommand,
  switchCommands,
} from './project-commands.ts';
import {
  createProjectSettings,
  type ProjectSettingsField,
} from './project-settings/project-settings.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { $, PROJECT_KEY, type Shell } from './shell.ts';
import type { TasksView } from './tasks/tasks-view.ts';
import { setIcon } from './icons.ts';
import { createPicker } from './picker/picker.ts';
import { createInstructionsUi } from './project-instructions/instructions-ui.ts';
import { createMemoryUi } from './project-memory/memory-ui.ts';
import type { InstructionsFollower } from './project-instructions/follow-instructions.ts';
import { movedProjects } from './rail/rail-moves.ts';
import { createProjectRail } from './rail/project-rail.ts';
import { followNeedsYouCount } from './needs-you/count.ts';
import { saveFromRail, type RailSaveOptions } from './rail/rail-save.ts';
import { latestAnswer } from './latest-answer.ts';
import {
  anyProject,
  projectLabel,
  splitArchived,
} from './archived-projects.ts';

export interface SidebarProjectsOptions {
  tasksView: TasksView;
  movePage(id: string, target: MoveTarget): Promise<void>;
  /** Hides the comments panel when another view takes the page's place. */
  hideComments(): void;
  /** The chosen project, or a project's AI model, may have changed. */
  projectChanged(): void;
  /** The user switched to another project, or to all of them. */
  switched(): void;
  /** Projects were changed in another window or by an agent, and loaded. */
  changedElsewhere(): void;
  /** Agent runs on the project home. */
  runs: Omit<ProjectHomeRuns, 'api'>;
  /** Improve Ariadne on the Ariadne project's home. */
  improve: ProjectHomeImprove;
  /** Opens Settings on a section, as `section#anchor`. */
  openSettings(target: string): void;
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
  /** Settings › Projects, for the Settings page. */
  readonly settingsSection: SettingsSection;
  /** Each project's instructions as the window last heard them. */
  readonly instructions: InstructionsFollower;
  /**
   * Opens Settings › Projects on project `id` (the chosen one when left
   * out), with the keyboard on `field` when given.
   */
  openSettings(id?: string, field?: ProjectSettingsField): void;
  /** Chooses project `id` and shows its home. */
  openHome(id: string): void;
  /** Shows the chosen project's home. */
  showHome(): void;
  hideHome(): void;
  /** Calls `listener` each time another project is chosen. */
  onSwitch(listener: () => void): void;
  readonly projectsVisible: boolean;
  /** Enables the project controls while the host is connected. */
  setConnected(connected: boolean): void;
}

/**
 * Projects in the main window: the project rail, the chosen project's name
 * atop the sidebar, the project an open page is in, the Projects view and
 * the chosen project's home.
 */
export function createSidebarProjects(
  shell: Shell,
  {
    tasksView,
    movePage,
    hideComments,
    projectChanged,
    switched,
    changedElsewhere,
    runs,
    improve,
    openSettings,
  }: SidebarProjectsOptions,
): SidebarProjects {
  const { api, run } = shell;
  const mainArea = $('main');
  const sidebarProject = $('#sidebar-project');
  const projectsButton = $<HTMLButtonElement>('#open-projects');
  setIcon(projectsButton, 'plus', 'Create or edit projects');
  const homeButton = $<HTMLButtonElement>('#open-project-home');
  const pageProjectNote = $('#page-project-note');
  const pageProject = createPicker({ className: 'field small' });
  pageProject.id = 'page-project';
  pageProject.setAttribute('aria-label', 'Page project');
  pageProject.title = 'Move this page and its subpages to a project';
  pageProjectNote.before(pageProject);
  const instructions = createInstructionsUi(shell, {
    openPage: openFromHome,
    openRepositorySettings: (id) => projectSettings.open(id, 'repositories'),
  });
  const memory = createMemoryUi(shell, { openPage: openFromHome });

  const projectLists = latestAnswer();
  /** Whether the host's list came once, so Settings stops saying Loading. */
  let loaded = false;

  /** Loads the projects, and shows all of them if the chosen one is gone. */
  async function loadProjects(): Promise<void> {
    const asked = projectLists.ask();
    const list = await api.call('projects.list');
    if (asked.stale()) return;
    setProjects(list);
  }

  /** Every project, archived ones too: what the host lists. */
  const allProjects = () => [...shell.projects, ...shell.archivedProjects];

  /** Takes the host's list of every project, archived ones too. */
  function setProjects(list: readonly Project[]): void {
    const { active, archived } = splitArchived(list);
    loaded = true;
    shell.projects = active;
    shell.archivedProjects = archived;
    renderChosen();
    // An archived project stays chosen: it is how its pages are read.
    if (
      shell.selectedProject !== undefined &&
      !list.some((p) => p.id === shell.selectedProject)
    ) {
      run(selectProject(undefined));
    } else {
      shell.renderTree();
      shell.showEmpty();
    }
    projectsView.render();
    projectSettings.render();
    // Home, the project home and the daily note leave archived tasks out.
    shell.renderHome();
    shell.renderDaily();
    projectChanged();
    if (tasksView.visible) void tasksView.refresh().catch(shell.showError);
  }

  /** The rail's tiles and the chosen project's name atop the sidebar. */
  function renderChosen(): void {
    const project = anyProject(shell, shell.selectedProject);
    sidebarProject.textContent = project
      ? projectLabel(project)
      : 'All projects';
    rail.render();
    renderHomeButton();
  }

  /** Told each time another project is chosen (`onSwitch`). */
  const switchListeners: (() => void)[] = [];

  /**
   * Shows only project `id`'s pages and tasks, or everything when undefined.
   * The open page stays open if it is in the project; otherwise the
   * project's first page opens.
   */
  async function selectProject(id: string | undefined): Promise<void> {
    shell.selectedProject = id;
    if (id === undefined) localStorage.removeItem(PROJECT_KEY);
    else localStorage.setItem(PROJECT_KEY, id);
    renderChosen();
    tasksView.setProject(id);
    projectChanged();
    switched();
    for (const listener of switchListeners) listener();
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
  }

  /** Pins and moves from the rail show at once, then the host's list. */
  const railSave: RailSaveOptions = {
    get: allProjects,
    set: setProjects,
    load: loadProjects,
    lists: projectLists,
  };

  const rail = createProjectRail({
    pinnedList: $<HTMLUListElement>('#pinned-projects'),
    pinnedDivider: $('#pinned-divider'),
    list: $<HTMLUListElement>('#rail-projects'),
    allProjects: $<HTMLButtonElement>('#all-projects'),
    menu: $('#project-rail-menu'),
    projects: () => shell.projects,
    selected: () => shell.selectedProject,
    select: (id) => run(selectProject(id)),
    pin: (project, pinned) =>
      run(
        saveFromRail(
          railSave,
          allProjects().map((p) =>
            p.id === project.id ? { ...p, pinned } : p,
          ),
          () => api.call('projects.update', { id: project.id, pinned }),
        ),
      ),
    move: (project, index) =>
      run(
        saveFromRail(
          railSave,
          movedProjects(allProjects(), project.id, index),
          () => api.call('projects.move', { id: project.id, index }),
        ),
      ),
    edit: (project) => projectSettings.open(project.id, 'name'),
    archive: (project) => run(setArchived(project, true)),
  });
  followNeedsYouCount(api, ({ byProject }) => rail.setWaiting(byProject));

  const isSubpage = () =>
    shell.pages.find((p) => p.id === shell.current?.id)?.parentId != null;
  let pageProjectBusy = false;

  function renderPageProject(): void {
    const { projects } = shell;
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    if (!page) return;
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
    if (document.activeElement !== pageProject) {
      pageProject.setChoices(choices);
      pageProject.value = page.projectId ?? '';
    }
    pageProject.disabled = !shell.connected || pageProjectBusy;
    // A subpage is in its top page's project: say so instead of a menu.
    const subpage = isSubpage();
    pageProject.hidden = subpage;
    pageProjectNote.hidden = !subpage || page.projectId === null;
    const project = projects.find((p) => p.id === page.projectId) ?? archived;
    pageProjectNote.textContent = project
      ? `In ${projectLabel(project)}, with its top page`
      : '';
    instructions.render();
    memory.render();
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

  /** Shows a project this window created or changed, as the host answered. */
  function takeProject(project: Project): void {
    projectLists.drop();
    const all = allProjects();
    const known = all.some((p) => p.id === project.id);
    setProjects(
      known
        ? all.map((p) => (p.id === project.id ? project : p))
        : [...all, project],
    );
  }

  /**
   * Archives `project` or restores it to where it was, and offers Undo.
   * Archiving the chosen project shows all of them instead.
   */
  async function setArchived(
    project: Project,
    archived: boolean,
  ): Promise<void> {
    const wasChosen = shell.selectedProject === project.id;
    const updated = await api.call('projects.update', {
      id: project.id,
      archived,
    });
    takeProject(updated);
    if (archived && wasChosen) await leaveProject(project.id);
    const name = projectLabel({ ...project, archivedAt: null });
    shell.showNotice(
      archived
        ? `Archived ${name}. It is under Archived projects in Projects.`
        : `Restored ${name}.`,
      {
        label: 'Undo',
        name: archived ? `Undo archiving ${name}` : `Undo restoring ${name}`,
        // Undoing an archive goes back to the project if it was chosen.
        run: () =>
          run(
            setArchived(updated, !archived).then(() =>
              wasChosen ? selectProject(project.id) : undefined,
            ),
          ),
      },
    );
  }

  /**
   * Shows all projects instead of project `id`, which was just archived,
   * and leaves its open page, which the tree no longer lists.
   */
  async function leaveProject(id: string): Promise<void> {
    await selectProject(undefined);
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    if (page?.projectId !== id) return;
    await shell.closePage();
    await shell.openFirstShown();
  }

  // Changes from other windows and agents, a burst loaded once. This
  // window lives as long as the app, so the listener is never removed.
  let changedTimer: ReturnType<typeof setTimeout> | undefined;
  api.onHostEvent((event) => {
    if (event.event !== 'projects.changed') return;
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => {
      if (!shell.connected) return;
      const chosen = shell.selectedProject;
      const inUse = shell.projects.some((p) => p.id === chosen);
      run(
        loadProjects().then(async () => {
          // Archived elsewhere: leave it, as the window that archived it does.
          if (
            chosen !== undefined &&
            inUse &&
            shell.selectedProject === chosen &&
            shell.archivedProjects.some((p) => p.id === chosen)
          )
            await leaveProject(chosen);
          changedElsewhere();
        }),
      );
    }, 100);
  });

  /** Project `id` was deleted: its pages and tasks are now in no project. */
  function deleted(id: string): void {
    projectLists.drop();
    setProjects(allProjects().filter((p) => p.id !== id));
    run(shell.refresh());
    if (tasksView.visible) run(tasksView.refresh());
    else run(shell.loadTasks());
  }

  const projectSettings = createProjectSettings({
    api,
    instructions,
    memory: memory.follower,
    projects: () => shell.projects,
    archived: () => shell.archivedProjects,
    loaded: () => loaded,
    chosen: () => shell.selectedProject,
    take: takeProject,
    setArchived,
    deleted,
    openProjects: () => showProjects(),
    openSettings,
    showNotice: shell.showNotice,
    onError: shell.showError,
  });

  const projectsView = createProjectsView({
    root: $('#projects'),
    api,
    projects: () => shell.projects,
    archived: () => shell.archivedProjects,
    onArchive: setArchived,
    onProject: takeProject,
    onDeleted: deleted,
    onSelect: openHome,
    openSettings: (id) => projectSettings.open(id),
    onError: shell.showError,
  });

  /** Shows the Projects view, where projects are created. */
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
    run: () => showProjects(),
  });
  shell.commands.add(
    projectSettingsCommand(shell, () => projectSettings.open()),
  );
  shell.commands.addSource(() =>
    shell.connected
      ? [
          ...switchCommands(shell.projects, shell.selectedProject, (id) =>
            run(selectProject(id || undefined)),
          ),
          ...archiveCommands(shell, (project, archived) =>
            run(setArchived(project, archived)),
          ),
        ]
      : [],
  );

  /** Opens page `id` from the home or Ctrl+K, the keyboard in it. */
  function openFromHome(id: string): void {
    shell.focusedId = id;
    shell.renderTree();
    shell.showPages(id);
    // The clicked button is hidden now: keep the keyboard in the page.
    run(
      shell
        .openPage(id)
        .then(() => shell.current?.editor.commands.focus('start')),
    );
  }

  const projectHome = createProjectHome({
    root: $('#project-home'),
    // An archived project's home too: it is how its pages and tasks are read.
    project: () => anyProject(shell, shell.selectedProject),
    // Titles still being typed, as the sidebar shows them.
    pages: () => shell.pages.map((page) => withLocalTitle(shell, page)),
    tasks: () => shell.taskList,
    tasksReady: () => shell.tasksReady,
    openPage: openFromHome,
    instructions,
    memory,
    openTask: (id) => shell.showTasks(id),
    files: api,
    editProjects: (field = 'name') =>
      projectSettings.open(shell.selectedProject, field),
    restoreProject: (project) => run(setArchived(project, false)),
    runs: { api, ...runs },
    improve,
    activity: api,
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

  shell.commands.add({
    id: 'projects.activity',
    title: 'Show project activity',
    keywords: ['progress', 'recent', 'changes', 'feed', 'home', 'history'],
    enabled: () => shell.connected && shell.selectedProject !== undefined,
    run: () => {
      showHome();
      projectHome.focusActivity();
    },
  });

  /** Chooses project `id` and shows its home. */
  function openHome(id: string): void {
    run(selectProject(id));
    showHome();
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
    settingsSection: projectSettings.section,
    instructions: instructions.follower,
    openSettings: (id, field) => projectSettings.open(id, field),
    openHome,
    showHome,
    hideHome,
    onSwitch: (listener) => void switchListeners.push(listener),
    get projectsVisible() {
      return projectsView.visible;
    },
    setConnected(connected) {
      rail.setConnected(connected);
      projectsButton.disabled = !connected;
      renderHomeButton();
      pageProject.disabled = !connected || pageProjectBusy;
    },
  };
}
