import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { armOnce } from './armed-button.ts';
import { createEmptyState } from './empty-state.ts';
import { Picker } from './picker/picker.ts';
import { projectAiField } from './project-ai-field.ts';
import { createViewHead } from './view-head.ts';

export interface ProjectsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'pickFolders'>;
  /** The projects as last loaded. */
  projects: () => readonly Project[];
  /** Called with a project this view created or changed. */
  onProject: (project: Project) => void;
  /** Called after this view deleted a project. */
  onDeleted: (id: string) => void;
  /** Called when the user picks a project to work in. */
  onSelect: (id: string) => void;
  onError: (error: unknown) => void;
}

export interface ProjectsView {
  show(): void;
  hide(): void;
  readonly visible: boolean;
  /** Redraws with the current projects, once nothing is being typed. */
  render(): void;
}

/**
 * Where projects are made and kept: a name, an icon, the AI model the AI
 * panel and chat start with, and the folders on disk each one links. Names
 * and icons save on Enter or when the field is left; a delete asks twice
 * and leaves the project's pages and tasks in place.
 */
export function createProjectsView({
  root,
  api,
  projects,
  onProject,
  onDeleted,
  onSelect,
  onError,
}: ProjectsViewOptions): ProjectsView {
  const head = createViewHead();
  const heading = head.title;
  heading.textContent = 'Projects';
  const intro = document.createElement('p');
  intro.className = 'hint';
  intro.textContent =
    'A project groups the pages and tasks of one game or product. Link the folders its files live in; Ariadne only remembers where they are.';
  const form = document.createElement('form');
  form.className = 'new-project';
  const nameInput = document.createElement('input');
  nameInput.className = 'field';
  nameInput.placeholder = 'New project name';
  nameInput.setAttribute('aria-label', 'New project name');
  nameInput.maxLength = 100;
  const createButton = document.createElement('button');
  createButton.type = 'submit';
  createButton.className = 'primary';
  createButton.textContent = 'Create project';
  form.append(nameInput, createButton);
  const list = document.createElement('ul');
  list.className = 'project-list';
  list.setAttribute('aria-label', 'Projects');
  // The name field above is the action that adds the first one.
  const empty = createEmptyState({
    text: 'No projects yet. Name your first one above and press Create project.',
  });
  const announcer = document.createElement('p');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  root.replaceChildren(
    head.element,
    intro,
    form,
    list,
    empty.element,
    announcer,
  );

  /** A redraw waits while a field is being typed in or a button is down. */
  let renderLater = false;
  let pressing = false;
  /** The local server's models, for the AI model field. */
  let localModels: readonly string[] = [];
  let localAsked = 0;
  async function loadLocalModels(): Promise<void> {
    const mine = ++localAsked;
    try {
      const { models } = await api.call('ai.localServer');
      if (mine !== localAsked) return;
      localModels = models;
      render();
    } catch {
      // The field still offers every other provider; Settings say what failed.
    }
  }
  const busy = () => {
    const active = document.activeElement;
    return (
      pressing ||
      ((active instanceof HTMLInputElement || active instanceof Picker) &&
        root.contains(active) &&
        active !== nameInput)
    );
  };
  root.addEventListener('pointerdown', () => (pressing = true));
  const release = () => {
    if (!pressing) return;
    pressing = false;
    // After the click that may follow has run.
    setTimeout(() => {
      if (renderLater) render();
    });
  };
  // A cancelled press (a touch scroll) must not hold redraws forever.
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  root.addEventListener('focusout', () => {
    setTimeout(() => {
      if (renderLater && !busy()) render();
    });
  });

  const run = (work: Promise<unknown>) => void work.catch(onError);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return;
    nameInput.value = '';
    run(
      api.call('projects.create', { name }).then(
        (project) => {
          onProject(project);
          announcer.textContent = `Created ${project.name}.`;
          render();
          root
            .querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(`${project.id}:folders`)}"]`,
            )
            ?.focus();
        },
        (error: unknown) => {
          // Give the name back, so nothing typed is lost.
          if (!nameInput.value) nameInput.value = name;
          throw error;
        },
      ),
    );
  });

  /** Saves a name or icon field if it differs from the stored value. */
  function commit(
    input: HTMLInputElement,
    project: Project,
    field: 'name' | 'icon',
  ): void {
    const value = input.value.trim();
    if (value === project[field]) return;
    if (field === 'name' && !value) {
      input.value = project.name;
      return;
    }
    run(
      api
        .call('projects.update', { id: project.id, [field]: value })
        .then((updated) => {
          onProject(updated);
          render();
        }),
    );
  }

  function field(
    project: Project,
    key: 'name' | 'icon',
    label: string,
  ): HTMLInputElement {
    const input = document.createElement('input');
    input.className = `field project-${key}`;
    input.value = project[key];
    input.setAttribute('aria-label', label);
    input.dataset.focusKey = `${project.id}:${key}`;
    input.maxLength = key === 'name' ? 100 : 16;
    if (key === 'icon') input.placeholder = '🎮';
    // Saved on blur and Enter, never on change: a redraw would lose it.
    input.addEventListener('blur', () => commit(input, project, key));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        commit(input, project, key);
      } else if (event.key === 'Escape') {
        input.value = project[key];
      }
    });
    return input;
  }

  function linkFolders(project: Project): void {
    run(
      api.pickFolders().then(async (paths) => {
        let latest: Project | undefined;
        let linked = 0;
        try {
          for (const path of paths) {
            latest = await api.call('projects.addFolder', {
              id: project.id,
              path,
            });
            linked += 1;
          }
        } finally {
          // Show what did get linked, even when a later folder failed.
          if (latest) {
            onProject(latest);
            announcer.textContent = `Linked ${linked} ${linked === 1 ? 'folder' : 'folders'} to ${latest.name}.`;
            render();
          }
        }
      }),
    );
  }

  function unlink(project: Project, path: string): void {
    run(
      api
        .call('projects.removeFolder', { id: project.id, path })
        .then((updated) => {
          onProject(updated);
          announcer.textContent = `Unlinked ${path}.`;
          render();
          root
            .querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(`${project.id}:folders`)}"]`,
            )
            ?.focus();
        }),
    );
  }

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

  function item(project: Project): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'project';
    li.dataset.id = project.id;
    const head = document.createElement('div');
    head.className = 'project-head';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Open';
    open.title = `Show only ${project.name}`;
    open.setAttribute('aria-label', `Show only ${project.name}`);
    open.dataset.focusKey = `${project.id}:open`;
    open.addEventListener('click', () => onSelect(project.id));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'project-delete';
    del.textContent = 'Delete project';
    del.dataset.focusKey = `${project.id}:delete`;
    armOnce(del, {
      armedText: 'Delete? Pages and tasks stay',
      onConfirm: () => remove(project),
    });
    head.append(
      field(project, 'icon', `Icon for ${project.name}`),
      field(project, 'name', 'Project name'),
      open,
      del,
    );

    const folders = document.createElement('ul');
    folders.className = 'project-folders';
    folders.setAttribute('aria-label', `Folders of ${project.name}`);
    for (const folder of project.folders) {
      const row = document.createElement('li');
      const path = document.createElement('span');
      path.className = 'folder-path';
      path.textContent = folder.path;
      row.append(path);
      if (folder.missing) {
        const missing = document.createElement('span');
        missing.className = 'badge';
        missing.textContent = 'Not found';
        missing.title = 'This folder is not on this computer right now.';
        row.append(missing);
      }
      const unlinkButton = document.createElement('button');
      unlinkButton.type = 'button';
      unlinkButton.textContent = 'Unlink';
      unlinkButton.setAttribute('aria-label', `Unlink ${folder.path}`);
      unlinkButton.dataset.focusKey = `${project.id}:unlink:${folder.path}`;
      unlinkButton.addEventListener('click', () =>
        unlink(project, folder.path),
      );
      row.append(unlinkButton);
      folders.append(row);
    }
    if (project.folders.length === 0) {
      const none = document.createElement('li');
      none.className = 'hint';
      none.textContent = 'No folders linked yet.';
      folders.append(none);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'link-folder';
    add.textContent = 'Link folder…';
    add.dataset.focusKey = `${project.id}:folders`;
    add.addEventListener('click', () => linkFolders(project));
    const ai = projectAiField(
      project,
      (choice) => {
        const work = api
          .call('projects.update', { id: project.id, ai: choice })
          // The window's projects list redraws this view.
          .then(onProject);
        run(work);
        return work;
      },
      localModels,
    );
    li.append(head, ai, folders, add);
    return li;
  }

  function render(): void {
    if (root.hidden) return;
    if (busy()) {
      renderLater = true;
      return;
    }
    renderLater = false;
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
    const all = projects();
    const wasInList = list.contains(active);
    list.replaceChildren(...all.map(item));
    list.hidden = all.length === 0;
    empty.show(all.length === 0);
    // The last project went: keep the keyboard in the view.
    if (all.length === 0 && wasInList) nameInput.focus();
    if (focus) {
      root
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focus)}"]`)
        ?.focus();
    }
  }

  return {
    show() {
      root.hidden = false;
      render();
      void loadLocalModels();
      if (projects().length === 0) nameInput.focus();
      else heading.focus();
    },
    hide() {
      root.hidden = true;
      // Drop a model list still on its way.
      localAsked++;
    },
    get visible() {
      return !root.hidden;
    },
    render,
  };
}
