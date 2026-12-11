import { TASK_STATUSES, type BulkTaskChange } from '@ariadne/contracts';
import { isFiltered } from '../task-fields.ts';
import { didAction } from '../tips/actions.ts';
import { sortTable } from '../task-table.ts';
import {
  grouped,
  shownColumns,
  visible,
  type TasksContext,
} from '../tasks-context.ts';
import { createBulkBar } from './parts/bulk-bar.ts';
import { followSelectInput } from './parts/select-input.ts';
import {
  changeWords,
  kept,
  NOTHING,
  tasksWord,
  type Selected,
} from './parts/selection.ts';

export interface TaskSelection {
  /** The bar that changes the selected tasks; shown while any are. */
  readonly bar: HTMLElement;
  /** Keeps only the tasks still shown selected, and draws the bar. */
  render(): void;
  /** Selects nothing. */
  clear(): void;
  /** Makes `change` to every selected task, which Undo takes back. */
  change(change: BulkTaskChange): void;
}

/**
 * Marks a row, table row or card as selected: `data-selected` for the eye,
 * and a description on its key or card button for screen readers.
 */
export function markSelected(
  context: TasksContext,
  row: HTMLElement,
  named: HTMLElement,
): void {
  const id = row.dataset.id;
  if (id === undefined || !context.selected.has(id)) return;
  row.dataset.selected = 'true';
  named.setAttribute('aria-description', 'Selected');
}

/** The tasks the layout shows, in the order it shows them; none on the calendar. */
function shownOrder(context: TasksContext): string[] {
  if (context.layout === 'calendar') return [];
  if (context.layout === 'table') {
    return sortTable(visible(context), context.table.sort, {
      all: context.tasks,
      labels: context.labels,
      fields: context.fields,
    }).map((task) => task.id);
  }
  const columns = shownColumns(context);
  // A grouped board shows epics as rows, not cards.
  return TASK_STATUSES.flatMap((status) => columns[status])
    .filter((task) => !grouped(context) || task.kind !== 'epic')
    .map((task) => task.id);
}

/** The first task shown after the last of `ids`, else the one before them. */
function nextShown(
  order: readonly string[],
  ids: ReadonlySet<string>,
): string | undefined {
  const last = order.findLastIndex((id) => ids.has(id));
  return (
    order.slice(last + 1).find((id) => !ids.has(id)) ??
    order.slice(0, last).findLast((id) => !ids.has(id))
  );
}

/**
 * Keeps keyboard users in place once the bar went with the tasks it
 * deleted, as deleting one row does: on `next`, else the field that adds.
 */
function focusAfter(
  context: TasksContext,
  pane: HTMLElement,
  next: string | undefined,
): void {
  if (next) context.focusKey(`${next}:open`);
  const at = document.activeElement;
  if (!pane.contains(at) || at?.closest('.task-bulk-bar'))
    pane.querySelector<HTMLElement>('.new-task')?.focus();
}

/** Moves tasks `ids` to the trash, and offers to bring them back. */
async function trashTasks(context: TasksContext, ids: string[]): Promise<void> {
  const { trashed } = await context.api.call('tasks.deleteMany', { ids });
  context.tasksChanged();
  context.deleted(`Moved ${tasksWord(ids.length)} to the trash.`, trashed);
}

/** How a change's words name a label or project. */
const names = (context: TasksContext) => ({
  label: (id: string) =>
    context.labels.find((l) => l.id === id)?.name ?? 'Label',
  project: (id: string) =>
    context.projects().find((p) => p.id === id)?.name ?? 'a project',
});

/**
 * Selecting several tasks in the list, the table or the board
 * (`parts/select-input.ts`), and the bar that changes them all in one host
 * call (`parts/bulk-bar.ts`), which one undo takes back.
 */
export function createTaskSelection(
  context: TasksContext,
  pane: HTMLElement,
): TaskSelection {
  let state: Selected = NOTHING;
  /** What undoes the last change, while the tasks stay selected. */
  let undo: string | undefined;
  /** A change, delete or undo on its way; the bar waits for it. */
  let busy = false;

  const bar = createBulkBar({
    today: context.today,
    change: (change) => context.run(apply(change)),
    delete: () => context.run(deleteSelected()),
    undo: () => context.run(undoLast()),
    clear: () => select(NOTHING),
  });

  function setState(next: Selected): void {
    state = next;
    context.selected = next.ids;
    if (next.ids.size === 0) undo = undefined;
  }

  function select(next: Selected): void {
    if (next.ids.size > 1) didAction('tasks-selected');
    setState(next);
    context.render();
  }

  function drawBar(): void {
    bar.draw({
      count: state.ids.size,
      busy,
      canUndo: undo !== undefined,
      labels: context.labels,
      projects: context.projects(),
    });
  }

  /** Runs `work` with the bar waiting, then draws it again. */
  async function waiting(work: () => Promise<void>): Promise<void> {
    if (state.ids.size === 0 || busy) return;
    busy = true;
    drawBar();
    try {
      await work();
    } finally {
      busy = false;
      drawBar();
    }
  }

  /** Sends `change` for every selected task, and keeps them in view. */
  const apply = (change: BulkTaskChange) =>
    waiting(async () => {
      const ids = [...state.ids];
      context.changes.drop();
      if (isFiltered(context.filters))
        for (const id of ids) context.pinned.add(id);
      try {
        const result = await context.api.call('tasks.changeMany', {
          ids,
          change,
        });
        undo = result.undo ?? undefined;
        context.merge(result.changed);
        context.announce(changeWords(change, ids.length, names(context)));
      } catch (error) {
        context.announce(`Could not change the ${tasksWord(ids.length)}.`);
        context.onError(error);
        await context.refresh();
      }
    });

  const deleteSelected = () =>
    waiting(async () => {
      const ids = [...state.ids];
      const next = nextShown(shownOrder(context), state.ids);
      context.changes.drop();
      try {
        await trashTasks(context, ids);
        setState(NOTHING);
      } finally {
        await context.refresh();
      }
      if (bar.element.contains(document.activeElement))
        focusAfter(context, pane, next);
    });

  const undoLast = () =>
    waiting(async () => {
      const id = undo;
      if (id === undefined) return;
      undo = undefined;
      context.changes.drop();
      try {
        await context.api.call('tasks.undoMany', { undo: id });
        context.announce('Change undone.');
      } finally {
        await context.refresh();
      }
    });

  followSelectInput({
    pane,
    root: context.root,
    order: () => shownOrder(context),
    selected: () => state,
    select,
    undo: () => {
      if (undo === undefined || busy || state.ids.size === 0)
        return context.undoDelete();
      context.run(undoLast());
      return true;
    },
    announce: context.announce,
  });

  return {
    bar: bar.element,
    change: (change) => context.run(apply(change)),
    render() {
      const next = kept(state, shownOrder(context));
      if (next !== state) setState(next);
      drawBar();
    },
    clear() {
      setState(NOTHING);
      drawBar();
    },
  };
}
