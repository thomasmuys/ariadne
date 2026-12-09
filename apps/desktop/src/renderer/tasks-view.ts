import {
  TASK_STATUSES,
  type HostEvent,
  type PageRef,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';
import type * as Y from 'yjs';
import type { AriadneBridge } from '../ipc.ts';
import type { StarButton } from './shortcuts.ts';
import {
  createTaskDescriptions,
  type MountedEditor,
  type SaveState,
} from './task-descriptions.ts';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/** How the tasks are laid out: one list of sections, or one column per status. */
export type TasksLayout = 'list' | 'board';
export const LAYOUT_KEY = 'ariadne.tasks.layout';

/** Tasks per status, each in position order. */
export function groupByStatus(
  tasks: readonly Task[],
): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = { todo: [], doing: [], done: [] };
  for (const task of tasks) columns[task.status].push(task);
  for (const status of TASK_STATUSES) {
    columns[status].sort((a, b) => a.position - b.position);
  }
  return columns;
}

/**
 * The tasks after moving `id` to `index` within `status`, numbered the way
 * the host numbers them: the index counts the other tasks in that status, and
 * the column the task left closes its gap.
 */
export function planMove(
  tasks: readonly Task[],
  id: string,
  status: TaskStatus,
  index: number,
): Task[] {
  const moved = tasks.find((task) => task.id === id);
  if (!moved) return [...tasks];
  const columns = groupByStatus(tasks.filter((task) => task.id !== id));
  const target = columns[status];
  target.splice(Math.min(index, target.length), 0, { ...moved, status });
  const placed = new Map<string, Task>();
  for (const column of TASK_STATUSES) {
    columns[column].forEach((task, position) => {
      const same = task.position === position && task.status === column;
      placed.set(task.id, same ? task : { ...task, status: column, position });
    });
  }
  return tasks.map((task) => placed.get(task.id) ?? task);
}

/**
 * Where a card dropped at height `y` lands, given the vertical middles of the
 * other cards in that column, top to bottom.
 */
export function dropIndex(middles: readonly number[], y: number): number {
  let index = 0;
  while (index < middles.length && (middles[index] ?? 0) < y) index += 1;
  return index;
}

export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  onError: (error: unknown) => void;
  /** Shows a task's description in an editor inside `element`. */
  mountEditor(element: HTMLElement, doc: Y.Doc): MountedEditor;
  /** Remembers the list or board choice. Defaults to `localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Stars the open task; shown next to its title. */
  starButton?: StarButton;
  /** Called with the task the detail pane shows, or undefined when it closes. */
  onTaskShown?(id: string | undefined): void;
  /** Called after this view renamed or deleted a task. */
  onTasksChanged?(): void;
  /** Opens a page that mentions the open task. */
  openPage?: (id: string) => void;
  /** Called with the tasks whenever the view's copy of them changes. */
  onTasks?: (tasks: readonly Task[]) => void;
}

export interface TasksView {
  /** Loads the tasks and shows the view, with `taskId` open if given. */
  show(taskId?: string): Promise<void>;
  /** Hides the view and closes the open task, saving its description. */
  hide(): void;
  readonly visible: boolean;
  /** Fetches the tasks again, for example after a reconnect. */
  refresh(): Promise<void>;
  /** Sends pending description edits now. Resolves false if any failed. */
  saveNow(): Promise<boolean>;
  /** After a reconnect, merges in description changes made while away. */
  catchUp(): Promise<void>;
}

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Saved',
  pending: 'Editing…',
  saving: 'Saving…',
  failed: 'Not saved yet, will retry',
};

/**
 * The tasks, as a list or a board. The list has one section per status and
 * per task a checkbox to finish or reopen it, its title (edited in place), a
 * status menu and a delete button that asks twice. The board has one column
 * per status with cards that move by dragging or with Alt and the arrow keys.
 * Both share a field to add tasks; the choice between them is remembered.
 */
