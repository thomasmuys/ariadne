import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el, keepingFocus } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import type { ShowNotice } from '../notice.ts';
import { createPicker } from '../picker/picker.ts';
import type {
  SettingsContext,
  SettingsSection,
} from '../settings/settings-section.ts';
import type {
  ProjectSettingsContext,
  ProjectSettingsGroup,
  ProjectSettingsPart,
} from './group.ts';
import { PROJECT_SETTINGS_GROUPS } from './groups.ts';

/** What Settings › Projects needs from the window's projects. */
export interface ProjectSettingsLink {
  readonly api: Pick<AriadneBridge, 'call' | 'pickFolders'>;
  /** Each project's instructions and its repositories' own files. */
  readonly instructions: {
    readonly follower: ProjectSettingsContext['instructions'];
    readonly repositories: ProjectSettingsContext['repositories'];
  };
  /** Each project's memory. */
  readonly memory: ProjectSettingsContext['memory'];
  /** Each project's shared folder. */
  readonly shared: ProjectSettingsContext['shared'];
  /** Repositories being cloned, and **Add repository…**. */
  readonly clones: ProjectSettingsContext['clones'];
  /** The projects in use, as last loaded. */
  projects(): readonly Project[];
  /** The archived projects, as last loaded. */
  archived(): readonly Project[];
  /** Whether the projects were loaded once. */
  loaded(): boolean;
  /** The project chosen in the window, if any. */
  chosen(): string | undefined;
  /** Shows a project the host answered with, in every view of the window. */
  take(project: Project): void;
  /** Archives or restores a project, with Undo; settles once saved. */
  setArchived(project: Project, archived: boolean): Promise<void>;
  /** Tells the window project `id` was deleted. */
  deleted(id: string): void;
  /** Shows the Projects view, where projects are created. */
  openProjects(): void;
  /** Opens Settings on a section, as `section#anchor`. */
  openSettings(target: string): void;
  showNotice: ShowNotice;
  onError(error: unknown): void;
}

/** The setting `open` puts the keyboard on. */
export type ProjectSettingsField =
  'name' | 'folders' | 'identity' | 'repositories' | 'shared';

const FIELD_ANCHORS: Readonly<Record<ProjectSettingsField, string>> = {
  name: 'project-settings-name',
  folders: 'project-settings-link-folder',
  identity: 'project-settings-identity',
  repositories: 'project-settings-repository-instructions',
  shared: 'project-settings-shared-files',
};

export interface ProjectSettings {
  readonly section: SettingsSection;
  /**
   * Opens Settings › Projects on project `id` (the window's chosen one when
   * left out), with the keyboard on `field` when given.
   */
  open(id?: string, field?: ProjectSettingsField): void;
  /** Draws the projects again, after they changed. */
  render(): void;
}

/** The project the section shows: the one asked for, else the first in use. */
export function shownProject(
  projects: readonly Project[],
  archived: readonly Project[],
  wanted: (string | undefined)[],
): Project | undefined {
  const all = [...projects, ...archived];
  for (const id of wanted) {
    const found = id === undefined ? undefined : all.find((p) => p.id === id);
    if (found) return found;
  }
  return projects[0] ?? archived[0];
}

/** The project picker's choices: those in use, then archived ones, marked. */
export function projectChoices(
  projects: readonly Project[],
  archived: readonly Project[],
): { value: string; text: string }[] {
  return [
    ...projects.map((p) => ({ value: p.id, text: p.name })),
    ...archived.map((p) => ({ value: p.id, text: `${p.name} (archived)` })),
  ];
}

/**
 * Settings › Projects: every setting of a project in one place, with a
 * picker of the project at the top and a group per feature below it
 * (`groups.ts`). Edit project, the rail's menu and Project settings in
 * Ctrl+K open it on a project.
 */
export function createProjectSettings(
  link: ProjectSettingsLink,
): ProjectSettings {
  /** The project shown, as last picked or opened. */
  let pickedId: string | undefined;
  /** The window's chosen project when the section last looked. */
  let windowChoice: string | undefined;
  let draw: () => void = () => {};
  let openWith: (id: string | undefined) => void = () => {};

  const section: SettingsSection = {
    id: 'projects',
    label: 'Projects',
    group: 'General',
    description:
      'Each project’s name, description, tile, folders, repository instructions, memory, AI model, identity and cloud runs. Create projects in the project rail’s +.',
    keywords: ['project', 'edit project', 'rename', 'folders', 'archive'],
    settings: [
      {
        label: 'Project',
        help: 'The project whose settings show below.',
        keywords: ['choose', 'switch'],
        anchor: 'project-settings-project',
      },
      ...PROJECT_SETTINGS_GROUPS.flatMap((group) => group.settings),
    ],
    mount(root, context) {
      const view = mountSection(root, context, link, {
        picked: () => pickedId,
        pick: (id) => (pickedId = id),
      });
      draw = view.draw;
      openWith = (id) => {
        pickedId = id ?? link.chosen() ?? pickedId;
        windowChoice = link.chosen();
        view.draw();
      };
      return {
        show() {
          // Follow the project the window works in, once it changed.
          if (link.chosen() !== windowChoice) {
            windowChoice = link.chosen();
            pickedId = windowChoice ?? pickedId;
          }
          view.show();
        },
        hide: view.hide,
        setConnected: view.setConnected,
      };
    },
  };

  return {
    section,
    open(id, field) {
      openWith(id);
      link.openSettings(
        field ? `projects#${FIELD_ANCHORS[field]}` : 'projects',
      );
    },
    render: () => draw(),
  };
}

