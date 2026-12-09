import { DUE_FILTERS, PRIORITY_FILTERS } from '@ariadne/contracts';
import {
  DUE_FILTER_LABELS,
  fillSelect,
  GROUP_LABELS,
  isFiltered,
  PRIORITY_FILTER_LABELS,
  SORT_LABELS,
  TASK_GROUPS,
  TASK_SORTS,
  type TaskFilters,
} from './task-fields.ts';
import {
  saveFilters,
  scoped,
  visible,
  type TasksContext,
} from './tasks-context.ts';

export interface TaskFilterBar {
  readonly element: HTMLElement;
  /** Shows the filters in use, and drops one whose label or epic is gone. */
  render(): void;
}

/**
 * Filters and order, shared by the list, the board and the table: priority,
 * due date, label and epic, the sort, how the board groups, and `extra`
 * (the table's column menu).
 */
export function createTaskFilterBar(
  context: TasksContext,
  extra: HTMLElement,
): TaskFilterBar {
  const filterBar = document.createElement('div');
  filterBar.className = 'task-filters';
  filterBar.setAttribute('role', 'group');
  filterBar.setAttribute('aria-label', 'Filter and sort');
  const priorityFilter = fillSelect(
    document.createElement('select'),
    PRIORITY_FILTERS,
    PRIORITY_FILTER_LABELS,
  );
  priorityFilter.setAttribute('aria-label', 'Filter by priority');
  const dueFilter = fillSelect(
    document.createElement('select'),
    DUE_FILTERS,
    DUE_FILTER_LABELS,
  );
  dueFilter.setAttribute('aria-label', 'Filter by due date');
  const labelFilter = document.createElement('select');
  labelFilter.setAttribute('aria-label', 'Filter by label');
  const epicFilter = document.createElement('select');
  epicFilter.setAttribute('aria-label', 'Filter by epic');
  const groupSelect = fillSelect(
    document.createElement('select'),
    TASK_GROUPS,
    GROUP_LABELS,
  );
  groupSelect.setAttribute('aria-label', 'Group the board');
  const sortSelect = fillSelect(
    document.createElement('select'),
    TASK_SORTS,
    SORT_LABELS,
  );
  sortSelect.setAttribute('aria-label', 'Sort by');
  const clearFilters = document.createElement('button');
  clearFilters.type = 'button';
  clearFilters.className = 'clear-filters';
  clearFilters.textContent = 'Clear filters';
  const filterSummary = document.createElement('span');
  filterSummary.className = 'filter-summary';
  filterSummary.setAttribute('aria-live', 'polite');
  filterBar.append(
    priorityFilter,
    dueFilter,
    labelFilter,
    epicFilter,
    sortSelect,
    groupSelect,
    extra,
    clearFilters,
    filterSummary,
  );

  const onFilter = (change: Partial<TaskFilters>) => {
    context.filters = { ...context.filters, ...change };
    context.pinned.clear();
    saveFilters(context);
    context.render();
  };
  priorityFilter.addEventListener('change', () =>
    onFilter({ priority: priorityFilter.value as TaskFilters['priority'] }),
  );
  dueFilter.addEventListener('change', () =>
    onFilter({ due: dueFilter.value as TaskFilters['due'] }),
  );
  labelFilter.addEventListener('change', () =>
    onFilter({ label: labelFilter.value }),
  );
  epicFilter.addEventListener('change', () =>
    onFilter({ epic: epicFilter.value }),
  );
  sortSelect.addEventListener('change', () =>
    onFilter({ sort: sortSelect.value as TaskFilters['sort'] }),
  );
  groupSelect.addEventListener('change', () =>
    onFilter({ group: groupSelect.value as TaskFilters['group'] }),
  );
  clearFilters.addEventListener('click', () => {
    onFilter({ priority: 'any', due: 'any', label: 'any', epic: 'any' });
    priorityFilter.focus();
  });

  /** Replaces a menu's options with `options`, as value and text. */
  function fillOptions(
    select: HTMLSelectElement,
    options: readonly [string, string][],
  ): void {
    select.replaceChildren(
      ...options.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        return option;
      }),
    );
  }

  function render(): void {
    const { labels, tasks, layout } = context;
    if (
      context.labelsLoaded &&
      context.filters.label !== 'any' &&
      context.filters.label !== 'none' &&
      !labels.some((label) => label.id === context.filters.label)
    ) {
      // The label is gone; so is its filter.
      context.filters = { ...context.filters, label: 'any' };
      saveFilters(context);
    }
    priorityFilter.value = context.filters.priority;
    dueFilter.value = context.filters.due;
    sortSelect.value = context.filters.sort;
    const options: [string, string][] = [
      ['any', 'Any label'],
      ['none', 'No labels'],
      ...labels.map((label): [string, string] => [label.id, label.name]),
    ];
    // Until the labels load, keep a stored label so the filter survives.
    if (!options.some(([value]) => value === context.filters.label)) {
      options.push([context.filters.label, 'Label']);
    }
    fillOptions(labelFilter, options);
    labelFilter.value = context.filters.label;
    if (
      context.tasksLoaded &&
      context.filters.epic !== 'any' &&
      context.filters.epic !== 'none' &&
      !tasks.some((t) => t.id === context.filters.epic && t.kind === 'epic')
    ) {
      // The epic is gone, or no longer one; so is its filter.
      context.filters = { ...context.filters, epic: 'any' };
      saveFilters(context);
    }
    const epics: [string, string][] = [
      ['any', 'Any epic'],
      ['none', 'No epic'],
      ...scoped(context)
        .filter((t) => t.kind === 'epic')
        .map((t): [string, string] => [
          t.id,
          `${t.key} ${t.title || 'Untitled'}`,
        ]),
    ];
    if (!epics.some(([value]) => value === context.filters.epic)) {
      epics.push([context.filters.epic, 'Epic']);
    }
    fillOptions(epicFilter, epics);
    epicFilter.value = context.filters.epic;
    groupSelect.value = context.filters.group;
    groupSelect.hidden = layout !== 'board';
    // The table sorts by its headers instead.
    sortSelect.hidden = layout === 'table';
    clearFilters.hidden = !isFiltered(context.filters);
    const shown = visible(context).length;
    filterSummary.textContent = isFiltered(context.filters)
      ? `Showing ${shown} of ${tasks.length} tasks`
      : '';
  }

  return { element: filterBar, render };
}
