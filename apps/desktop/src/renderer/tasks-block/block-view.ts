import {
  tasksBlockFilter,
  type Project,
  type Task,
  type TaskLabel,
  type TaskStatus,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import { el } from '../dom.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { STATUS_LABELS } from '../task-moves.ts';
import { blockTasks, boardColumns, listRows } from './block-tasks.ts';

/** What every block reads, shared by the blocks of a window. */
export interface BlockData {
  /** Every task, with ticks still on their way to the host applied. */
  tasks(): readonly Task[];
  /** False until tasks have loaded, so a block doesn't look empty meanwhile. */
  ready(): boolean;
  projects(): readonly Project[];
  labels(): readonly TaskLabel[];
  /** False until labels have loaded, so a chosen one doesn't look deleted. */
  labelsReady(): boolean;
}

export interface BlockViewOptions {
  dom: HTMLElement;
  filter: TasksBlockFilter;
  /** Saves a new filter in the page; the editor then calls `update`. */
  setFilter(filter: TasksBlockFilter): void;
  data: BlockData;
  /** Finishes or reopens `task`. */
  tick(task: Task, done: boolean): void;
  open(id: string): void;
}

export interface BlockView {
  update(filter: TasksBlockFilter): void;
  /** Draws the tasks again, after they changed. */
  draw(): void;
  /** Puts focus back on a control, such as a box, by its focus key. */
  focus(key: string): void;
  destroy(): void;
}

const STATUS_CHOICES: [TasksBlockFilter['status'], string][] = [
  ['open', 'Open'],
  ['any', 'Any status'],
  ['todo', STATUS_LABELS.todo],
  ['doing', STATUS_LABELS.doing],
  ['done', STATUS_LABELS.done],
];

/**
 * One tasks block: a row of filters, then the matching tasks as a list or
 * a board, each with a box to finish or reopen it and a button that opens
 * it. Redraws keep focus where it was, and wait while a pointer is down in
 * the block, so nothing moves under a click.
 */
export function createBlockView(options: BlockViewOptions): BlockView {
  const { dom, data } = options;
  let filter = options.filter;
  /** Tasks ticked here; they stay shown until the filter changes. */
  const kept = new Set<string>();
  /** The list's rows as last drawn, so kept ones keep their place. */
  let rows: string[] = [];
  let pressed = false;
  let drawLater = false;
  /** Gone from the page: a menu closing on the way out draws nothing. */
  let destroyed = false;

  const pickers = filterPickers(
    options,
    () => filter,
    () => draw(),
  );
  const head = el('div', { className: 'tasks-block-head' }, ...pickers.all);
  const body = el('div', { className: 'tasks-block-body' });
  const region = el('div', { className: 'tasks-block-region' }, head, body);
  region.setAttribute('role', 'group');

  dom.replaceChildren(region);

  const release = () => {
    if (!pressed) return;
    pressed = false;
    if (drawLater) draw();
  };
  // Only rows move under a click; a filter's menu may swallow the pointerup.
  body.addEventListener('pointerdown', () => (pressed = true));
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  const row = (task: Task) =>
    taskRow(task, filter.layout, {
      tick: (done) => {
        kept.add(task.id);
        options.tick(task, done);
      },
      open: () => options.open(task.id),
    });

  function list(tasks: Task[]): HTMLElement {
    const shown = listRows(tasks, rows, kept);
    rows = shown.map((task) => task.id);
    return el('ul', { className: 'tasks-block-list' }, ...shown.map(row));
  }

  function column(status: TaskStatus, tasks: Task[]): HTMLElement {
    const title = el('h3', {
      className: 'tasks-block-status',
      textContent: `${STATUS_LABELS[status]} · ${tasks.length}`,
    });
    const items = el(
      'ul',
      { className: 'tasks-block-list' },
      ...tasks.map(row),
    );
    return el('section', { className: 'tasks-block-column' }, title, items);
  }

  function content(): HTMLElement {
    if (!data.ready()) return note('Loading tasks…');
    const tasks = blockTasks(data.tasks(), filter, kept);
    if (tasks.length === 0) {
      rows = [];
      return note('No tasks match these filters.');
    }
    if (filter.layout === 'list') return list(tasks);
    rows = [];
    return el(
      'div',
      { className: 'tasks-block-board' },
      ...boardColumns(tasks, filter).map((c) => column(c.status, c.tasks)),
    );
  }

  function draw(): void {
    if (destroyed) return;
    if (pressed) {
      drawLater = true;
      return;
    }
    drawLater = false;
    pickers.fill();
    const active = document.activeElement;
    const focus =
      active instanceof HTMLElement && body.contains(active)
        ? active.dataset.focusKey
        : undefined;
    body.replaceChildren(content());
    dom.dataset.layout = filter.layout;
    region.setAttribute(
      'aria-label',
      filter.layout === 'board' ? 'Task board' : 'Task list',
    );
    if (focus) focusKey(focus);
  }

  function focusKey(key: string): void {
    body
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();
  }

  draw();
  return {
    update(next) {
      if (JSON.stringify(next) === JSON.stringify(filter)) return;
      filter = next;
      kept.clear();
      rows = [];
      draw();
    },
    draw,
    focus: focusKey,
    destroy() {
      destroyed = true;
      document.removeEventListener('pointerup', release);
      document.removeEventListener('pointercancel', release);
    },
  };
}

/** A task's row: a box to finish or reopen it, and a button to open it. */
function taskRow(
  task: Task,
  layout: TasksBlockFilter['layout'],
  actions: { tick(done: boolean): void; open(): void },
): HTMLLIElement {
  const done = el('input', { type: 'checkbox' });
  done.checked = task.status === 'done';
  done.dataset.focusKey = `${task.id}:done`;
  done.setAttribute(
    'aria-label',
    task.status === 'done' ? `Reopen ${task.key}` : `Finish ${task.key}`,
  );
  done.addEventListener('change', () => actions.tick(done.checked));
  const open = el(
    'button',
    { type: 'button', className: 'tasks-block-open' },
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', { className: 'tasks-block-title', textContent: task.title }),
  );
  open.dataset.focusKey = `${task.id}:open`;
  open.addEventListener('click', actions.open);
  const item = el('li', { className: 'tasks-block-task' }, done, open);
  item.dataset.status = task.status;
  // On a board the column says it.
  if (layout === 'list' && task.status !== 'todo') {
    item.append(
      el('span', {
        className: `badge status-${task.status}`,
        textContent: STATUS_LABELS[task.status],
      }),
    );
  }
  return item;
}

const note = (text: string) =>
  el('p', { className: 'tasks-block-note', textContent: text });

/**
 * The block's filters as pickers. Their choices are filled again on each
 * draw, except in the one whose menu is open, so the keys stay where they are.
 */
function filterPickers(
  { setFilter, data }: BlockViewOptions,
  current: () => TasksBlockFilter,
  redraw: () => void,
) {
  const picker = (name: string, key: keyof TasksBlockFilter) => {
    const element = createPicker({
      className: 'field small tasks-block-filter',
    });
    element.setAttribute('aria-label', name);
    element.addEventListener('change', () => {
      setFilter(tasksBlockFilter({ ...current(), [key]: element.value }));
      // A page that can't be edited keeps its filter: show that one again.
      redraw();
    });
    // Choices skipped while its menu was open are filled in once it closes,
    // after a pick has set its value and saved it.
    element.addEventListener('close', () => setTimeout(redraw, 0));
    return element;
  };
  const project = picker('Project', 'project');
  const status = picker('Status', 'status');
  const label = picker('Label', 'label');
  const epic = picker('Epic', 'epic');
  const layout = picker('Layout', 'layout');

  /** Sets `element`'s choices and value, naming a chosen one that is gone. */
  const fillOne = (
    element: Picker,
    choices: [string, string][],
    value: string,
    loaded: boolean,
  ) => {
    if (element.open) {
      // Its open menu stays, the keys where they are; only the value follows
      // an undo or another window.
      if (choices.some(([id]) => id === value)) element.value = value;
      return;
    }
    if (!choices.some(([id]) => id === value)) {
      choices.push([value, loaded ? 'Deleted' : 'Loading…']);
    }
    element.setChoices(choices.map(([id, text]) => ({ value: id, text })));
    element.value = value;
  };

  function fill(): void {
    const filter = current();
    const ready = data.ready();
    fillOne(
      project,
      [
        ['any', 'All projects'],
        ...data.projects().map((p): [string, string] => [p.id, p.name]),
      ],
      filter.project,
      ready,
    );
    fillOne(status, [...STATUS_CHOICES], filter.status, true);
    fillOne(
      label,
      [
        ['any', 'Any label'],
        ['none', 'No label'],
        ...data.labels().map((l): [string, string] => [l.id, l.name]),
      ],
      filter.label,
      data.labelsReady(),
    );
    const epics = data
      .tasks()
      .filter(
        (task) =>
          task.id === filter.epic ||
          (task.kind === 'epic' &&
            (filter.project === 'any' || task.projectId === filter.project)),
      );
    fillOne(
      epic,
      [
        ['any', 'Any epic'],
        ['none', 'No epic'],
        ...epics.map((t): [string, string] => [t.id, `${t.key} ${t.title}`]),
      ],
      filter.epic,
      ready,
    );
    fillOne(
      layout,
      [
        ['list', 'List'],
        ['board', 'Board'],
      ],
      filter.layout,
      true,
    );
  }

  return { all: [project, status, label, epic, layout], fill };
}
