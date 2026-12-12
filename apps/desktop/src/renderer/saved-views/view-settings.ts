import type {
  SavedView,
  SavedViewSettings,
  TasksLayout,
} from '@ariadne/contracts';
import { storedLayout } from '../tasks/task-layout-switch.ts';
import {
  FILTERS_KEY,
  filtersFrom,
  storedFilters,
  type TaskFilters,
} from '../tasks/task-fields.ts';
import {
  storedTable,
  TABLE_KEY,
  tableSettingsFrom,
  type TableSettings,
} from '../tasks/task-table.ts';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';

/** What a task view shows: its layout, filters and order, and columns. */
export interface ViewSettings {
  layout: TasksLayout;
  filters: TaskFilters;
  table: TableSettings;
}

/** Which saved view each project showed last, by `scopeKey`. */
export const SHOWN_VIEWS_KEY = 'ariadne.tasks.savedViews';

/** The key a project's choices are kept under; `*` for all tasks. */
export const scopeKey = (project: string | undefined) => project ?? '*';

/** The views of the project shown, or of all tasks, in their order. */
export function viewsIn(
  views: readonly SavedView[],
  project: string | undefined,
): SavedView[] {
  return views.filter((view) => view.projectId === (project ?? null));
}

/** Settings as a saved view keeps them, always in the same shape. */
export function settingsOf({
  layout,
  filters,
  table,
}: ViewSettings): SavedViewSettings {
  return {
    layout,
    filters: {
      priority: filters.priority,
      due: filters.due,
      label: filters.label,
      epic: filters.epic,
      sprint: filters.sprint,
      field: filters.field,
      sort: filters.sort,
      group: filters.group,
      listGroup: filters.listGroup,
      emptyGroups: filters.emptyGroups,
    },
    table: {
      order: [...table.order],
      hidden: [...table.hidden],
      ...(table.sort ? { sort: { ...table.sort } } : {}),
    },
  };
}

/**
 * A saved view's settings, read like stored ones: filters and columns the
 * app no longer knows are dropped.
 */
export function readSettings(saved: SavedViewSettings): ViewSettings {
  return {
    layout: saved.layout,
    filters: filtersFrom(saved.filters),
    table: tableSettingsFrom(saved.table),
  };
}

/** True when both show the same tasks in the same way. */
export function sameSettings(a: ViewSettings, b: ViewSettings): boolean {
  return JSON.stringify(settingsOf(a)) === JSON.stringify(settingsOf(b));
}

/** The view's own settings, kept from the last start. */
export function storedSettings(
  storage: Pick<Storage, 'getItem'>,
): ViewSettings {
  return {
    layout: storedLayout(storage),
    filters: storedFilters(storage),
    table: storedTable(storage),
  };
}

/** Keeps the view's own settings for the next start, if storage works. */
export function storeSettings(
  storage: Pick<Storage, 'setItem'>,
  { layout, filters, table }: ViewSettings,
): void {
  try {
    storage.setItem(LAYOUT_KEY, layout);
    storage.setItem(FILTERS_KEY, JSON.stringify(filters));
    storage.setItem(TABLE_KEY, JSON.stringify(table));
  } catch {
    // Not remembered, but the view still changes.
  }
}

/** The saved view each project showed last, by `scopeKey`. */
export function storedShownViews(
  storage: Pick<Storage, 'getItem'>,
): Map<string, string> {
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(SHOWN_VIEWS_KEY) ?? '{}',
    );
    if (typeof parsed !== 'object' || parsed === null) return new Map();
    return new Map(
      // One per project at most; a few hundred is plenty.
      Object.entries(parsed)
        .slice(0, 500)
        .filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1].length <= 64,
        ),
    );
  } catch {
    // Unreadable or unavailable: every project shows its own settings.
    return new Map();
  }
}

/** Keeps which saved view each project shows, if storage works. */
export function storeShownViews(
  storage: Pick<Storage, 'setItem'>,
  shown: ReadonlyMap<string, string>,
): void {
  try {
    storage.setItem(SHOWN_VIEWS_KEY, JSON.stringify(Object.fromEntries(shown)));
  } catch {
    // Not remembered: the next start shows the view's own settings.
  }
}
