import {
  TITLE_FIELD,
  type Calculation,
  type Property,
  type PropertyChoice,
  type PropertyValue,
  type RowProperties,
  type Task,
} from '@ariadne/contracts';
import { shownProperties } from '@ariadne/database';
import { clearWithUndo } from '../../databases/property-block.ts';
import {
  createEditors,
  type Editors,
} from '../../databases/property-editors.ts';
import { editInPlace, type TextEdit } from '../../databases/property-line.ts';
import {
  createColumnMenus,
  TableGrid,
  withColumnAt,
  withHidden,
  withSort,
  withWidth,
  type ColumnMenus,
  type SelectKeyAction,
  type TableKeyAction,
} from '../../databases/table-parts.ts';
import { el } from '../../dom.ts';
import type { ShowNotice } from '../../notice.ts';
import type { TaskSelection } from '../../task-selection/task-selection.ts';
import { didAction } from '../../tips/actions.ts';
import {
  columnChange,
  isReadOnly,
  isTaskColumn,
  tableContent,
  type TableContent,
} from '../task-columns.ts';
import { blockedMark } from '../parts/task-blocks.ts';
import { repeatMark } from '../parts/task-repeat.ts';
import type { TableSettings } from '../table-settings.ts';
import { findTask, scoped, type TasksContext } from '../tasks-context.ts';

const OFFLINE = 'Changes wait until Ariadne is back.';

/*
 * The Tasks table (#1172): the database table's own grid, cells, editors,
 * keys, column menus and footers over a project's tasks. Its columns are
 * the properties built into tasks (status, priority, due…) and the task
 * properties its project added; values set in a cell go to the task as
 * the list and board set them, shown at once. The tasks' own selection and
 * bar pick and change rows, as in the list and board.
 */

export interface TaskTableOptions {
  context: TasksContext;
  selection: TaskSelection;
  /** Says what a change did, with Undo; the view's announcer when left out. */
  notify?: ShowNotice | undefined;
  /** Takes the keyboard to the filters (F in the table). */
  openFilters(): void;
}

/** The title, edited in its cell as a text property would be. */
const TITLE: Property = {
  id: TITLE_FIELD,
  databaseId: '',
  name: 'Title',
  type: 'text',
  options: {},
};

const WORDS = {
  empty: 'No tasks yet. Choose New task to add one.',
  narrowed: 'No tasks match the filters.',
  newRow: 'New task',
  newRowTitle: 'Add a task at the end of To do',
};

export class TaskTable {
  readonly element = el('div', { className: 'task-db-table' });
  #options: TaskTableOptions;
  #context: TasksContext;
  #grid: TableGrid;
  #editors: Editors;
  #columns: ColumnMenus;
  #titleEdit: TextEdit | undefined;
  /** The row an editor opened on. */
  #editingRow: string | undefined;
  /** Values on their way to the host, by task and column. */
  #pending = new Map<string, Map<string, PropertyValue | null>>();
  /** What was drawn last: the columns and rows, for editors and keys. */
  #content: TableContent = { properties: [], rows: [] };
  #byId = new Map<string, Task>();
  #columnsById = new Map<string, Property>();
  #connected = true;
  /** A redraw waited for an editor or menu. */
  #held = false;

