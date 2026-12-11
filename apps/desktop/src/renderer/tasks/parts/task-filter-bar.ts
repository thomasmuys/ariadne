import { DUE_FILTERS, PRIORITY_FILTERS } from '@ariadne/contracts';
import {
  fieldFilterOptions,
  fieldKey,
  fieldsInScope,
} from '../../custom-fields/field-filters.ts';
import { sprintFilterOptions } from '../../sprints/sprint-text.ts';
import {
  DUE_FILTER_LABELS,
  GROUP_LABELS,
  isFiltered,
  PRIORITY_FILTER_LABELS,
  SORT_LABELS,
  sortLabel,
  TASK_GROUPS,
  TASK_SORTS,
  type TaskFilters,
} from '../task-fields.ts';
import {
  saveFilters,
  scoped,
  visible,
  type TasksContext,
} from '../tasks-context.ts';
import { el } from '../../dom.ts';
import { labelled, type PickerChoice } from '../../picker/choices.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { createTaskFilterMenu } from '../task-filter-menu.ts';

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
  /** A filter or order menu, named `label` for screen readers. */
  const menu = (label: string, choices: readonly PickerChoice[] = []) => {
    const picker = createPicker({ className: 'field small', choices });
    picker.setAttribute('aria-label', label);
    return picker;
  };
  const priorityFilter = menu(
    'Filter by priority',
    labelled(PRIORITY_FILTERS, PRIORITY_FILTER_LABELS),
  );
  const dueFilter = menu(
    'Filter by due date',
    labelled(DUE_FILTERS, DUE_FILTER_LABELS),
  );
  const labelFilter = menu('Filter by label');
  const epicFilter = menu('Filter by epic');
  const sprintFilter = menu('Filter by sprint');
  const fieldFilter = menu('Filter by custom field');
  const groupSelect = menu(
    'Group the board',
    labelled(TASK_GROUPS, GROUP_LABELS),
  );
  const sortSelect = menu('Sort by');
  const onFilter = (change: Partial<TaskFilters>) => {
    context.filters = { ...context.filters, ...change };
    context.pinned.clear();
    context.remember();
    context.render();
  };
  const filterMenu = createTaskFilterMenu(
    [
      {
        key: 'priority',
        name: 'Priority',
        picker: priorityFilter,
        named: true,
      },
      { key: 'due', name: 'Due date', picker: dueFilter, named: false },
      { key: 'label', name: 'Label', picker: labelFilter, named: true },
      { key: 'epic', name: 'Epic', picker: epicFilter, named: true },
      { key: 'sprint', name: 'Sprint', picker: sprintFilter, named: true },
      { key: 'field', name: 'Custom field', picker: fieldFilter, named: false },
    ],
    onFilter,
  );
  const filterSummary = el('span', { className: 'filter-summary' });
  filterSummary.setAttribute('aria-live', 'polite');
  const order = el(
    'div',
    { className: 'task-order' },
    sortSelect,
    groupSelect,
    extra,
  );
  filterBar.append(filterMenu.element, filterSummary, order);

  const pickers: [Picker, keyof TaskFilters][] = [
    [priorityFilter, 'priority'],
    [dueFilter, 'due'],
    [labelFilter, 'label'],
    [epicFilter, 'epic'],
    [sprintFilter, 'sprint'],
    [fieldFilter, 'field'],
    [sortSelect, 'sort'],
    [groupSelect, 'group'],
  ];
  for (const [picker, key] of pickers) {
    picker.addEventListener('change', () => onFilter({ [key]: picker.value }));
  }

  /** Replaces a menu's choices with `options`, as value and text. */
  function fillOptions(
    picker: Picker,
    options: readonly [string, string][],
  ): void {
    picker.setChoices(options.map(([value, text]) => ({ value, text })));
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
    filterMenu.render(context.filters);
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
