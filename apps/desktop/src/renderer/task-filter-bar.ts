import { DUE_FILTERS, PRIORITY_FILTERS } from '@ariadne/contracts';
import {
  fieldFilterOptions,
  fieldKey,
  fieldsInScope,
} from './custom-fields/field-filters.ts';
import { sprintFilterOptions } from './sprints/sprint-text.ts';
import {
  DUE_FILTER_LABELS,
  fillSelect,
  GROUP_LABELS,
  isFiltered,
  PRIORITY_FILTER_LABELS,
  SORT_LABELS,
  sortLabel,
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
import { el, option } from './dom.ts';

export interface TaskFilterBar {
  readonly element: HTMLElement;
  /** Shows the filters in use, and drops one whose label or epic is gone. */
  render(): void;
}

/**
 * Filters and order, shared by the list, the board and the table: priority,
 * due date, label, epic and sprint, the sort, how the board groups, and `extra`
 * (the table's column menu).
 */
export function createTaskFilterBar(
  context: TasksContext,
  extra: HTMLElement,
): TaskFilterBar {
  const filterBar = el('div', { className: 'task-filters' });
  filterBar.setAttribute('role', 'group');
  filterBar.setAttribute('aria-label', 'Filter and sort');
  const priorityFilter = fillSelect(
    el('select'),
    PRIORITY_FILTERS,
    PRIORITY_FILTER_LABELS,
  );
  priorityFilter.setAttribute('aria-label', 'Filter by priority');
  const dueFilter = fillSelect(el('select'), DUE_FILTERS, DUE_FILTER_LABELS);
  dueFilter.setAttribute('aria-label', 'Filter by due date');
  const labelFilter = el('select');
  labelFilter.setAttribute('aria-label', 'Filter by label');
  const epicFilter = el('select');
  epicFilter.setAttribute('aria-label', 'Filter by epic');
  const sprintFilter = el('select');
  sprintFilter.setAttribute('aria-label', 'Filter by sprint');
  const fieldFilter = el('select');
  fieldFilter.setAttribute('aria-label', 'Filter by custom field');
  const groupSelect = fillSelect(el('select'), TASK_GROUPS, GROUP_LABELS);
  groupSelect.setAttribute('aria-label', 'Group the board');
  const sortSelect = el('select');
  sortSelect.setAttribute('aria-label', 'Sort by');
  const clearFilters = el('button', {
    type: 'button',
    className: 'clear-filters',
    textContent: 'Clear filters',
  });
  const filterSummary = el('span', { className: 'filter-summary' });
  filterSummary.setAttribute('aria-live', 'polite');
  filterBar.append(
    priorityFilter,
    dueFilter,
    labelFilter,
    epicFilter,
    sprintFilter,
    fieldFilter,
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
  sprintFilter.addEventListener('change', () =>
    onFilter({ sprint: sprintFilter.value }),
  );
  fieldFilter.addEventListener('change', () =>
    onFilter({ field: fieldFilter.value }),
  );
  sortSelect.addEventListener('change', () =>
    onFilter({ sort: sortSelect.value as TaskFilters['sort'] }),
  );
  groupSelect.addEventListener('change', () =>
    onFilter({ group: groupSelect.value as TaskFilters['group'] }),
  );
  clearFilters.addEventListener('click', () => {
    onFilter({
      priority: 'any',
      due: 'any',
      label: 'any',
      epic: 'any',
      sprint: 'any',
      field: 'any',
    });
    priorityFilter.focus();
  });

  /** Replaces a menu's options with `options`, as value and text. */
  function fillOptions(
    select: HTMLSelectElement,
    options: readonly [string, string][],
  ): void {
    select.replaceChildren(
      ...options.map(([value, text]) => option(text, value)),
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
    renderSprintFilter();
    renderFieldControls();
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

  function renderSprintFilter(): void {
    const { sprint } = context.filters;
    let options = sprintFilterOptions(context.sprints);
    if (!options.some(([value]) => value === sprint)) {
      if (context.tasksLoaded) {
        // The sprint is gone or closed; so is its filter.
        context.filters = { ...context.filters, sprint: 'any' };
        saveFilters(context);
      } else options = [...options, [sprint, 'Sprint']];
    }
    fillOptions(sprintFilter, options);
    sprintFilter.value = context.filters.sprint;
  }

  /**
   * The custom field filter and the sorts by custom fields, for the fields
   * of the project shown. A filter or sort whose field is gone goes too.
   */
  function renderFieldControls(): void {
    const fields = fieldsInScope(context.fields, context.project);
    const { field, sort } = context.filters;
    const filters = fieldFilterOptions(fields);
    const sorts: [string, string][] = [
      ...TASK_SORTS.map((value): [string, string] => [
        value,
        SORT_LABELS[value],
      ]),
      ...fields.map((f): [string, string] => [fieldKey(f.id), f.name]),
    ];
    const lostFilter = !filters.some(([value]) => value === field);
    const lostSort = !sorts.some(([value]) => value === sort);
    if (context.tasksLoaded && (lostFilter || lostSort)) {
      context.filters = {
        ...context.filters,
        ...(lostFilter ? { field: 'any' } : {}),
        ...(lostSort ? { sort: 'manual' } : {}),
      };
      saveFilters(context);
    } else {
      // Until the fields load, keep a stored one so it survives.
      if (lostFilter) filters.push([field, 'Custom field']);
      if (lostSort) sorts.push([sort, sortLabel(sort, context.fields)]);
    }
    fillOptions(fieldFilter, filters);
    fieldFilter.value = context.filters.field;
    fieldFilter.hidden = filters.length === 1;
    fillOptions(sortSelect, sorts);
    sortSelect.value = context.filters.sort;
  }

  return { element: filterBar, render };
}
