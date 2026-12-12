import {
  LABEL_COLORS,
  type LabelColor,
  type Project,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { armOnce } from './armed-button.ts';
import { button, el } from './dom.ts';
import { createEmptyState } from './empty-state.ts';
import { createIconPicker } from './page-icons/icon-picker.ts';
import { createPicker, Picker } from './picker/picker.ts';
import { colorFromName, paintTile } from './rail/tile-look.ts';
import { projectAiField } from './project-ai-field.ts';
import { createIdentitySuggestions } from './identities/identity-suggestions.ts';
import { projectIdentityField } from './identities/project-identity-field.ts';
import { createViewHead } from './view-head.ts';
import { createArchivedList } from './projects-archived.ts';
import { claudeModelList } from './claude-models.ts';
import { latestAnswer } from './latest-answer.ts';

export interface ProjectsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'pickFolders'>;
  /** The projects in use, as last loaded. */
  projects: () => readonly Project[];
  /** The archived projects, as last loaded. */
  archived: () => readonly Project[];
  /** Archives a project, or restores it; settles once the host answered. */
  onArchive: (project: Project, archived: boolean) => Promise<void>;
  /** Called with a project this view created or changed. */
  onProject: (project: Project) => void;
  /** Called after this view deleted a project. */
  onDeleted: (id: string) => void;
  /** Called when the user picks a project to work in. */
  onSelect: (id: string) => void;
  onError: (error: unknown) => void;
}

export interface ProjectsView {
  /**
   * Shows the view, with project `id`'s name field (or its `field`)
   * focused when given.
   */
  show(id?: string, field?: 'identity'): void;
  hide(): void;
  readonly visible: boolean;
  /** Redraws with the current projects, once nothing is being typed. */
  render(): void;
}

const EMPTY_TEXT =
  'No projects yet. Name your first one above and press Create project.';

/** The words for each tile colour in the colour picker. */
const COLOR_NAMES: Readonly<Record<LabelColor, string>> = {
  gray: 'Grey',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
};

