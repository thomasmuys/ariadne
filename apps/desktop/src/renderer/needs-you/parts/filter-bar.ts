import {
  NEEDS_YOU_KINDS,
  RUN_HARNESSES,
  isArchived,
  RunHarness,
  type Project,
} from '@ariadne/contracts';
import { projectLabel } from '../../archived-projects.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { createTaskFilterMenu } from '../../tasks/task-filter-menu.ts';
import {
  NO_FILTERS,
  readFilters,
  saveFilters,
  type NeedsYouFilterKey,
  type NeedsYouFilters,
} from '../state/filters.ts';
import { KIND_NAMES } from '../state/rows.ts';

export interface FilterBar {
  /** The Filter button with its popover, the chips and Clear. */
  readonly element: HTMLElement;
  readonly filters: NeedsYouFilters;
  /** Draws the project choices again: projects changed. */
  render(): void;
  /** Turns every filter off. */
  clear(): void;
}

export interface FilterBarOptions {
  /** The projects in the rail, then archived ones. */
  projects(): readonly Project[];
  /** The filters changed: the list draws again. */
  changed(): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

/**
 * Needs you's Filter button: by project, kind and agent, with a chip per
 * filter in use and Clear, as Agent runs filters. Kept for the next launch.
 */
export function createFilterBar({
  projects,
  changed,
  storage = localStorage,
}: FilterBarOptions): FilterBar {
  let filters = readFilters(storage);
  const pickers = createPickers();
  const menu = createTaskFilterMenu<NeedsYouFilterKey, NeedsYouFilters>(
    [
      {
        key: 'project',
        name: 'Project',
        picker: pickers.project,
        named: false,
      },
      { key: 'kind', name: 'Kind', picker: pickers.kind, named: false },
      { key: 'agent', name: 'Agent', picker: pickers.agent, named: false },
    ],
    (next) => set({ ...filters, ...next }),
    { panelId: 'needs-you-filter-panel' },
  );

  function set(next: NeedsYouFilters): void {
    filters = next;
    saveFilters(storage, filters);
    render();
    changed();
  }

  for (const [key, picker] of Object.entries(pickers) as [
    NeedsYouFilterKey,
    Picker,
  ][])
    picker.addEventListener('change', () =>
      set({ ...filters, [key]: picker.value }),
    );

  function render(): void {
    // An open menu keeps its choices until it closes.
    if (!pickers.project.open)
      fillProjects(pickers.project, filters.project, projects());
    for (const key of Object.keys(pickers) as NeedsYouFilterKey[])
      pickers[key].value = filters[key];
    menu.render(filters);
  }

  render();
  return {
    element: menu.element,
    get filters() {
      return filters;
    },
    render,
    clear: () => set({ ...NO_FILTERS }),
  };
}

/** The three filter menus; kind and agent have fixed choices. */
function createPickers(): Record<NeedsYouFilterKey, Picker> {
  const menu = (label: string) => {
    const picker = createPicker({ className: 'field small' });
    picker.setAttribute('aria-label', label);
    return picker;
  };
  const pickers: Record<NeedsYouFilterKey, Picker> = {
    project: menu('Filter by project'),
    kind: menu('Filter by kind'),
    agent: menu('Filter by agent'),
  };
  pickers.kind.setChoices([
    { value: 'any', text: 'Any kind' },
    ...NEEDS_YOU_KINDS.map((kind) => ({ value: kind, text: KIND_NAMES[kind] })),
  ]);
  pickers.agent.setChoices([
    { value: 'any', text: 'Any agent' },
    ...RunHarness.options.map((harness) => ({
      value: harness,
      text: RUN_HARNESSES[harness].name,
    })),
  ]);
  return pickers;
}

/**
 * The project menu's choices: any, none, then each project in the rail. A
 * filter on an archived project stays under its name, and one on a project
 * this window doesn't know (removed since) as `Project`.
 */
function fillProjects(
  picker: Picker,
  chosen: string,
  projects: readonly Project[],
): void {
  const listed =
    chosen === 'any' ||
    chosen === 'none' ||
    projects.some((project) => project.id === chosen);
  picker.setChoices([
    { value: 'any', text: 'Any project' },
    { value: 'none', text: 'No project' },
    ...projects
      .filter((project) => !isArchived(project) || project.id === chosen)
      .map((project) => ({ value: project.id, text: projectLabel(project) })),
    ...(listed ? [] : [{ value: chosen, text: 'Project' }]),
  ]);
}
