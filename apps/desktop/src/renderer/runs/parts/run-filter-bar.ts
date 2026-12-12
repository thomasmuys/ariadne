import {
  RunHarness,
  RunState,
  type ConnectionId,
  type Project,
} from '@ariadne/contracts';
import { projectLabel } from '../../archived-projects.ts';
import { addedConnections, nameOf } from '../../connection-names.ts';
import { el } from '../../dom.ts';
import { isMac } from '../../shell.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { createTaskFilterMenu } from '../../tasks/task-filter-menu.ts';
import {
  inUse,
  readRunQuery,
  RUN_STATE_LABELS,
  RUN_WHEN_LABELS,
  RunWhen,
  saveRunQuery,
  type RunFilterKey,
  type RunListFilters,
  type RunListQuery,
} from '../state/run-filters.ts';

export interface RunFilterBar {
  /** The search box, the Filter button with its popover, chips and Clear. */
  readonly element: HTMLElement;
  /** What the list shows now: the filters and the words typed. */
  readonly query: RunListQuery;
  /** Draws the choices and chips again: projects or agents changed. */
  render(): void;
  /** Puts the keyboard in the search box, its words selected. */
  focus(): void;
  /** Turns every filter off and empties the search box. */
  clear(): void;
}

interface RunFilterBarOptions {
  projects: () => readonly Project[];
  archivedProjects: () => readonly Project[];
  /** The project the sidebar shows, or undefined for all of them. */
  selectedProject: () => string | undefined;
  /** The filters or the words changed: the list draws again. */
  changed(): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

/**
 * Above the runs list: a box that finds runs by words in their prompts and
 * messages, and the Filter button for project, agent, state and when they
 * started, with a chip per filter in use. Both are kept for the next launch.
 */
export function createRunFilterBar({
  projects,
  archivedProjects,
  selectedProject,
  changed,
  storage = localStorage,
}: RunFilterBarOptions): RunFilterBar {
  let query = readRunQuery(storage);
  const search = el('input', {
    type: 'search',
    className: 'field small runs-find',
    placeholder: 'Find runs',
    value: query.words,
  });
  search.setAttribute(
    'aria-label',
    'Find runs by words in their prompts and messages',
  );
  search.title = `Find runs (${isMac() ? '⌘F' : 'Ctrl+F'})`;
  const pickers = createPickers();
  const filterMenu = createTaskFilterMenu<RunFilterKey, RunListFilters>(
    [
      {
        key: 'project',
        name: 'Project',
        picker: pickers.project,
        named: false,
      },
      { key: 'agent', name: 'Agent', picker: pickers.agent, named: false },
      { key: 'state', name: 'State', picker: pickers.state, named: false },
      { key: 'when', name: 'When', picker: pickers.when, named: false },
    ],
    (next) => setFilters(next),
    { panelId: 'runs-filter-panel' },
  );
  const element = el(
    'div',
    { className: 'runs-filters' },
    search,
    filterMenu.element,
  );

  function save(next: RunListQuery): void {
    query = next;
    saveRunQuery(storage, query);
    render();
    changed();
  }

  function setFilters(next: Partial<RunListFilters>): void {
    save({ ...query, filters: { ...query.filters, ...next } });
  }

  for (const [key, picker] of Object.entries(pickers) as [
    RunFilterKey,
    Picker,
  ][])
    picker.addEventListener('change', () =>
      setFilters({ [key]: picker.value }),
    );
  search.addEventListener('input', () =>
    save({ ...query, words: search.value }),
  );

  function render(): void {
    const { filters } = query;
    fillChoices(pickers, filters, { projects, archivedProjects });
    // The sidebar's project already narrows the list.
    pickers.project.hidden = selectedProject() !== undefined;
    filterMenu.render(inUse(filters, selectedProject()));
  }

  render();
  return {
    element,
    get query() {
      return query;
    },
    render,
    focus() {
      search.focus();
      search.select();
    },
    clear() {
      search.value = '';
      save({
        words: '',
        filters: { project: 'any', agent: 'any', state: 'any', when: 'any' },
      });
    },
  };
}

/** The four filter menus; state and when have fixed choices. */
function createPickers(): Record<RunFilterKey, Picker> {
  const menu = (label: string) => {
    const picker = createPicker({ className: 'field small' });
    picker.setAttribute('aria-label', label);
    return picker;
  };
  const pickers: Record<RunFilterKey, Picker> = {
    project: menu('Filter by project'),
    agent: menu('Filter by agent'),
    state: menu('Filter by state'),
    when: menu('Filter by when they started'),
  };
  pickers.state.setChoices([
    { value: 'any', text: 'Any state' },
    ...RunState.options.map((state) => ({
      value: state,
      text: RUN_STATE_LABELS[state],
    })),
  ]);
  pickers.when.setChoices([
    { value: 'any', text: 'Any time' },
    ...RunWhen.options.map((when) => ({
      value: when,
      text: RUN_WHEN_LABELS[when],
    })),
  ]);
  return pickers;
}

/**
 * The project and agent menus' choices as they are now, and every menu set
 * to its filter. A filter whose project or agent this window doesn't list
 * (archived since, not loaded yet) stays, under a name of its own.
 */
function fillChoices(
  pickers: Record<RunFilterKey, Picker>,
  filters: RunListFilters,
  lists: Pick<RunFilterBarOptions, 'projects' | 'archivedProjects'>,
): void {
  const { project, agent } = filters;
  const inRail = lists
    .projects()
    .map((p) => ({ value: p.id, text: projectLabel(p) }));
  const archived = lists.archivedProjects().find((p) => p.id === project);
  const listed =
    project === 'any' ||
    project === 'none' ||
    inRail.some((choice) => choice.value === project);
  pickers.project.setChoices([
    { value: 'any', text: 'Any project' },
    { value: 'none', text: 'No project' },
    ...inRail,
    ...(listed
      ? []
      : [
          {
            value: project,
            text: archived ? projectLabel(archived) : 'Project',
          },
        ]),
  ]);
  const agents: string[] = [
    ...RunHarness.options,
    ...addedConnections().map((connection) => connection.id),
  ];
  if (agent !== 'any' && !agents.includes(agent)) agents.push(agent);
  pickers.agent.setChoices([
    { value: 'any', text: 'Any agent' },
    ...agents.map((id) => ({ value: id, text: nameOf(id as ConnectionId) })),
  ]);
  for (const key of Object.keys(pickers) as RunFilterKey[])
    pickers[key].value = filters[key];
}
