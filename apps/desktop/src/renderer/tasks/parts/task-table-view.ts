import type { CustomField, Task } from '@ariadne/contracts';
import { blockedMark } from './task-blocks.ts';
import { repeatMark } from './task-repeat.ts';
import { progressMark, type TaskControls } from '../task-controls.ts';
import {
  fieldIdOf,
  fieldsInScope,
  isFieldKey,
} from '../../custom-fields/field-filters.ts';
import {
  columnLabel,
  FIXED_COLUMNS,
  moveShownColumn,
  nextSort,
  setHidden,
  shownColumns,
  sortTable,
  tableOrder,
  type TableColumn,
  type TableSettings,
} from '../task-table.ts';
import { openKeyButton, visible, type TasksContext } from '../tasks-context.ts';
import { markSelected } from '../../task-selection/task-selection.ts';
import { fieldCell } from '../../custom-fields/field-cell.ts';
import { el } from '../../dom.ts';
import { createVirtualList } from '../../virtual-list/virtual-list.ts';

export interface TaskTableView {
  readonly element: HTMLElement;
  /** The menu that shows, hides and orders columns; it sits with the filters. */
  readonly columnsMenu: HTMLElement;
  /** Draws the table, or empties it when another layout shows. */
  render(): void;
  /** Draws a task's row and scrolls to it; false if the table doesn't show it. */
  reveal(id: string): boolean;
}

/**
 * The table: a row per task, a column per field (custom fields of the
 * project shown included), edited in place.
 */
