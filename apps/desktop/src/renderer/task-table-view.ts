import { progressOf, type Task } from '@ariadne/contracts';
import { progressMark, type TaskControls } from './task-controls.ts';
import {
  COLUMN_LABELS,
  FIXED_COLUMNS,
  moveShownColumn,
  nextSort,
  parseTableSettings,
  setHidden,
  shownColumns as tableColumns,
  sortTable,
  TABLE_KEY,
  type TableColumn,
  type TableSettings,
} from './task-table.ts';
import { openKeyButton, visible, type TasksContext } from './tasks-context.ts';

export interface TaskTableView {
  readonly element: HTMLElement;
  /** The menu that shows, hides and orders columns; it sits with the filters. */
  readonly columnsMenu: HTMLElement;
  /** Draws the table, or empties it when another layout shows. */
  render(): void;
}

/** The table: a row per task, a column per field, edited in place. */
export function createTaskTableView(
  context: TasksContext,
  controls: TaskControls,
): TaskTableView {
  const { root, storage } = context;
  let table: TableSettings = parseTableSettings(null);
  try {
    table = parseTableSettings(storage.getItem(TABLE_KEY));
  } catch {
    // Storage unavailable: the default columns.
  }

  // The table's columns: which show, and in what order.
  const columnsMenu = document.createElement('details');
  columnsMenu.className = 'table-columns';
  const columnsToggle = document.createElement('summary');
  columnsToggle.textContent = 'Columns';
  const columnsList = document.createElement('ul');
  columnsList.className = 'menu';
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

  const tableWrap = document.createElement('div');
  tableWrap.className = 'task-table-wrap';
  const tableElement = document.createElement('table');
  tableElement.className = 'task-table';
  const tableCaption = document.createElement('caption');
  tableCaption.className = 'visually-hidden';
  tableCaption.textContent = 'Tasks';
  const tableHead = document.createElement('thead');
  const tableBody = document.createElement('tbody');
  tableElement.append(tableCaption, tableHead, tableBody);
  const tableEmpty = document.createElement('p');
  tableEmpty.className = 'task-table-empty';
  tableWrap.append(tableElement, tableEmpty);

  function saveTable(): void {
    try {
      storage.setItem(TABLE_KEY, JSON.stringify(table));
    } catch {
      // Not remembered, but the table still changes.
    }
  }

  function setTable(next: TableSettings): void {
    if (next === table) return;
    table = next;
    saveTable();
    context.render();
  }

  /** The table's header, rows and column menu, when the table shows. */
  function render(): void {
    tableWrap.hidden = context.layout !== 'table';
    columnsMenu.hidden = context.layout !== 'table';
    if (columnsMenu.hidden) columnsMenu.open = false;
    if (context.layout !== 'table') {
      tableHead.replaceChildren();
      tableBody.replaceChildren();
      return;
    }
    const columns = tableColumns(table);
    const head = document.createElement('tr');
    head.append(...columns.map(header));
    tableHead.replaceChildren(head);
    const rows = sortTable(
      visible(context),
      table.sort,
      context.tasks,
      context.labels,
    );
    tableBody.replaceChildren(...rows.map((task) => tableRow(task, columns)));
    tableEmpty.hidden = rows.length > 0;
    tableEmpty.textContent =
      context.tasks.length === 0
        ? 'No tasks yet. Add one above.'
        : 'No tasks match the filters.';
    renderColumnsMenu();
  }

  /** A column heading: a button that sorts by it, and moves it with Alt. */
  function header(column: TableColumn): HTMLTableCellElement {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.dataset.column = column;
    const sorted =
      table.sort?.column === column ? table.sort.direction : undefined;
    cell.setAttribute(
      'aria-sort',
      sorted === 'asc'
        ? 'ascending'
        : sorted === 'desc'
          ? 'descending'
          : 'none',
    );
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'task-table-sort';
    button.dataset.focusKey = `column:${column}`;
    button.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
    button.title = 'Sort by this column. Alt and an arrow key move it.';
    const name = document.createElement('span');
    name.textContent = COLUMN_LABELS[column];
    const arrow = document.createElement('span');
    arrow.className = 'task-table-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '';
    button.append(name, arrow);
    button.addEventListener('click', () => {
      const sort = nextSort(table.sort, column);
      const next: TableSettings = { ...table };
      if (sort) next.sort = sort;
      else delete next.sort;
      setTable(next);
      context.announce(
        sort
          ? `Sorted by ${COLUMN_LABELS[column].toLowerCase()}, ${sort.direction === 'asc' ? 'ascending' : 'descending'}.`
          : 'Back to board order.',
      );
    });
    button.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = moveShownColumn(
        table,
        column,
        event.key === 'ArrowLeft' ? -1 : 1,
      );
      if (next === table) return;
      setTable(next);
      const shown = tableColumns(table);
      context.announce(
        `${COLUMN_LABELS[column]} moved to column ${shown.indexOf(column) + 1} of ${shown.length}.`,
      );
    });
    cell.append(button);
    return cell;
  }

  /** One task as a table row, every field edited in its own cell. */
  function tableRow(task: Task, columns: TableColumn[]): HTMLTableRowElement {
    const tr = document.createElement('tr');
    tr.dataset.id = task.id;
    tr.dataset.status = task.status;
    let fields: ReturnType<TaskControls['fieldControls']> | undefined;
    const field = () => (fields ??= controls.fieldControls(task, task.id));
    let tree: ReturnType<TaskControls['treeControls']> | undefined;
    const treeField = () =>
      (tree ??= controls.treeControls(task, `table:${task.id}`, true));
    const content: Record<TableColumn, () => Node | undefined> = {
      key: () => openKeyButton(context, task),
      title: () => controls.titleInput(task),
      status: () => controls.rowStatus(task),
      priority: () => field().priority,
      due: () => field().due,
      labels: () => field().labelButton,
      type: () => treeField().kind,
      parent: () => treeField().parent,
      progress: () => {
        const { done, total } = progressOf(context.tasks, task.id);
        return total > 0 ? progressMark(done, total, task.kind) : undefined;
      },
      created: () => {
        const time = document.createElement('time');
        time.dateTime = task.createdAt;
        time.textContent = new Date(task.createdAt).toLocaleDateString(
          undefined,
          { day: 'numeric', month: 'short', year: 'numeric' },
        );
        return time;
      },
    };
    tr.append(
      ...columns.map((column) => {
        const cell = document.createElement(column === 'key' ? 'th' : 'td');
        if (cell instanceof HTMLTableCellElement && column === 'key') {
          cell.scope = 'row';
        }
        cell.dataset.column = column;
        const node = content[column]();
        if (node) cell.append(node);
        return cell;
      }),
    );
    return tr;
  }

  /** A row per column: show or hide it, and move it up or down. */
  function renderColumnsMenu(): void {
    const order = table.order;
    const shown = tableColumns(table);
    columnsList.replaceChildren(
      ...order.map((column) => {
        const item = document.createElement('li');
        item.dataset.column = column;
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !table.hidden.includes(column);
        box.disabled = FIXED_COLUMNS.includes(column);
        box.dataset.focusKey = `columns:${column}:show`;
        box.addEventListener('change', () => {
          setTable(setHidden(table, column, !box.checked));
          context.announce(
            `${COLUMN_LABELS[column]} ${box.checked ? 'shown' : 'hidden'}.`,
          );
        });
        label.append(box, ` ${COLUMN_LABELS[column]}`);
        item.append(label);
        const at = shown.indexOf(column);
        for (const [delta, text, word] of [
          [-1, '↑', 'up'],
          [1, '↓', 'down'],
        ] as const) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'icon';
          button.textContent = text;
          button.dataset.focusKey = `columns:${column}:${word}`;
          button.setAttribute(
            'aria-label',
            `Move ${COLUMN_LABELS[column]} ${word}`,
          );
          // Only shown columns move; there must be one to pass.
          button.disabled = at < 0 || !shown[at + delta];
          button.addEventListener('click', () => {
            setTable(moveShownColumn(table, column, delta));
            const now = tableColumns(table);
            context.announce(
              `${COLUMN_LABELS[column]} moved to column ${now.indexOf(column) + 1} of ${now.length}.`,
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

  return { element: tableWrap, columnsMenu, render };
}
