import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { button, el, keepingFocus } from './dom.ts';
import { createEmptyState } from './empty-state.ts';
import { paintTile } from './rail/tile-look.ts';
import { createViewHead } from './view-head.ts';
import { createArchivedList } from './projects-archived.ts';

export interface ProjectsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** The projects in use, as last loaded. */
  projects: () => readonly Project[];
  /** The archived projects, as last loaded. */
  archived: () => readonly Project[];
  /** Archives a project, or restores it; settles once the host answered. */
  onArchive: (project: Project, archived: boolean) => Promise<void>;
  /** Called with a project this view created. */
  onProject: (project: Project) => void;
  /** Called after this view deleted a project. */
  onDeleted: (id: string) => void;
  /** Called when the user picks a project to work in. */
  onSelect: (id: string) => void;
  /** Opens Settings › Projects on project `id`. */
  openSettings: (id: string) => void;
  onError: (error: unknown) => void;
}

export interface ProjectsView {
  show(): void;
  hide(): void;
  readonly visible: boolean;
  /** Redraws with the current projects. */
  render(): void;
}

const EMPTY_TEXT =
  'No projects yet. Name your first one above and press Create project.';

/** What a project's row says under its name: its folders. */
export function projectSummary(project: Project): string {
  const count = project.folders.length;
  if (count === 0) return 'No folders linked';
  const missing = project.folders.filter((folder) => folder.missing).length;
  const folders = `${count} ${count === 1 ? 'folder' : 'folders'}`;
  return missing ? `${folders}, ${missing} not found` : folders;
}

/**
 * Where projects are made: a name field, the projects in use with Open and
 * Settings (every setting of a project lives in Settings › Projects), and
 * the archived ones.
 */
export function createProjectsView({
  root,
  api,
  projects,
  archived,
  onArchive,
  onProject,
  onDeleted,
  onSelect,
  openSettings,
  onError,
}: ProjectsViewOptions): ProjectsView {
  const head = createViewHead();
  const heading = head.title;
  heading.textContent = 'Projects';
  const intro = el('p', {
    className: 'hint',
    textContent:
      'A project groups the pages, tasks and agent runs of one game or product. Its name, tile, folders, AI model and identity are in its settings.',
  });
  const nameInput = el('input', {
    className: 'field',
    placeholder: 'New project name',
    maxLength: 100,
  });
  nameInput.setAttribute('aria-label', 'New project name');
  const form = el(
    'form',
    { className: 'new-project' },
    nameInput,
    el('button', {
      type: 'submit',
      className: 'primary',
      textContent: 'Create project',
    }),
  );
  const list = el('ul', { className: 'project-list' });
  list.setAttribute('aria-label', 'Projects');
  // The name field above is the action that adds the first one.
  const empty = createEmptyState({ text: EMPTY_TEXT });
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  const archivedList = createArchivedList({
    open: (project) => onSelect(project.id),
    restore: (project) => restore(project),
    remove: (project) => remove(project),
  });
  root.replaceChildren(
    head.element,
    intro,
    form,
    list,
    empty.element,
    archivedList.element,
    announcer,
  );

  const run = (work: Promise<unknown>) => void work.catch(onError);
  const focus = (key: string) =>
    root
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return;
    nameInput.value = '';
    run(
      api.call('projects.create', { name }).then(
        (project) => {
          onProject(project);
          announcer.textContent = `Created ${project.name}. Its settings are next to it.`;
          render();
          focus(`${project.id}:settings`);
        },
        (error: unknown) => {
          // Give the name back, so nothing typed is lost.
          if (!nameInput.value) nameInput.value = name;
          throw error;
        },
      ),
    );
  });

  function remove(project: Project): void {
    run(
      api.call('projects.delete', { id: project.id }).then(() => {
        onDeleted(project.id);
        announcer.textContent = `Deleted ${project.name}. Its pages and tasks are now in no project.`;
        render();
        nameInput.focus();
      }),
    );
  }

  /** Restores `project`, keeping the keyboard on the archived list or it. */
  function restore(project: Project): void {
    const from = archived();
    const at = from.findIndex((p) => p.id === project.id);
    const next = from[at + 1] ?? from[at - 1];
    run(
      onArchive(project, false).then(() => {
        render();
        focus(next ? `${next.id}:restore` : `${project.id}:settings`);
      }),
    );
  }

  function item(project: Project): HTMLLIElement {
    const tile = el('span');
    paintTile(tile, project);
    tile.classList.add('project-tile');
    const open = button('Open', () => onSelect(project.id), {
      title: `Show only ${project.name}`,
    });
    open.setAttribute('aria-label', `Show only ${project.name}`);
    open.dataset.focusKey = `${project.id}:open`;
    const settings = button('Settings', () => openSettings(project.id), {
      title: 'Name, tile, folders, AI model, identity, cloud runs, archive',
    });
    settings.setAttribute('aria-label', `Settings of ${project.name}`);
    settings.dataset.focusKey = `${project.id}:settings`;
    const li = el(
      'li',
      { className: 'project' },
      el(
        'div',
        { className: 'project-head' },
        tile,
        el(
          'span',
          { className: 'project-list-name' },
          el('span', {
            className: 'project-list-title',
            textContent: project.name,
          }),
          el('span', {
            className: 'hint project-summary',
            textContent: projectSummary(project),
          }),
        ),
        open,
        settings,
      ),
    );
    li.dataset.id = project.id;
    return li;
  }

  function render(): void {
    if (root.hidden) return;
    const all = projects();
    const wasInList = list.contains(document.activeElement);
    keepingFocus(root, () => {
      list.replaceChildren(...all.map(item));
      archivedList.render(archived());
    });
    list.hidden = all.length === 0;
    empty.show(all.length === 0);
    empty.say(
      archived().length === 0
        ? EMPTY_TEXT
        : 'Every project is archived. Name a new one above, or restore one below.',
    );
    // The last project went: keep the keyboard in the view.
    if (all.length === 0 && wasInList) nameInput.focus();
  }

  return {
    show() {
      root.hidden = false;
      render();
      if (projects().length === 0) nameInput.focus();
      else heading.focus();
    },
    hide() {
      root.hidden = true;
    },
    get visible() {
      return !root.hidden;
    },
    render,
  };
}