/**
 * Where projects are made and kept: a name, the icon and colour of its
 * tile in the rail, the AI model the AI panel and chat start with, and the
 * folders on disk each one links. Names save on Enter or when the field is
 * left; a delete asks twice and leaves the project's pages and tasks in
 * place.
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
  const empty = createEmptyState({ text: EMPTY_TEXT });
  const announcer = document.createElement('p');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  const archivedList = createArchivedList({
    open: (project) => onSelect(project.id),
    restore: (project) => setArchived(project, false),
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

  /** A redraw waits while a field is being typed in or a button is down. */
  let renderLater = false;
  let pressing = false;
  /** The local server's models, for the AI model field. */
  let localModels: readonly string[] = [];
  const localLists = latestAnswer();
  /** Claude Code's models, for the AI model field too. */
  const claudeModels = claudeModelList(api, () => render());
  async function loadLocalModels(): Promise<void> {
    const asked = localLists.ask();
    try {
      const { models } = await api.call('ai.localServer');
      if (asked.stale()) return;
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
      // The picker's opener must stay: focus goes back to it on close.
      iconPicker.isOpen ||
      ((active instanceof HTMLInputElement ||
        active instanceof Picker ||
        active?.classList.contains('picker') === true) &&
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
  const suggestions = createIdentitySuggestions({
    api,
    changed: () => render(),
  });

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

  /** Saves a change to a project, then shows the host's answer. */
  function update(
    project: Project,
    fields: { name?: string; icon?: string; color?: LabelColor | null },
  ): void {
    run(
      api
        .call('projects.update', { id: project.id, ...fields })
        .then((updated) => {
          onProject(updated);
          render();
          // A redraw held for the focused colour picker still shows the
          // new look on the tile beside it.
          const tile = root.querySelector<HTMLElement>(
            `[data-focus-key="${CSS.escape(`${project.id}:icon`)}"]`,
          );
          if (tile) paintTile(tile, updated);
        }),
    );
  }

  /** Saves the name field if it differs from the stored name. */
  function commit(input: HTMLInputElement, project: Project): void {
    const value = input.value.trim();
    if (value === project.name) return;
    if (!value) {
      input.value = project.name;
      return;
    }
    update(project, { name: value });
  }

  function nameField(project: Project): HTMLInputElement {
    const input = document.createElement('input');
    input.className = 'field project-name';
    input.value = project.name;
    input.setAttribute('aria-label', 'Project name');
    input.dataset.focusKey = `${project.id}:name`;
    input.maxLength = 100;
    // Saved on blur and Enter, never on change: a redraw would lose it.
    input.addEventListener('blur', () => commit(input, project));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        commit(input, project);
      } else if (event.key === 'Escape') {
        input.value = project.name;
      }
    });
    return input;
  }

  /** The project the icon picker was opened for; a choice goes to it. */
  let pickingFor: string | undefined;
  const iconPicker = createIconPicker({
    parent: root,
    label: 'Project icon',
    pick: (icon) => {
      const project = projects().find((p) => p.id === pickingFor);
      if (project && project.icon !== icon) update(project, { icon });
    },
  });

  /** The project's tile as the rail shows it, which opens the icon picker. */
  function tileButton(project: Project): HTMLButtonElement {
    const tile = button('', (event) => {
      if (iconPicker.isOpen) return iconPicker.close(true);
      pickingFor = project.id;
      iconPicker.open(event.currentTarget as HTMLElement, project.icon);
    });
    paintTile(tile, project);
    tile.classList.add('project-tile');
    tile.dataset.focusKey = `${project.id}:icon`;
    tile.title = project.icon ? 'Change icon' : 'Choose an icon';
    tile.setAttribute('aria-label', `Icon for ${project.name}`);
    tile.setAttribute('aria-haspopup', 'dialog');
    tile.setAttribute('aria-expanded', 'false');
    return tile;
  }

  /** The tile's colour, with a visible label, on its own row. */
  function colorField(project: Project): HTMLElement {
    const color = createPicker({
      className: 'field project-color',
      choices: [
        {
          value: '',
          text: `From its name (${COLOR_NAMES[colorFromName(project.name)]})`,
        },
        ...LABEL_COLORS.map((value) => ({ value, text: COLOR_NAMES[value] })),
      ],
      value: project.color ?? '',
    });
    color.id = `project-color-${project.id}`;
    color.dataset.focusKey = `${project.id}:color`;
    color.addEventListener('change', () => {
      const value = LABEL_COLORS.find((c) => c === color.value) ?? null;
      if (value !== project.color) update(project, { color: value });
    });
    return el(
      'div',
      { className: 'project-row' },
      el('label', { htmlFor: color.id, textContent: 'Tile colour' }),
      color,
      el('span', {
        className: 'hint',
        textContent: 'Behind its icon or first letter in the project rail.',
      }),
    );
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
            suggestions.ask(latest.id);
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

  /**
   * Archives or restores `project`, then keeps the keyboard nearby: on the
   * next project in the list it left, else on what it became.
   */
  function setArchived(project: Project, archive: boolean): void {
    const from = archive ? projects() : archived();
    const at = from.findIndex((p) => p.id === project.id);
    const next = from[at + 1] ?? from[at - 1];
    run(
      onArchive(project, archive).then(() => {
        render();
        const key = next
          ? `${next.id}:${archive ? 'archive' : 'restore'}`
          : archive
            ? undefined
            : `${project.id}:name`;
        const target =
          key &&
          root.querySelector<HTMLElement>(
            `[data-focus-key="${CSS.escape(key)}"]`,
          );
        if (target) target.focus();
        else if (archive) nameInput.focus();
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
    const archive = button('Archive', () => setArchived(project, true), {
      title:
        'Take it out of the rail, lists, Home and search; its pages and tasks stay',
    });
    archive.setAttribute('aria-label', `Archive ${project.name}`);
    archive.dataset.focusKey = `${project.id}:archive`;
    head.append(tileButton(project), nameField(project), open, archive, del);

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
      claudeModels.models(),
    );
    const saveIdentity = (identityId: string | null) => {
      const work = api
        .call('projects.update', { id: project.id, identityId })
        .then(onProject);
      run(work);
      return work;
    };
    const identity = projectIdentityField(project, saveIdentity);
    const suggestion = suggestions.element(project, saveIdentity);
    li.append(head, colorField(project), ai, identity);
    if (suggestion) li.append(suggestion);
    li.append(folders, add);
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
    empty.say(
      archived().length === 0
        ? EMPTY_TEXT
        : 'Every project is archived. Name a new one above, or restore one below.',
    );
    archivedList.render(archived());
    // The last project went: keep the keyboard in the view.
    if (all.length === 0 && wasInList) nameInput.focus();
    if (focus) {
      root
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focus)}"]`)
        ?.focus();
    }
  }

  return {
    show(id, on: 'name' | 'identity' = 'name') {
      root.hidden = false;
      render();
      void loadLocalModels();
      claudeModels.load();
      const field =
        id &&
        root.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(`${id}:${on}`)}"]`,
        );
      if (field) {
        field.focus();
        field.scrollIntoView({ block: 'center' });
      } else if (projects().length === 0) nameInput.focus();
      else heading.focus();
    },
    hide() {
      root.hidden = true;
      iconPicker.close(false);
      // Drop a model list still on its way.
      localLists.drop();
      claudeModels.drop();
    },
    get visible() {
      return !root.hidden;
    },
    render,
  };
}