export function createTaskTableView(
  context: TasksContext,
  controls: TaskControls,
): TaskTableView {
  const { root } = context;

  // The table's columns: which show, and in what order.
  const columnsMenu = el('details', { className: 'table-columns' });
  const columnsToggle = el('summary', { textContent: 'Columns' });
  const columnsList = el('ul', { className: 'menu' });
  columnsList.setAttribute('aria-label', 'Table columns');
  columnsMenu.append(columnsToggle, columnsList);
  columnsMenu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !columnsMenu.open) return;
    event.preventDefault();
    event.stopPropagation();
    columnsMenu.open = false;
    columnsToggle.focus();
  });
  // Clicking anywhere else closes it, as a menu would.
  document.addEventListener('pointerdown', (event) => {
    if (columnsMenu.open && !columnsMenu.contains(event.target as Node)) {
      columnsMenu.open = false;
    }
  });

  const tableWrap = el('div', { className: 'task-table-wrap' });
  const tableElement = el('table', { className: 'task-table' });
  const tableCaption = el('caption', {
    className: 'visually-hidden',
    textContent: 'Tasks',
  });
  const tableHead = el('thead');
  const tableBody = el('tbody');
  tableElement.append(tableCaption, tableHead, tableBody);
  const tableEmpty = el('p', { className: 'task-table-empty' });
  // No task at all shows the view's empty state instead (tasks-empty.ts).
  tableEmpty.textContent = 'No tasks match the filters.';
  tableWrap.append(tableElement, tableEmpty);

  let columns: TableColumn[] = [];
  // Long tables draw only the rows in view; the row and column counts tell
  // screen readers how big the whole table is.
  const tableRows = createVirtualList<Task>({
    container: tableBody,
    key: (task) => task.id,
    render: (task, index) => {
      const row = tableRow(task);
      row.setAttribute('aria-rowindex', String(index + 2));
      return row;
    },
    spacer: () => {
      const cell = el('td');
      cell.colSpan = columns.length;
      const row = el('tr');
      row.append(cell);
      return row;
    },
    // A one-line row of `.task-table` in task-table.css, as drawn.
    rowHeight: 40,
  });

  /** Done and all tasks inside each task, counted once per task list. */
  let tally:
    | {
        of: readonly Task[];
        counts: Map<string, { done: number; total: number }>;
      }
    | undefined;

  /**
   * A task's progress, as `progressOf` in contracts, without reading every
   * task for each row drawn (#706).
   */
  function progressOf(id: string): { done: number; total: number } {
    if (tally?.of !== context.tasks) {
      const counts = new Map<string, { done: number; total: number }>();
      for (const task of context.tasks) {
        if (!task.parentId) continue;
        const count = counts.get(task.parentId) ?? { done: 0, total: 0 };
        count.total += 1;
        if (task.status === 'done') count.done += 1;
        counts.set(task.parentId, count);
      }
      tally = { of: context.tasks, counts };
    }
    return tally.counts.get(id) ?? { done: 0, total: 0 };
  }

  /** The custom fields in view, whose columns the table can show. */
  const fieldIds = () =>
    fieldsInScope(context.fields, context.project).map((field) => field.id);
  const tableColumns = (settings: TableSettings) =>
    shownColumns(settings, fieldIds());
  const label = (column: TableColumn) => columnLabel(column, context.fields);

  function setTable(next: TableSettings): void {
    if (next === context.table) return;
    context.table = next;
    context.remember();
    context.render();
  }

  /** The table's header, rows and column menu, when the table shows. */
  function render(): void {
    tableWrap.hidden = context.layout !== 'table';
    columnsMenu.hidden = context.layout !== 'table';
    if (columnsMenu.hidden) columnsMenu.open = false;
    if (context.layout !== 'table') {
      tableHead.replaceChildren();
      tableRows.setItems([]);
      return;
    }
    columns = tableColumns(context.table);
    const head = el('tr');
    head.setAttribute('aria-rowindex', '1');
    head.append(...columns.map(header));
    tableHead.replaceChildren(head);
    const rows = sortTable(visible(context), context.table.sort, {
      all: context.tasks,
      labels: context.labels,
      fields: context.fields,
    });
    tableElement.setAttribute('aria-rowcount', String(rows.length + 1));
    tableRows.setItems(rows);
    tableEmpty.hidden = rows.length > 0;
    renderColumnsMenu();
  }

  /** A column heading: a button that sorts by it, and moves it with Alt. */
  function header(column: TableColumn): HTMLTableCellElement {
    const cell = el('th', { scope: 'col' });
    cell.dataset.column = column;
    const sorted =
      context.table.sort?.column === column
        ? context.table.sort.direction
        : undefined;
    cell.setAttribute(
      'aria-sort',
      sorted === 'asc'
        ? 'ascending'
        : sorted === 'desc'
          ? 'descending'
          : 'none',
    );
    const button = el('button');
    button.type = 'button';
    button.className = 'task-table-sort';
    button.dataset.focusKey = `column:${column}`;
    button.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
    button.title = 'Sort by this column. Alt and an arrow key move it.';
    const name = el('span', { textContent: label(column) });
    const arrow = el('span');
    arrow.className = 'task-table-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '';
    button.append(name, arrow);
    button.addEventListener('click', () => {
      const sort = nextSort(context.table.sort, column);
      const next: TableSettings = { ...context.table };
      if (sort) next.sort = sort;
      else delete next.sort;
      setTable(next);
      context.announce(
        sort
          ? `Sorted by ${label(column).toLowerCase()}, ${sort.direction === 'asc' ? 'ascending' : 'descending'}.`
          : 'Back to board order.',
      );
    });
    button.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = moveShownColumn(
        context.table,
        column,
        event.key === 'ArrowLeft' ? -1 : 1,
        fieldIds(),
      );
      if (next === context.table) return;
      setTable(next);
      const shown = tableColumns(context.table);
      context.announce(
        `${label(column)} moved to column ${shown.indexOf(column) + 1} of ${shown.length}.`,
      );
    });
    cell.append(button);
    return cell;
  }

  /** One task as a table row, every field edited in its own cell. */
  function tableRow(task: Task): HTMLTableRowElement {
    const tr = el('tr');
    tr.dataset.id = task.id;
    tr.dataset.status = task.status;
    let fields: ReturnType<TaskControls['fieldControls']> | undefined;
    const field = () => (fields ??= controls.fieldControls(task, task.id));
    let tree: ReturnType<TaskControls['treeControls']> | undefined;
    const treeField = () =>
      (tree ??= controls.treeControls(task, `table:${task.id}`, true));
    const content: Record<
      Exclude<TableColumn, `field:${string}`>,
      () => Node | undefined
    > = {
      key: () => {
        const marks = [
          blockedMark(context.tasks, task),
          repeatMark(task),
        ].filter((mark) => mark !== undefined);
        const key = openKeyButton(context, task);
        if (marks.length === 0) return key;
        const all = document.createDocumentFragment();
        all.append(key, ...marks);
        return all;
      },
      title: () => controls.titleInput(task),
      status: () => controls.rowStatus(task),
      priority: () => field().priority,
      due: () => field().due,
      labels: () => field().labelButton,
      type: () => treeField().kind,
      parent: () => treeField().parent,
      progress: () => {
        const { done, total } = progressOf(task.id);
        return total > 0 ? progressMark(done, total, task.kind) : undefined;
      },
      created: () => {
        const time = el('time');
        time.dateTime = task.createdAt;
        time.textContent = new Date(task.createdAt).toLocaleDateString(
          undefined,
          { day: 'numeric', month: 'short', year: 'numeric' },
        );
        return time;
      },
    };
    /** The empty cell spanning the run of other projects' fields here. */
    let others: HTMLTableCellElement | undefined;
    for (const column of columns) {
      const field = isFieldKey(column)
        ? ownField(task, fieldIdOf(column))
        : undefined;
      if (isFieldKey(column) && !field) {
        // Another project's fields: one empty cell spans each run of them,
        // since a table of every project has a column for each (#799).
        if (others) others.colSpan += 1;
        else tr.append((others = el('td', { className: 'task-table-others' })));
        continue;
      }
      others = undefined;
      const cell = document.createElement(column === 'key' ? 'th' : 'td');
      if (cell instanceof HTMLTableCellElement && column === 'key') {
        cell.scope = 'row';
      }
      cell.dataset.column = column;
      const node = field
        ? fieldCell(controls.fieldInput, task, field)
        : content[column as keyof typeof content]();
      if (node) cell.append(node);
      tr.append(cell);
    }
    markSelected(context, tr, tr.querySelector('.task-open') ?? tr);
    return tr;
  }

  /** Custom fields by id, as of `fieldsOf`. */
  let fieldsById = new Map<string, CustomField>();
  let fieldsOf: readonly CustomField[] | undefined;

  /** The custom field of `id`, when it is the task's project's. */
  function ownField(task: Task, id: string | undefined) {
    // Asked for every field column of every row drawn.
    if (fieldsOf !== context.fields) {
      fieldsOf = context.fields;
      fieldsById = new Map(context.fields.map((field) => [field.id, field]));
    }
    const field = id === undefined ? undefined : fieldsById.get(id);
    return field?.projectId === task.projectId ? field : undefined;
  }

  /** A row per column: show or hide it, and move it up or down. */
  function renderColumnsMenu(): void {
    const order = tableOrder(context.table, fieldIds());
    const shown = tableColumns(context.table);
    columnsList.replaceChildren(
      ...order.map((column) => {
        const item = el('li');
        item.dataset.column = column;
        const name = el('label');
        const box = el('input', {
          type: 'checkbox',
          checked: !context.table.hidden.includes(column),
          disabled: FIXED_COLUMNS.includes(column),
        });
        box.dataset.focusKey = `columns:${column}:show`;
        box.addEventListener('change', () => {
          setTable(setHidden(context.table, column, !box.checked));
          context.announce(
            `${label(column)} ${box.checked ? 'shown' : 'hidden'}.`,
          );
        });
        name.append(box, ` ${label(column)}`);
        item.append(name);
        const at = shown.indexOf(column);
        for (const [delta, text, word] of [
          [-1, '↑', 'up'],
          [1, '↓', 'down'],
        ] as const) {
          const button = el('button');
          button.type = 'button';
          button.className = 'icon';
          button.textContent = text;
          button.dataset.focusKey = `columns:${column}:${word}`;
          button.setAttribute('aria-label', `Move ${label(column)} ${word}`);
          // Only shown columns move; there must be one to pass.
          button.disabled = at < 0 || !shown[at + delta];
          button.addEventListener('click', () => {
            setTable(moveShownColumn(context.table, column, delta, fieldIds()));
            const now = tableColumns(context.table);
            context.announce(
              `${label(column)} moved to column ${now.indexOf(column) + 1} of ${now.length}.`,
            );
            // At either end the button goes; stay in the same row.
            const same = root.querySelector<HTMLButtonElement>(
              `[data-focus-key="${CSS.escape(`columns:${column}:${word}`)}"]`,
            );
            if (!same || same.disabled) {
              context.focusKey(`columns:${column}:show`);
            }
          });
          item.append(button);
        }
        return item;
      }),
    );
  }

  return {
    element: tableWrap,
    columnsMenu,
    render,
    reveal: (id) => !tableWrap.hidden && tableRows.reveal(id) !== undefined,
  };
}