/** The section's pane: the picker, its states and the chosen project's groups. */
function mountSection(
  root: HTMLElement,
  context: SettingsContext,
  link: ProjectSettingsLink,
  picked: { picked(): string | undefined; pick(id: string): void },
) {
  const picker = createPicker({ className: 'field project-settings-picker' });
  picker.id = 'project-settings-project';
  picker.addEventListener('change', () => {
    // A popover open for the last project (the icon picker) closes first.
    for (const each of drawn) each.part.hide?.();
    picked.pick(picker.value);
    redraw(true);
    for (const each of drawn) each.part.show?.();
  });
  const pickerRow = el(
    'div',
    { className: 'settings-field' },
    el('label', { htmlFor: picker.id, textContent: 'Project' }),
    picker,
  );
  const status = el('p', { className: 'settings-status', hidden: true });
  status.setAttribute('role', 'status');
  const empty = createEmptyState({
    text: 'No projects yet. A project groups the pages, tasks and agent runs of one goal.',
    action: { label: 'Create a project', run: link.openProjects },
    hidden: true,
  });
  const groups = el('div', { className: 'project-settings-groups' });
  const layer = el('div');
  root.append(pickerRow, status, empty.element, groups);

  const groupContext: ProjectSettingsContext = {
    api: link.api,
    instructions: link.instructions.follower,
    memory: link.memory,
    shared: link.shared,
    clones: link.clones,
    repositories: link.instructions.repositories,
    save: (id, changes) =>
      link.api.call('projects.update', { id, ...changes }).then((saved) => {
        link.take(saved);
        return saved;
      }),
    take: link.take,
    setArchived: link.setArchived,
    deleted: (id) => {
      link.deleted(id);
      // The pane shows another project now: the keyboard goes to its picker.
      picker.focus();
    },
    showNotice: link.showNotice,
    onError: link.onError,
    redraw: () => redraw(true),
    layer,
    focus: (key) =>
      groups
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
        ?.focus(),
  };
  const drawn = PROJECT_SETTINGS_GROUPS.map((group) =>
    drawGroup(group, groupContext),
  );
  groups.append(...drawn.map((each) => each.element), layer);

  let connected = context.connected();
  const state = drawnState();
  /** Something only a group knows changed (a model list came): draw it. */
  let stale = true;
  const held = holdRedraws(groups, () => redraw(false));
  /** A popover open in the pane (the icon picker) holds redraws too. */
  const busy = () =>
    held() || layer.querySelector(':scope > :not([hidden])') !== null;

  /** Draws what changed; `fresh` draws the groups even if nothing seems to. */
  function redraw(fresh: boolean): void {
    const projects = link.projects();
    const archived = link.archived();
    const project = shownProject(projects, archived, [picked.picked()]);
    const choices = projectChoices(projects, archived);
    if (!picker.open) {
      picker.setChoices(choices);
      if (project) picker.value = project.id;
    }
    const loading = !link.loaded();
    status.hidden = !loading && connected;
    status.textContent = loading
      ? 'Loading projects…'
      : connected
        ? ''
        : 'Ariadne’s background service isn’t connected. Projects can be changed again once it is back.';
    empty.show(!loading && choices.length === 0);
    pickerRow.hidden = choices.length === 0;
    groups.hidden = project === undefined;
    groups.inert = !connected;
    if (fresh) stale = true;
    if (!project || busy()) return;
    if (!state.changed({ project, connected }) && !stale) return;
    stale = false;
    keepingFocus(groups, () => {
      for (const each of drawn) each.draw(project);
    });
  }

  return {
    draw: () => redraw(false),
    show() {
      for (const each of drawn) each.part.show?.();
      redraw(true);
    },
    hide() {
      for (const each of drawn) each.part.hide?.();
    },
    setConnected(live: boolean) {
      connected = live;
      redraw(false);
    },
  };
}

/** A group's element, its heading and the fields its part draws. */
function drawGroup(
  group: ProjectSettingsGroup,
  context: ProjectSettingsContext,
): {
  element: HTMLElement;
  part: ProjectSettingsPart;
  draw(project: Project): void;
} {
  const part = group.mount(context);
  const title = el('h3', {
    className: 'settings-subhead',
    id: `project-settings-${group.id}-title`,
    textContent: group.title,
  });
  const body = el('div', { className: 'settings-fields' });
  const element = el(
    'section',
    { className: 'project-settings-group', id: `project-settings-${group.id}` },
    title,
    body,
  );
  element.setAttribute('aria-labelledby', title.id);
  return {
    element,
    part,
    draw: (project) => body.replaceChildren(...part.draw(project)),
  };
}