export function createTasksView({
  root,
  api,
  onError,
  mountEditor,
  storage = localStorage,
  starButton,
  onTaskShown,
  onTasksChanged,
  openPage = () => {},
  onTasks = () => {},
}: TasksViewOptions): TasksView {
  let tasks: Task[] = [];
  /** Titles typed but not stored yet, by task id; kept over refreshed ones. */
  const typing = new Map<string, string>();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts lists asked for, so an older answer never replaces a newer one. */
  let requested = 0;
  /** Counts changes this view made, to spot lists fetched before one landed. */
  let changes = 0;

  let layout: TasksLayout = 'list';
  try {
    if (storage.getItem(LAYOUT_KEY) === 'board') layout = 'board';
  } catch {
    // Storage unavailable: start on the list.
  }
  /** The card being dragged, if any. */
  let dragging: string | undefined;
  /** A redraw asked for mid-drag; it waits so the dragged card stays put. */
  let renderLater = false;
  /** Moves sent and not answered yet; only the last answer is applied. */
  let movesInFlight = 0;

  const heading = document.createElement('h1');
  heading.textContent = 'Tasks';
  const layoutSwitch = document.createElement('div');
  layoutSwitch.className = 'task-layouts';
  layoutSwitch.setAttribute('role', 'group');
  layoutSwitch.setAttribute('aria-label', 'Layout');
  const layoutButtons = (['list', 'board'] as const).map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layout = value;
    button.textContent = value === 'list' ? 'List' : 'Board';
    button.addEventListener('click', () => setLayout(value));
    return button;
  });
  layoutSwitch.append(...layoutButtons);
  const top = document.createElement('div');
  top.className = 'task-top';
  top.append(heading, layoutSwitch);
  const add = document.createElement('input');
  add.className = 'new-task';
  add.placeholder = 'Add a task and press Enter';
  add.setAttribute('aria-label', 'New task');
  add.maxLength = 500;
  const sections = document.createElement('div');
  sections.className = 'task-sections';
  const board = document.createElement('div');
  board.className = 'task-board';
  const hint = document.createElement('p');
  hint.id = 'task-board-hint';
  hint.className = 'task-board-hint';
  hint.textContent =
    'Drag cards to move them, or press Alt and an arrow key on a selected card.';
  // Says where a card went after a keyboard move.
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  const listPane = document.createElement('div');
  listPane.className = 'task-list';
  listPane.append(top, add, sections, hint, board, announcer);

  // A drag the card never hears the end of (its element went away, or the
  // system cancelled it) must not leave the view frozen.
  const stray = () => {
    if (dragging) endDrag();
  };
  document.addEventListener('dragend', stray, true);
  document.addEventListener('drop', () => setTimeout(stray, 0), true);
  document.addEventListener('pointerdown', stray, true);

  // One open task: its title, status and description.
  const detail = document.createElement('article');
  detail.className = 'task-detail';
  detail.hidden = true;
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'task-back';
  back.textContent = '← Tasks';
  const detailKey = document.createElement('span');
  detailKey.className = 'task-key';
  const detailTitle = document.createElement('input');
  detailTitle.className = 'task-detail-title';
  detailTitle.placeholder = 'Untitled';
  detailTitle.maxLength = 500;
  detailTitle.dataset.focusKey = 'detail:title';
  const detailStatus = statusSelect();
  detailStatus.dataset.focusKey = 'detail:status';
  const saveState = document.createElement('span');
  saveState.className = 'save-state';
  saveState.setAttribute('role', 'status');
  const head = document.createElement('div');
  head.className = 'task-detail-head';
  head.append(back, detailKey, detailTitle);
  if (starButton) head.append(starButton.element);
  head.append(detailStatus, saveState);
  const descriptionLabel = document.createElement('h2');
  descriptionLabel.textContent = 'Description';
  const editorHost = document.createElement('div');
  editorHost.className = 'task-description';
  // The pages that mention the open task with a chip.
  const mentions = document.createElement('section');
  mentions.className = 'task-mentions';
  mentions.hidden = true;
  const mentionsLabel = document.createElement('h2');
  mentionsLabel.textContent = 'Mentioned in';
  const mentionsList = document.createElement('ul');
  mentions.append(mentionsLabel, mentionsList);
  detail.append(head, descriptionLabel, editorHost, mentions);
  root.replaceChildren(listPane, detail);

  const run = (work: Promise<unknown>) => void work.catch(onError);

  const descriptions = createTaskDescriptions({
    api,
    mountEditor: (doc) => mountEditor(editorHost, doc),
    onSaveState: (state) => {
      saveState.dataset.state = state;
      saveState.textContent = SAVE_LABELS[state];
    },
    onError,
  });
  /** The task shown in the detail pane; set before its description loads. */
  let openId: string | undefined;

  add.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = add.value.trim();
    if (!title) return;
    event.preventDefault();
    add.value = '';
    run(
      api.call('tasks.create', { title }).then((task) => {
        changes += 1;
        tasks = [...tasks.filter((t) => t.id !== task.id), task];
        render();
      }),
    );
  });

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    let listed: Task[];
    let before: number;
    do {
      before = changes;
      listed = await api.call('tasks.list');
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before !== changes && ticket === requested);
    if (ticket !== requested) return;
    tasks = listed;
    for (const id of typing.keys()) {
      if (!tasks.some((task) => task.id === id)) typing.delete(id);
    }
    render();
  }

  api.onHostEvent((event: HostEvent) => {
    if (
      openId &&
      ((event.event === 'taskMentions.changed' &&
        event.data.ids.includes(openId)) ||
        event.event === 'pages.changed')
    ) {
      // Pages that mention it were edited, renamed or deleted.
      run(loadMentions());
    }
    if (event.event !== 'tasks.changed') return;
    // A burst of changes needs only one list.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => run(refresh()), 100);
  });

  /** Applies tasks the host returned after a change. */
  function merge(changed: readonly Task[]): void {
    changes += 1;
    const byId = new Map(changed.map((task) => [task.id, task]));
    tasks = tasks.map((task) => byId.get(task.id) ?? task);
    render();
  }

  /**
   * Moves a task to `index` within `status` (the end if left out). The view
   * shows the move at once; the host's answer, or a fresh list if it fails,
   * settles it.
   */
  function move(id: string, status: TaskStatus, index?: number): void {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const others = groupByStatus(tasks)[status].filter((t) => t.id !== id);
    const at = Math.min(index ?? others.length, others.length);
    const now = groupByStatus(tasks)[task.status].indexOf(task);
    if (task.status === status && (index === undefined || now === at)) return;
    changes += 1;
    tasks = planMove(tasks, id, status, at);
    render();
    movesInFlight += 1;
    api.call('tasks.move', { id, status, index: at }).then(
      (changed) => {
        movesInFlight -= 1;
        // A later move is already on screen; its own answer comes next.
        if (movesInFlight === 0) merge(changed);
        else changes += 1;
      },
      (error: unknown) => {
        movesInFlight -= 1;
        announcer.textContent = `Could not move ${task.key}.`;
        onError(error);
        run(refresh());
      },
    );
  }

  /** Moves a card with Alt and an arrow key, and says where it went. */
  function nudge(task: Task, key: string): boolean {
    const columns = groupByStatus(tasks);
    const index = columns[task.status].findIndex((t) => t.id === task.id);
    const column = TASK_STATUSES.indexOf(task.status);
    let status = task.status;
    let to: number;
    if (key === 'ArrowUp') to = index - 1;
    else if (key === 'ArrowDown') to = index + 1;
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const next = TASK_STATUSES[column + (key === 'ArrowLeft' ? -1 : 1)];
      if (!next) return true;
      status = next;
      to = Math.min(index, columns[next].length);
    } else return false;
    if (status === task.status && (to < 0 || to >= columns[status].length)) {
      return true;
    }
    move(task.id, status, to);
    const count = groupByStatus(tasks)[status].length;
    announcer.textContent = `${task.key} moved to ${STATUS_LABELS[status]}, ${to + 1} of ${count}.`;
    return true;
  }

  /** Puts focus on another card with a plain arrow key. */
  function step(task: Task, key: string): boolean {
    const columns = groupByStatus(tasks);
    const index = columns[task.status].findIndex((t) => t.id === task.id);
    const column = TASK_STATUSES.indexOf(task.status);
    let target: Task | undefined;
    if (key === 'ArrowUp') target = columns[task.status][index - 1];
    else if (key === 'ArrowDown') target = columns[task.status][index + 1];
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      // The nearest card in the next column that has any.
      const delta = key === 'ArrowLeft' ? -1 : 1;
      for (let c = column + delta; !target && TASK_STATUSES[c]; c += delta) {
        const cards = columns[TASK_STATUSES[c] as TaskStatus];
        target = cards[Math.min(index, cards.length - 1)];
      }
    } else return false;
    // Nothing there: let the key scroll the page as usual.
    if (!target) return false;
    focusKey(`${target.id}:open`);
    return true;
  }

  function focusKey(key: string): void {
    root
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();
  }

  function setLayout(value: TasksLayout): void {
    if (layout === value) return;
    layout = value;
    try {
      storage.setItem(LAYOUT_KEY, value);
    } catch {
      // Not remembered, but the switch still works.
    }
    render();
  }

  /** Stores the title typed for `id`, if it differs from the stored one. */
  function commitTitle(id: string): void {
    const title = typing.get(id);
    const task = tasks.find((t) => t.id === id);
    if (title === undefined || !task) return;
    if (title === task.title) {
      typing.delete(id);
      return;
    }
    run(
      api.call('tasks.rename', { id, title }).then((renamed) => {
        if (typing.get(id) === title) typing.delete(id);
        merge([renamed]);
        onTasksChanged?.();
      }),
    );
  }

  function remove(button: HTMLButtonElement, task: Task): void {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Delete?';
      button.setAttribute('aria-label', `Press again to delete ${task.key}`);
      setTimeout(() => {
        button.dataset.armed = 'false';
        button.textContent = '×';
        button.setAttribute('aria-label', `Delete ${task.key}`);
      }, 3000);
      return;
    }
    run(
      api.call('tasks.delete', { id: task.id }).then(() => {
        changes += 1;
        typing.delete(task.id);
        descriptions.forget(task.id);
        onTasksChanged?.();
        // Keep keyboard users in place: the next row, else the one before.
        const column = groupByStatus(tasks)[task.status];
        const at = column.findIndex((t) => t.id === task.id);
        const neighbour = column[at + 1] ?? column[at - 1];
        tasks = tasks.filter((t) => t.id !== task.id);
        render();
        const target = neighbour
          ? root.querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(`${neighbour.id}:title`)}"]`,
            )
          : add;
        target?.focus();
      }),
    );
  }

  let mentionsSequence = 0;

  /** Fetches and shows the pages that mention the open task. */
  async function loadMentions(): Promise<void> {
    const sequence = ++mentionsSequence;
    const id = openId;
    if (!id) return showMentions([]);
    let pages: PageRef[];
    try {
      pages = await api.call('tasks.mentions', { id });
    } catch {
      // The host went away: keep what is shown; reconnecting refreshes it.
      return;
    }
    if (sequence !== mentionsSequence || openId !== id) return;
    showMentions(pages);
  }

  function showMentions(pages: readonly PageRef[]): void {
    mentions.hidden = pages.length === 0;
    mentionsList.replaceChildren(
      ...pages.map(({ id, title }) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = title || 'Untitled';
        button.addEventListener('click', () => openPage(id));
        item.append(button);
        return item;
      }),
    );
  }

  /** Shows a task's title, status and description in place of the list. */
  async function openTask(id: string): Promise<void> {
    openId = id;
    listPane.hidden = true;
    detail.hidden = false;
    renderDetail();
    starButton?.show(id);
    onTaskShown?.(id);
    // Whatever another task showed goes at once; this one's list follows.
    showMentions([]);
    run(loadMentions());
    try {
      await descriptions.open(id);
    } catch (error) {
      if (openId === id) closeTask();
      throw error;
    }
    if (openId === id && descriptions.openId === id) descriptions.focus();
  }

  /** Back to the list. The description is saved on its way out. */
  function closeTask(): void {
    const was = openId;
    // Escape hides the title before its blur runs: store what was typed now.
    if (was && document.activeElement === detailTitle) {
      typing.set(was, detailTitle.value);
      commitTitle(was);
    }
    openId = undefined;
    mentionsSequence += 1;
    showMentions([]);
    detail.hidden = true;
    listPane.hidden = false;
    starButton?.show(undefined);
    onTaskShown?.(undefined);
    run(descriptions.close());
    const row = was
      ? root.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(`${was}:open`)}"]`,
        )
      : undefined;
    (row ?? add).focus();
  }

  back.addEventListener('click', closeTask);
  detail.addEventListener('keydown', (event) => {
    // Escape in the title or status goes back; in the text it stays put.
    if (event.key === 'Escape' && !editorHost.contains(event.target as Node)) {
      event.preventDefault();
      closeTask();
    }
  });
  detailTitle.addEventListener('input', () => {
    if (openId) typing.set(openId, detailTitle.value);
  });
  detailTitle.addEventListener('blur', () => {
    if (!openId) return;
    typing.set(openId, detailTitle.value);
    commitTitle(openId);
  });
  detailTitle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      descriptions.focus();
    }
  });
  detailStatus.addEventListener('change', () => {
    const task = tasks.find((t) => t.id === openId);
    if (task) move(task.id, detailStatus.value as TaskStatus);
  });

  function renderDetail(): void {
    if (!openId) return;
    const task = tasks.find((t) => t.id === openId);
    if (!task) return;
    detailKey.textContent = task.key;
    detailTitle.setAttribute('aria-label', `${task.key} title`);
    detailStatus.setAttribute('aria-label', `${task.key} status`);
    // Never overwrite what the user is typing.
    if (document.activeElement !== detailTitle) {
      detailTitle.value = typing.get(task.id) ?? task.title;
    }
    detailStatus.value = task.status;
  }

  function render(): void {
    onTasks(tasks);
    if (dragging) {
      renderLater = true;
      return;
    }
    renderLater = false;
    if (openId && !tasks.some((task) => task.id === openId)) {
      // Deleted elsewhere: there is nothing left to save its text to.
      descriptions.forget(openId);
      closeTask();
    }
    renderDetail();
    // Keep the caret where it was if the user is typing in a row.
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
    // Only text fields have a caret; a checkbox throws on setSelectionRange.
    const selection =
      active instanceof HTMLInputElement && active.selectionStart !== null
        ? [active.selectionStart, active.selectionEnd]
        : undefined;

    root.dataset.layout = layout;
    for (const button of layoutButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.layout === layout),
      );
    }
    sections.hidden = layout !== 'list';
    hint.hidden = layout !== 'board';
    board.hidden = layout !== 'board';
    const columns = groupByStatus(tasks);
    sections.replaceChildren(
      ...(layout === 'list'
        ? TASK_STATUSES.map((s) => section(s, columns[s]))
        : []),
    );
    board.replaceChildren(
      ...(layout === 'board'
        ? TASK_STATUSES.map((s) => boardColumn(s, columns[s]))
        : []),
    );

    if (focus) {
      const target = root.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(focus)}"]`,
      );
      target?.focus();
      if (target instanceof HTMLInputElement && selection) {
        target.setSelectionRange(selection[0] ?? null, selection[1] ?? null);
      }
    }
  }

  function section(status: TaskStatus, rows: Task[]): HTMLElement {
    const section = document.createElement('section');
    section.className = 'task-status';
    section.dataset.status = status;
    const title = document.createElement('h2');
    title.id = `tasks-${status}`;
    title.textContent = `${STATUS_LABELS[status]} (${rows.length})`;
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    list.append(...rows.map(row));
    section.append(title, list);
    return section;
  }

  function boardColumn(status: TaskStatus, cards: Task[]): HTMLElement {
    const column = document.createElement('section');
    column.className = 'task-column';
    column.dataset.status = status;
    const title = document.createElement('h2');
    title.id = `board-${status}`;
    title.textContent = `${STATUS_LABELS[status]} (${cards.length})`;
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    list.append(...cards.map(card));
    column.append(title, list);

    const marker = document.createElement('li');
    marker.className = 'drop-marker';
    marker.setAttribute('aria-hidden', 'true');
    /** Where the dragged card would land at height `y`. */
    const indexAt = (y: number) => {
      const others = [
        ...list.querySelectorAll<HTMLElement>('li.task-card'),
      ].filter((li) => li.dataset.id !== dragging);
      const index = dropIndex(
        others.map((li) => {
          const box = li.getBoundingClientRect();
          return box.top + box.height / 2;
        }),
        y,
      );
      return { index, before: others[index] };
    };
    column.addEventListener('dragover', (event) => {
      if (!dragging) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const other of root.querySelectorAll('.drop-marker')) {
        if (other !== marker) other.remove();
      }
      const { before } = indexAt(event.clientY);
      if (before) list.insertBefore(marker, before);
      else list.append(marker);
    });
    column.addEventListener('dragleave', (event) => {
      // Crossing into a card inside the column keeps the marker.
      const to = event.relatedTarget as Node | null;
      if (to && !column.contains(to)) marker.remove();
    });
    column.addEventListener('drop', (event) => {
      if (!dragging) return;
      event.preventDefault();
      const id = dragging;
      // The cards on screen may be older than `tasks` (redraws wait for the
      // drop), so land before the card the marker showed, wherever it is now.
      const beforeId = indexAt(event.clientY).before?.dataset.id;
      endDrag();
      const others = groupByStatus(tasks)[status].filter((t) => t.id !== id);
      const at = others.findIndex((t) => t.id === beforeId);
      move(id, status, at < 0 ? others.length : at);
    });
    return column;
  }

  /** Ends a drag and draws anything that changed while it went on. */
  function endDrag(): void {
    dragging = undefined;
    for (const marker of root.querySelectorAll('.drop-marker')) marker.remove();
    for (const li of root.querySelectorAll('.task-card.dragging')) {
      li.classList.remove('dragging');
    }
    if (renderLater) render();
  }

  function card(task: Task): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'task-card';
    item.dataset.id = task.id;
    item.draggable = true;
    item.addEventListener('dragstart', (event) => {
      dragging = task.id;
      item.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', `${task.key} ${task.title}`);
      }
    });
    item.addEventListener('dragend', () => {
      if (dragging) endDrag();
    });

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'task-card-open';
    open.dataset.focusKey = `${task.id}:open`;
    open.setAttribute('aria-describedby', hint.id);
    open.setAttribute(
      'aria-keyshortcuts',
      'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight',
    );
    const key = document.createElement('span');
    key.className = 'task-key';
    key.textContent = task.key;
    const title = document.createElement('span');
    title.className = 'task-card-title';
    title.textContent = typing.get(task.id) ?? task.title;
    if (!title.textContent) {
      title.textContent = 'Untitled';
      title.dataset.empty = 'true';
    }
    open.append(key, title);
    open.addEventListener('click', () => run(openTask(task.id)));
    open.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const handled = event.altKey
        ? nudge(task, event.key)
        : step(task, event.key);
      if (handled) event.preventDefault();
    });

    item.append(open);
    return item;
  }

  function row(task: Task): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'task';
    item.dataset.id = task.id;

    const done = document.createElement('input');
    done.type = 'checkbox';
    done.checked = task.status === 'done';
    done.dataset.focusKey = `${task.id}:done`;
    done.setAttribute(
      'aria-label',
      task.status === 'done' ? `Reopen ${task.key}` : `Finish ${task.key}`,
    );
    done.addEventListener('change', () =>
      move(task.id, done.checked ? 'done' : 'todo'),
    );

    const key = document.createElement('button');
    key.type = 'button';
    key.className = 'task-key task-open';
    key.textContent = task.key;
    key.title = 'Open task';
    key.dataset.focusKey = `${task.id}:open`;
    key.setAttribute('aria-label', `Open ${task.key}`);
    key.addEventListener('click', () => run(openTask(task.id)));

    const title = document.createElement('input');
    title.className = 'task-title';
    title.value = typing.get(task.id) ?? task.title;
    title.placeholder = 'Untitled';
    title.maxLength = 500;
    title.dataset.focusKey = `${task.id}:title`;
    title.setAttribute('aria-label', `${task.key} title`);
    title.addEventListener('input', () => typing.set(task.id, title.value));
    // Commit on blur, not change: a row redrawn while typing gets a new
    // input whose value was set in code, so change would never fire.
    title.addEventListener('blur', () => {
      if (!title.isConnected) return;
      typing.set(task.id, title.value);
      commitTitle(task.id);
    });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) title.blur();
      if (event.key === 'Escape') {
        typing.delete(task.id);
        title.value = task.title;
        title.blur();
      }
    });

    const status = statusSelect();
    status.value = task.status;
    status.dataset.focusKey = `${task.id}:status`;
    status.setAttribute('aria-label', `${task.key} status`);
    status.addEventListener('change', () =>
      move(task.id, status.value as TaskStatus),
    );

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.textContent = '×';
    del.dataset.focusKey = `${task.id}:delete`;
    del.setAttribute('aria-label', `Delete ${task.key}`);
    del.addEventListener('click', () => remove(del, task));

    item.append(done, key, title, status, del);
    return item;
  }

  return {
    async show(taskId) {
      stray();
      root.hidden = false;
      await refresh();
      if (taskId && tasks.some((task) => task.id === taskId)) {
        await openTask(taskId);
      } else if (!openId) {
        add.focus();
      } else {
        onTaskShown?.(openId);
      }
    },
    hide() {
      root.hidden = true;
      if (openId) closeTask();
    },
    get visible() {
      return !root.hidden;
    },
    async refresh() {
      await refresh();
      if (openId) await loadMentions();
    },
    saveNow: () => descriptions.saveNow(),
    catchUp: () => descriptions.catchUp(),
  };
}

function statusSelect(): HTMLSelectElement {
  const select = document.createElement('select');
  for (const value of TASK_STATUSES) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = STATUS_LABELS[value];
    select.append(option);
  }
  return select;
}