  constructor(options: TaskTableOptions) {
    this.#options = options;
    this.#context = options.context;
    this.#grid = new TableGrid(
      this.element,
      {
        act: (row, column, action) => this.#act(row, column, action),
        headerMenu: (id) => this.#columns.open(id),
        addProperty: (anchor) => this.#addProperty(anchor),
        newRow: () => this.#newTask(),
        calculate: (column, calculation) => this.#total(column, calculation),
        focused: () => undefined,
        resize: (id, width) => this.#change((s) => withWidth(s, id, width)),
        moveColumn: (id, to) => this.#moveColumn(id, to),
        select: (row, keys) => options.selection.pick(row, keys),
        selectAll: (on) => options.selection.selectAll(on),
        // The task view's Ctrl+Z undoes a change to selected tasks.
        undoable: () => false,
      },
      // The tasks view lasts as long as its window.
      new AbortController().signal,
      WORDS,
    );
    this.#editors = this.#makeEditors();
    this.#columns = this.#makeColumnMenus();
  }

  /** Draws the table, or closes what is open on it when another layout shows. */
  render(): void {
    const shown = this.#context.layout === 'table';
    this.element.hidden = !shown;
    if (!shown) {
      this.#closeAll();
      return;
    }
    this.#held =
      this.#editors.open || this.#columns.isOpen || !!this.#titleEdit;
    if (this.#held) return;
    const context = this.#context;
    this.#content = tableContent(context, this.#pending);
    // Rows draw as they scroll in: look tasks and columns up by id.
    this.#byId = new Map(context.tasks.map((task) => [task.id, task]));
    this.#columnsById = new Map(
      this.#content.properties.map((p) => [p.id, p]),
    );
    const settings = context.table;
    this.#grid.draw({
      properties: this.#shownProperties(),
      rows: this.#content.rows,
      icons: new Map(),
      calculations: new Map(Object.entries(settings.calculations)),
      widths: settings.widths,
      wrap: settings.wrap,
      // Filters keep tasks out when fewer show than the project has.
      narrowed: this.#content.rows.length < scoped(context).length,
      connected: this.#connected,
      loaded: context.tasksLoaded,
      selected: context.selected,
      sorted: new Map(settings.sorts.map((s) => [s.property, s.direction])),
      focusKey: (id) => `${id}:open`,
      has: (id, column) => this.#has(id, column),
      marks: (id) => this.#marks(id),
    });
    // Properties belong to a project: All tasks has none to add to.
    this.#grid.addButton.hidden = context.project === undefined;
  }

  /** Scrolls to task `id`'s row; false when the table doesn't show it. */
  reveal(id: string): boolean {
    if (this.element.hidden) return false;
    const shown = this.#content.rows.some((row) => row.id === id);
    if (shown) this.#grid.focus(id, TITLE_FIELD);
    return shown;
  }

  setConnected(connected: boolean): void {
    if (connected === this.#connected) return;
    this.#connected = connected;
    if (!connected) this.#closeAll();
    this.render();
  }

  /** Closes an open menu, editor or rename: the view is left. */
  close(): void {
    this.#closeAll();
    this.#drawIfHeld();
  }

  /** Blocked and Repeats, after a task's title as in the list. */
  #marks(id: string): HTMLElement[] {
    const task = this.#byId.get(id);
    if (!task) return [];
    const marks = [blockedMark(this.#context.tasks, task), repeatMark(task)];
    return marks.filter((mark) => mark !== undefined);
  }

  #shownProperties(): Property[] {
    return shownProperties(this.#content.properties, this.#context.table);
  }

  #property(id: string): Property | undefined {
    return this.#columnsById.get(id);
  }

  /** Whether task `id` has column `column`: a task property is its project's. */
  #has(id: string, column: string): boolean {
    if (isTaskColumn(column)) return true;
    const property = this.#property(column);
    const task = this.#byId.get(id);
    return property !== undefined && task?.projectId === property.databaseId;
  }

  #change(change: (settings: TableSettings) => TableSettings): void {
    const next = change(this.#context.table);
    if (next === this.#context.table) return;
    this.#context.table = next;
    this.#context.remember();
    this.#context.render();
  }

  #moveColumn(id: string, to: number): void {
    this.#change((s) => withColumnAt(s, this.#content.properties, id, to));
  }

  #total(column: string, calculation: Calculation | undefined): void {
    this.#change((settings) => {
      const calculations = { ...settings.calculations };
      if (calculation) calculations[column] = calculation;
      else delete calculations[column];
      return { ...settings, calculations };
    });
  }

  #closeAll(): void {
    this.#editors.close();
    this.#titleEdit?.end(true);
    this.#columns.close();
  }

  #drawIfHeld(): void {
    if (this.#held) this.#context.render();
  }

  #act(rowId: string, column: string, action: TableKeyAction): void {
    switch (action.kind) {
      case 'open':
      case 'peek':
        return void this.#context.run(this.#context.openTask(rowId));
      case 'leave':
        return this.#leave();
      case 'menu':
        return this.#columns.open(column);
      case 'clear':
        return this.#clear(rowId, column);
      case 'edit':
        return this.#edit(rowId, column);
      case 'move':
        return this.#grid.focus(rowId, column);
      case 'filter':
        return this.#options.openFilters();
      default:
        return this.#select(rowId, column, action);
    }
  }

  /** The selection keys: X, Shift+arrows, Ctrl+A, Escape and Ctrl+Z. */
  #select(rowId: string, column: string, action: SelectKeyAction): void {
    const { selection } = this.#options;
    switch (action.kind) {
      case 'select':
        return selection.pick(rowId, { toggle: true, range: false });
      case 'selectTo': {
        const to = this.#content.rows[action.to.row]?.id;
        if (!to) return;
        selection.extend(rowId, to);
        return this.#grid.focus(to, column);
      }
      case 'selectAll':
        return selection.selectAll(true);
      case 'clearSelection':
        return selection.selectAll(false);
      case 'undo':
        selection.undo();
    }
  }

  /** Escape: the keyboard goes back to the box that adds tasks. */
  #leave(): void {
    this.#context.root.querySelector<HTMLElement>('.new-task')?.focus();
  }

  /** Why task `rowId`'s `column` can't be changed in its cell, if it can't. */
  #refusal(task: Task, column: string): string | undefined {
    if (!this.#connected) return OFFLINE;
    if (isReadOnly(column)) return 'Ariadne sets this one itself.';
    if (!this.#has(task.id, column)) {
      return `${this.#property(column)?.name ?? 'That'} belongs to another project.`;
    }
    const parent = findTask(this.#context.tasks, task.parentId);
    if (column === 'epic' && parent && parent.kind !== 'epic') {
      return `${task.key} goes with its parent task: change the parent's epic.`;
    }
    return undefined;
  }

  #edit(rowId: string, column: string): void {
    const task = findTask(this.#context.tasks, rowId);
    if (!task) return;
    // The key is the task's link: Enter on it opens the task.
    if (column === 'key') return this.#act(rowId, column, { kind: 'open' });
    if (column === TITLE_FIELD) return this.#rename(task);
    const why = this.#refusal(task, column);
    if (why) return this.#context.announce(why);
    const property = this.#property(column);
    if (!property) return;
    this.#editingRow = rowId;
    this.#editors.edit(property);
  }

  #clear(rowId: string, column: string): void {
    const task = findTask(this.#context.tasks, rowId);
    const property = this.#property(column);
    if (!task || !property || column === TITLE_FIELD) return;
    const why = this.#refusal(task, column);
    if (why) return this.#context.announce(why);
    if (column === 'status') {
      return this.#context.announce('A task always has a status.');
    }
    const notify: ShowNotice =
      this.#options.notify ?? ((text) => this.#context.announce(text));
    clearWithUndo(property, this.#row(rowId), rowId, {
      store: (p, value, forRow) => this.#store(forRow, p, value),
      notify,
    });
  }

  /** Task `id` as the property editors read it. */
  #row(id: string): RowProperties | undefined {
    const row = this.#content.rows.find((r) => r.id === id);
    if (!row) return undefined;
    const task = findTask(this.#context.tasks, id);
    return {
      databaseId: task?.projectId ?? '',
      properties: this.#content.properties,
      values: row.values,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      createdBy: row.createdBy,
      editedBy: row.editedBy,
    };
  }

  /** Stores `value` (null takes it off) in task `rowId`'s `property`. */
  #store(rowId: string, property: Property, value: PropertyValue | null): void {
    const context = this.#context;
    const task = findTask(context.tasks, rowId);
    if (!task) return;
    context.pinned.add(rowId);
    if (isTaskColumn(property.id)) {
      const change = columnChange(property.id, value, task, context.tasks);
      if (change.kind === 'refused') return context.announce(change.why);
      if (change.kind === 'status') {
        context.move(rowId, change.status);
        return;
      }
      if (change.note) context.announce(change.note);
      const shown = change.shown === undefined ? value : change.shown;
      return this.#send(task, property.id, shown, change.fields);
    }
    this.#send(task, property.id, value, {
      fieldValues: { [property.id]: value },
    });
  }

  /** Sends a change, showing `value` in its cell until the host answers. */
  #send(
    task: Task,
    column: string,
    value: PropertyValue | null,
    fields: Parameters<TasksContext['setFields']>[1],
  ): void {
    const forTask =
      this.#pending.get(task.id) ?? new Map<string, PropertyValue | null>();
    forTask.set(column, value);
    this.#pending.set(task.id, forTask);
    this.#context.render();
    this.#context.setFields(task, fields, () => {
      if (forTask.get(column) !== value) return;
      forTask.delete(column);
      if (forTask.size === 0 && this.#pending.get(task.id) === forTask) {
        this.#pending.delete(task.id);
      }
      this.#context.render();
    });
  }

  #rename(task: Task): void {
    if (!this.#connected) return this.#context.announce(OFFLINE);
    const cell = this.#grid.cell(task.id, TITLE_FIELD);
    if (!cell) return;
    const context = this.#context;
    context.pinned.add(task.id);
    const titleOf = () => findTask(context.tasks, task.id)?.title;
    this.#titleEdit = editInPlace({
      cell,
      property: TITLE,
      text: titleOf() ?? '',
      stored: () => titleOf() || undefined,
      save: (value) => {
        const title = typeof value === 'string' ? value : '';
        context.api
          .call('tasks.rename', { id: task.id, title })
          .then((renamed) => {
            context.merge([renamed]);
            context.tasksChanged();
          }, context.onError);
      },
      dropped: (problem) => context.onError(new Error(problem)),
      closed: (byKey) => {
        this.#titleEdit = undefined;
        if (byKey) this.#grid.focus(task.id, TITLE_FIELD);
        this.#drawIfHeld();
      },
    });
  }

  /** Adds an untitled task at the end of To do, its title ready to type. */
  #newTask(): void {
    if (!this.#connected) return this.#context.announce(OFFLINE);
    const context = this.#context;
    context.run(
      context.api
        .call('tasks.create', { projectId: context.project ?? null })
        .then((task) => {
          context.changes.drop();
          context.tasks = [
            ...context.tasks.filter((t) => t.id !== task.id),
            task,
          ];
          context.pinned.add(task.id);
          context.render();
          this.#grid.focus(task.id, TITLE_FIELD);
          this.#rename(task);
        }),
    );
  }

  #addProperty(anchor: HTMLElement): void {
    const project = this.#context.project;
    if (!this.#connected || this.#editors.open) return;
    if (project === undefined) {
      this.#context.announce(
        'Choose a project to add a property to its tasks.',
      );
      return;
    }
    this.#editingRow = this.#grid.roving?.row;
    anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.#editors.add(anchor);
  }

  /** A new label, made from the Labels menu: the label list hears of it. */
  #newLabel(name: string): Promise<PropertyChoice> {
    const context = this.#context;
    return context.api.call('taskLabels.create', { name }).then(
      (label) => {
        context.labels = [...context.labels, label];
        return { id: label.id, name: label.name, color: label.color };
      },
      (error: unknown) => {
        context.onError(error);
        throw error;
      },
    );
  }

  #makeEditors(): Editors {
    const context = this.#context;
    return createEditors({
      api: context.api,
      showError: (error) => context.onError(error),
      current: () => {
        const id = this.#editingRow;
        return (id === undefined ? undefined : this.#row(id)) ?? this.#blank();
      },
      rowId: () => this.#editingRow,
      cell: (id) => {
        const at = this.#editingRow;
        return at === undefined ? undefined : this.#grid.cell(at, id);
      },
      store: (property, value, forRow) => {
        didAction('task-field-set');
        this.#store(forRow, property, value);
      },
      added: () => context.run(context.refresh()),
      closed: () => this.#drawIfHeld(),
      choiceMaker: (property) => {
        if (property.id === 'labels') return (name) => this.#newLabel(name);
        // The other built-in columns' options are Ariadne's own.
        return isTaskColumn(property.id) ? null : undefined;
      },
    });
  }

  /** The project's tasks with no row picked, for Add a property. */
  #blank(): RowProperties | undefined {
    const project = this.#context.project;
    if (project === undefined) return undefined;
    const now = new Date().toISOString();
    return {
      databaseId: project,
      properties: this.#content.properties.filter((p) => !isTaskColumn(p.id)),
      values: {},
      createdAt: now,
      updatedAt: now,
      createdBy: 'user',
      editedBy: 'user',
    };
  }

  #makeColumnMenus(): ColumnMenus {
    const context = this.#context;
    return createColumnMenus({
      api: context.api,
      notify: this.#options.notify ?? ((text) => context.announce(text)),
      showError: (error) => context.onError(error),
      builtIn: isTaskColumn,
      properties: () => this.#shownProperties(),
      heading: (id) => this.#grid.heading(id),
      move: (id, step) => {
        const at = this.#shownProperties().findIndex((p) => p.id === id);
        if (at >= 0) this.#moveColumn(id, at + step);
      },
      hide: (id) => this.#change((s) => withHidden(s, id, true)),
      sort: (id, way) => this.#change((s) => withSort(s, id, way)),
      sorted: (id) =>
        context.table.sorts.find((s) => s.property === id)?.direction,
      reveal: () => undefined,
      closed: () => {
        this.#grid.focusFromHeading();
        this.#drawIfHeld();
      },
    });
  }
}
