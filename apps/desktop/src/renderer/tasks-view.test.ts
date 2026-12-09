// @vitest-environment happy-dom
import type {
  HostEvent,
  PageRef,
  Task,
  TaskLabel,
  TaskStatus,
} from '@ariadne/contracts';
import { toBase64 } from '@ariadne/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createTasksView,
  dropIndex,
  groupByStatus,
  LAYOUT_KEY,
  planMove,
  planMoveWithSubtasks,
  type TasksViewOptions,
} from './tasks-view.ts';

let next = 1;
function task(title: string, status: TaskStatus, position: number): Task {
  const n = next++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
    status,
    position,
    priority: 'none',
    dueDate: null,
    labels: [],
    kind: 'task',
    parentId: null,
    doneAt: null,
    projectId: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

/** A fake host that keeps tasks the way the real one does. */
function setup(
  initial: Task[],
  stored = new Map<string, string>(),
  extra: Partial<TasksViewOptions> = {},
) {
  document.body.innerHTML = '<section id="tasks" hidden></section>';
  let tasks = [...initial];
  let labels: TaskLabel[] = [];
  const calls: { method: string; params: unknown }[] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  const mounted: string[] = [];
  const errors: unknown[] = [];
  const mentioned = new Map<string, PageRef[]>();
  const openPage = vi.fn();
  const onTasks = vi.fn();
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const p = params as {
        id: string;
        title: string;
        status: TaskStatus;
        index: number;
        name: string;
        color: TaskLabel['color'];
        priority?: Task['priority'];
        dueDate?: string | null;
        labels?: string[];
        kind?: Task['kind'];
        parentId?: string | null;
        projectId?: string | null;
        subtasks?: 'done' | 'open';
      };
      switch (method) {
        case 'tasks.list':
          return tasks;
        case 'taskLabels.list':
          return labels;
        case 'taskLabels.create': {
          const label: TaskLabel = {
            id: `00000000-0000-4000-9000-${String(labels.length + 1).padStart(12, '0')}`,
            name: p.name,
            color: p.color ?? 'blue',
          };
          labels = [...labels, label];
          return label;
        }
        case 'taskLabels.update':
          labels = labels.map((l) =>
            l.id === p.id ? { ...l, color: p.color } : l,
          );
          return labels.find((l) => l.id === p.id);
        case 'taskLabels.delete':
          labels = labels.filter((l) => l.id !== p.id);
          tasks = tasks.map((t) => ({
            ...t,
            labels: t.labels.filter((l) => l !== p.id),
          }));
          return { deleted: p.id };
        case 'tasks.setFields': {
          tasks = tasks.map((t) =>
            t.id === p.id
              ? {
                  ...t,
                  ...(p.priority === undefined ? {} : { priority: p.priority }),
                  ...(p.dueDate === undefined ? {} : { dueDate: p.dueDate }),
                  ...(p.labels === undefined ? {} : { labels: p.labels }),
                  ...(p.kind === undefined ? {} : { kind: p.kind }),
                  ...(p.parentId === undefined ? {} : { parentId: p.parentId }),
                  ...(p.projectId === undefined
                    ? {}
                    : { projectId: p.projectId }),
                }
              : t,
          );
          return tasks.find((t) => t.id === p.id);
        }
        case 'tasks.create': {
          const created = {
            ...task(p.title, 'todo', 99),
            kind: p.kind ?? 'task',
            parentId: p.parentId ?? null,
            projectId: p.projectId ?? null,
          };
          tasks.push(created);
          return created;
        }
        case 'tasks.rename': {
          tasks = tasks.map((t) =>
            t.id === p.id ? { ...t, title: p.title } : t,
          );
          return tasks.find((t) => t.id === p.id);
        }
        case 'tasks.move': {
          const before = tasks;
          tasks = planMoveWithSubtasks(
            tasks,
            p.id,
            p.status,
            p.index,
            p.subtasks,
          );
          return tasks.filter((t, i) => t !== before[i]);
        }
        case 'tasks.delete':
          tasks = tasks.filter((t) => t.id !== p.id);
          return { deleted: p.id };
        case 'tasks.load':
          return { state: toBase64(Y.encodeStateAsUpdate(new Y.Doc())) };
        case 'tasks.update':
          return { updatedAt: '2026-12-09T00:00:00.000Z' };
        case 'tasks.mentions':
          return mentioned.get(p.id) ?? [];
      }
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (l: (event: HostEvent) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const root = document.querySelector<HTMLElement>('#tasks')!;
  const view = createTasksView({
    root,
    api: api as never,
    onError: (error) => errors.push(error),
    openPage,
    onTasks,
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => void stored.set(key, value),
    },
    mountEditor: (element, doc) => {
      const text = doc.getText('test');
      mounted.push(element.className);
      element.textContent = text.toString();
      return {
        destroy: () => {
          mounted.pop();
          element.replaceChildren();
        },
        focus: () => {},
        applyAiUpdate: (update) => Y.applyUpdate(doc, update),
      };
    },
    ...extra,
  });
  const rows = (status: TaskStatus) =>
    [
      ...root.querySelectorAll<HTMLLIElement>(
        `[data-status="${status}"] li.task`,
      ),
    ].map((li) => li.querySelector<HTMLInputElement>('.task-title')!.value);
  const rowOf = (title: string) =>
    [...root.querySelectorAll<HTMLLIElement>('li.task')].find(
      (li) =>
        li.querySelector<HTMLInputElement>('.task-title')!.value === title,
    )!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cards = (status: TaskStatus) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        `.task-column[data-status="${status}"] .task-card-title`,
      ),
    ].map((span) => span.textContent);
  const cardOf = (title: string) =>
    [...root.querySelectorAll<HTMLLIElement>('li.task-card')].find(
      (li) => li.querySelector('.task-card-title')!.textContent === title,
    )!;
  return {
    cards,
    cardOf,
    stored,
    api,
    root,
    view,
    calls,
    errors,
    rows,
    rowOf,
    settle,
    mounted,
    emit: (event: HostEvent) => {
      for (const l of listeners) l(event);
    },
    setTasks: (list: Task[]) => (tasks = list),
    setLabels: (list: TaskLabel[]) => (labels = list),
    mentioned,
    openPage,
    onTasks,
  };
}

afterEach(() => vi.useRealTimers());

describe('groupByStatus', () => {
  it('splits tasks by status in position order', () => {
    const b = task('B', 'todo', 1);
    const a = task('A', 'todo', 0);
    const c = task('C', 'done', 0);
    expect(groupByStatus([b, c, a])).toEqual({
      todo: [a, b],
      doing: [],
      done: [c],
    });
  });
});

describe('planMove', () => {
  const titles = (tasks: Task[]) => {
    const columns = groupByStatus(tasks);
    return {
      todo: columns.todo.map((t) => t.title),
      doing: columns.doing.map((t) => t.title),
      done: columns.done.map((t) => t.title),
    };
  };

  it('numbers tasks the way the host does', () => {
    const a = task('A', 'todo', 0);
    const start = [a, task('B', 'todo', 1), task('C', 'todo', 2)];
    const x = task('X', 'done', 0);
    let tasks = planMove([...start, x], a.id, 'todo', 2);
    expect(titles(tasks).todo).toEqual(['B', 'C', 'A']);

    tasks = planMove(tasks, a.id, 'done', 0);
    expect(titles(tasks)).toEqual({
      todo: ['B', 'C'],
      doing: [],
      done: ['A', 'X'],
    });
    expect(tasks.map((t) => t.position)).toEqual([0, 0, 1, 1]);
    // Tasks that did not move keep their object.
    expect(planMove(tasks, a.id, 'done', 0)).toEqual(tasks);
    expect(planMove(tasks, a.id, 'done', 0)[3]).toBe(tasks[3]);

    // An index past the end means the end.
    expect(titles(planMove(tasks, a.id, 'doing', 99)).doing).toEqual(['A']);
  });
});

describe('dropIndex', () => {
  it('counts the cards whose middle is above the pointer', () => {
    expect(dropIndex([], 50)).toBe(0);
    expect(dropIndex([10, 30, 50], 5)).toBe(0);
    expect(dropIndex([10, 30, 50], 31)).toBe(2);
    expect(dropIndex([10, 30, 50], 90)).toBe(3);
  });
});

/** Fires a drag event at `target` with the pointer at height `y`. */
function drag(type: string, target: Element, y = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientY: y, dataTransfer: null });
  target.dispatchEvent(event);
  return event;
}

/** Gives each card a height of 20px, stacked from the top of its column. */
function stackCards(root: HTMLElement): void {
  for (const list of root.querySelectorAll('.task-column ul')) {
    [...list.querySelectorAll<HTMLElement>('li.task-card')].forEach((li, i) => {
      li.getBoundingClientRect = () =>
        ({ top: i * 20, height: 20, bottom: i * 20 + 20 }) as DOMRect;
    });
  }
}

describe('board', () => {
  it('switches between list and board and remembers the choice', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'done', 0)]);
    await t.view.show();
    expect(t.root.dataset.layout).toBe('list');
    expect(t.root.querySelector('.task-board')!.children).toHaveLength(0);

    const boardButton = t.root.querySelector<HTMLButtonElement>(
      '[data-layout="board"]',
    )!;
    boardButton.click();
    expect(boardButton.getAttribute('aria-pressed')).toBe('true');
    expect(t.root.querySelector('li.task')).toBeNull();
    expect(t.cards('todo')).toEqual(['A']);
    expect(t.cards('doing')).toEqual([]);
    expect(t.cards('done')).toEqual(['B']);
    expect(t.stored.get(LAYOUT_KEY)).toBe('board');

    // A new window starts on the board.
    const again = setup([task('C', 'doing', 0)], t.stored);
    await again.view.show();
    expect(again.cards('doing')).toEqual(['C']);
  });

  it('moves a card by dragging it, and the list shows it there', async () => {
    const t = setup(
      [
        task('A', 'todo', 0),
        task('B', 'todo', 1),
        task('X', 'done', 0),
        task('Y', 'done', 1),
      ],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    stackCards(t.root);
    const done = t.root.querySelector('.task-column[data-status="done"]')!;

    drag('dragstart', t.cardOf('A'));
    expect(t.cardOf('A').classList.contains('dragging')).toBe(true);
    const over = drag('dragover', done.querySelector('ul')!, 25);
    expect(over.defaultPrevented).toBe(true);
    // The marker sits between X and Y.
    expect(
      [...done.querySelectorAll('li')].map((li) => li.className.split(' ')[0]),
    ).toEqual(['task-card', 'drop-marker', 'task-card']);
    drag('drop', done.querySelector('ul')!, 25);
    drag('dragend', t.cardOf('A'));

    // Shown at once, before the host answers.
    expect(t.cards('done')).toEqual(['X', 'A', 'Y']);
    expect(t.root.querySelector('.drop-marker')).toBeNull();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'done', index: 1 },
    });
    expect(t.cards('todo')).toEqual(['B']);
    expect(t.cards('done')).toEqual(['X', 'A', 'Y']);

    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    expect(t.rows('done')).toEqual(['X', 'A', 'Y']);
    expect(t.errors).toEqual([]);
  });

  it('reorders within a column and ignores drops back in place', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1), task('C', 'todo', 2)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    stackCards(t.root);
    const list = t.root.querySelector('.task-column[data-status="todo"] ul')!;

    // Back where it was: nothing is sent.
    drag('dragstart', t.cardOf('B'));
    drag('drop', list, 15);
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);

    stackCards(t.root);
    drag('dragstart', t.cardOf('A'));
    drag('drop', list, 100);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'todo', index: 2 },
    });
    expect(t.cards('todo')).toEqual(['B', 'C', 'A']);
  });

  it('waits with changes from elsewhere until the drag ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('A', 'todo', 0)], new Map([[LAYOUT_KEY, 'board']]));
    await t.view.show();
    const card = t.cardOf('A');
    drag('dragstart', card);
    t.setTasks([
      ...((await t.api.call('tasks.list')) as Task[]),
      task('New', 'doing', 0),
    ]);
    t.emit({ type: 'event', event: 'tasks.changed', data: {} });
    await vi.advanceTimersByTimeAsync(150);
    // The dragged card is still the same element.
    expect(card.isConnected).toBe(true);
    expect(t.cards('doing')).toEqual([]);
    drag('dragend', card);
    expect(t.cards('doing')).toEqual(['New']);
  });

  it('moves the focused card with Alt and the arrow keys', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1), task('X', 'doing', 0)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    const press = (key: string, altKey = true) => {
      const target = document.activeElement!;
      const event = new KeyboardEvent('keydown', {
        key,
        altKey,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event;
    };
    const open = (title: string) =>
      t.cardOf(title).querySelector<HTMLButtonElement>('.task-card-open')!;
    open('A').focus();

    expect(press('ArrowDown').defaultPrevented).toBe(true);
    expect(t.cards('todo')).toEqual(['B', 'A']);
    expect(document.activeElement).toBe(open('A'));

    press('ArrowRight');
    expect(t.cards('doing')).toEqual(['X', 'A']);
    expect(document.activeElement).toBe(open('A'));
    expect(t.root.querySelector('[role="status"]')!.textContent).toMatch(
      /^T-\d+ moved to Doing, 2 of 2\.$/,
    );

    press('ArrowUp');
    press('ArrowRight');
    await t.settle();
    expect(t.cards('doing')).toEqual(['X']);
    expect(t.cards('done')).toEqual(['A']);
    // Nothing past the last column.
    press('ArrowRight');
    expect(t.cards('done')).toEqual(['A']);

    // Plain arrows move focus between cards.
    press('ArrowLeft', false);
    expect(document.activeElement).toBe(open('X'));
    press('ArrowLeft', false);
    expect(document.activeElement).toBe(open('B'));
    await t.settle();
    expect(
      t.calls.filter((c) => c.method === 'tasks.move').map((c) => c.params),
    ).toMatchObject([
      { status: 'todo', index: 1 },
      { status: 'doing', index: 1 },
      { status: 'doing', index: 0 },
      { status: 'done', index: 0 },
    ]);
    expect(t.errors).toEqual([]);
  });

  it('keeps quick moves on screen while older answers arrive', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1), task('C', 'todo', 2)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    const realCall = t.api.call;
    const held: (() => void)[] = [];
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'tasks.move') await new Promise<void>((r) => held.push(r));
      return realCall(method, params);
    };
    const open = t.cardOf('A').querySelector<HTMLButtonElement>('button')!;
    open.focus();
    const down = () =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true }),
      );
    down();
    down();
    expect(t.cards('todo')).toEqual(['B', 'C', 'A']);
    held.shift()!();
    await t.settle();
    expect(t.cards('todo')).toEqual(['B', 'C', 'A']);
    held.shift()!();
    await t.settle();
    expect(t.cards('todo')).toEqual(['B', 'C', 'A']);
  });

  it('puts a failed move back and says so', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    const realCall = t.api.call;
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'tasks.move') throw new Error('host said no');
      return realCall(method, params);
    };
    const open = t.cardOf('A').querySelector<HTMLButtonElement>('button')!;
    open.focus();
    open.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }),
    );
    expect(t.cards('doing')).toEqual(['A']);
    await t.settle();
    await t.settle();
    expect(t.cards('todo')).toEqual(['A', 'B']);
    expect(t.errors).toHaveLength(1);
    expect(t.root.querySelector('[role="status"]')!.textContent).toMatch(
      /^Could not move T-\d+\.$/,
    );
  });

  it('recovers from a drag that ends outside the board', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('A', 'todo', 0)], new Map([[LAYOUT_KEY, 'board']]));
    await t.view.show();
    const card = t.cardOf('A');
    drag('dragstart', card);
    drag('dragover', t.root.querySelector('.task-column ul')!, 50);
    t.setTasks([
      ...((await t.api.call('tasks.list')) as Task[]),
      task('New', 'doing', 0),
    ]);
    t.emit({ type: 'event', event: 'tasks.changed', data: {} });
    await vi.advanceTimersByTimeAsync(150);
    // The card is gone before its dragend: the document still hears it.
    card.remove();
    drag('dragend', document.body);
    expect(t.root.querySelector('.drop-marker')).toBeNull();
    expect(t.cards('doing')).toEqual(['New']);
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);
  });

  it('drops before the card the marker showed, even if the list changed', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('X', 'done', 0), task('Y', 'done', 1)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    stackCards(t.root);
    const done = t.root.querySelector('.task-column[data-status="done"] ul')!;
    drag('dragstart', t.cardOf('A'));
    // Another window puts a new task at the top of Done mid-drag.
    const fresh = (await t.api.call('tasks.list')) as Task[];
    t.setTasks([
      ...fresh.map((x) =>
        x.status === 'done' ? { ...x, position: x.position + 1 } : x,
      ),
      task('Z', 'done', 0),
    ]);
    await t.view.refresh();
    expect(t.cards('done')).toEqual(['X', 'Y']);
    drag('drop', done, 25);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'done', index: 2 },
    });
    expect(t.cards('done')).toEqual(['Z', 'X', 'A', 'Y']);
  });

  it('works when the layout cannot be stored', async () => {
    document.body.innerHTML = '<section id="tasks" hidden></section>';
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const view = createTasksView({
      root: document.querySelector<HTMLElement>('#tasks')!,
      api: {
        call: async () => [task('A', 'todo', 0)],
        onHostEvent: () => () => {},
      } as never,
      onError: () => {},
      storage: broken,
      mountEditor: () => ({
        destroy: () => {},
        focus: () => {},
        applyAiUpdate: () => {},
      }),
    });
    await view.show();
    document.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(document.querySelector('.task-card')).not.toBeNull();
  });

  it('opens a task from its card and comes back to it', async () => {
    const t = setup([task('A', 'todo', 0)], new Map([[LAYOUT_KEY, 'board']]));
    await t.view.show();
    const open = t.cardOf('A').querySelector<HTMLButtonElement>('button')!;
    open.click();
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      false,
    );
    t.root.querySelector<HTMLButtonElement>('.task-back')!.click();
    expect(document.activeElement).toBe(t.cardOf('A').querySelector('button'));
  });

  it('shows changes from another window on the board', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const a = task('A', 'todo', 0);
    const t = setup([a], new Map([[LAYOUT_KEY, 'board']]));
    await t.view.show();
    t.setTasks([{ ...a, status: 'done' }]);
    t.emit({ type: 'event', event: 'tasks.changed', data: {} });
    await vi.advanceTimersByTimeAsync(150);
    expect(t.cards('todo')).toEqual([]);
    expect(t.cards('done')).toEqual(['A']);
  });
});

describe('tasks view', () => {
  it('shows tasks by status and adds one with Enter', async () => {
    const t = setup([
      task('Sketch level 1', 'todo', 0),
      task('Ship', 'done', 0),
    ]);
    await t.view.show();
    expect(t.root.hidden).toBe(false);
    expect(t.rows('todo')).toEqual(['Sketch level 1']);
    expect(t.rows('done')).toEqual(['Ship']);
    expect(t.root.querySelector('h2')!.textContent).toBe('To do (1)');

    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    add.value = '  Playtest  ';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.create',
      params: { title: 'Playtest' },
    });
    expect(t.rows('todo')).toEqual(['Sketch level 1', 'Playtest']);
    expect(add.value).toBe('');
  });

  it('finishes and reopens a task with its checkbox', async () => {
    const t = setup([task('Sketch', 'todo', 0)]);
    await t.view.show();
    const box = t
      .rowOf('Sketch')
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    // Clicked, so it has focus: the redraw must not treat it as a text field.
    box.focus();
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.rows('done')).toEqual(['Sketch']);

    const again = t
      .rowOf('Sketch')
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(again.getAttribute('aria-label')).toMatch(/^Reopen T-\d+$/);
    again.checked = false;
    again.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.rows('todo')).toEqual(['Sketch']);
  });

  it('renames in place and keeps what is being typed over a refresh', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('Old', 'todo', 0), task('Other', 'doing', 0)]);
    await t.view.show();
    const title = t
      .rowOf('Old')
      .querySelector<HTMLInputElement>('.task-title')!;
    title.focus();
    title.value = 'New na';
    title.dispatchEvent(new Event('input'));

    // Someone else changes another task meanwhile.
    t.emit({ type: 'event', event: 'tasks.changed', data: {} });
    await vi.advanceTimersByTimeAsync(150);
    const typed = t
      .rowOf('New na')
      .querySelector<HTMLInputElement>('.task-title')!;
    expect(document.activeElement).toBe(typed);

    // The redrawn field never fires change; leaving it still saves.
    typed.value = 'New name';
    typed.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.rename',
      params: { title: 'New name' },
    });
    expect(t.rows('todo')).toEqual(['New name']);
  });

  it('changes status from the menu and deletes after a second press', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    const select = t
      .rowOf('A')
      .querySelector<HTMLSelectElement>('select.task-status-select')!;
    select.value = 'doing';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'doing', index: 0 },
    });
    expect(t.rows('doing')).toEqual(['A']);

    const del = t.rowOf('B').querySelector<HTMLButtonElement>('button.icon')!;
    del.click();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.delete')).toBe(false);
    expect(del.textContent).toBe('Delete?');
    del.click();
    await t.settle();
    expect(t.rows('todo')).toEqual([]);
    // Focus goes to the add field when no row is left.
    expect(document.activeElement).toBe(t.root.querySelector('.new-task'));
    expect(t.errors).toEqual([]);
  });

  it('fetches the list again when a change of its own lands meanwhile', async () => {
    const t = setup([task('Old', 'todo', 0)]);
    await t.view.show();
    const id = t.rowOf('Old').dataset.id!;
    // Hold the next list until the rename has landed.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stale = [task('Old', 'todo', 0)].map((x) => ({ ...x, id }));
    const realCall = t.api.call;
    let first = true;
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'tasks.list' && first) {
        first = false;
        await gate;
        return stale;
      }
      return realCall(method, params);
    };
    const refreshing = t.view.refresh();
    const title = t
      .rowOf('Old')
      .querySelector<HTMLInputElement>('.task-title')!;
    title.focus();
    title.value = 'New';
    title.blur();
    await t.settle();
    release();
    await refreshing;
    expect(t.rows('todo')).toEqual(['New']);
  });

  it('refreshes once for a burst of changes made elsewhere', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([]);
    await t.view.show();
    t.setTasks([task('From another window', 'todo', 0)]);
    for (let i = 0; i < 3; i++) {
      t.emit({ type: 'event', event: 'tasks.changed', data: {} });
    }
    await vi.advanceTimersByTimeAsync(150);
    expect(t.calls.filter((c) => c.method === 'tasks.list')).toHaveLength(2);
    expect(t.rows('todo')).toEqual(['From another window']);
  });

  it('opens a task by its key to show its title, status and description', async () => {
    const t = setup([task('Sketch', 'todo', 0), task('Ship', 'done', 0)]);
    await t.view.show();
    const sketch = t.rowOf('Sketch');
    sketch.querySelector<HTMLButtonElement>('.task-open')!.click();
    await t.settle();
    const detail = t.root.querySelector<HTMLElement>('.task-detail')!;
    expect(detail.hidden).toBe(false);
    expect(t.root.querySelector<HTMLElement>('.task-list')!.hidden).toBe(true);
    expect(
      detail.querySelector<HTMLInputElement>('.task-detail-title')!.value,
    ).toBe('Sketch');
    expect(detail.querySelector('select')!.value).toBe('todo');
    expect(t.mounted).toEqual(['task-description']);
    expect(t.calls.some((c) => c.method === 'tasks.load')).toBe(true);

    detail.querySelector<HTMLButtonElement>('.task-back')!.click();
    await t.settle();
    expect(detail.hidden).toBe(true);
    expect(t.mounted).toEqual([]);
  });

  it('opens a task given to show, and renames it from its page', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    const title = t.root.querySelector<HTMLInputElement>('.task-detail-title')!;
    expect(title.value).toBe('Sketch');
    title.focus();
    title.value = 'Sketch level 1';
    title.dispatchEvent(new Event('input'));
    title.blur();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.rename',
      params: { id: sketch.id, title: 'Sketch level 1' },
    });
    expect(t.rows('todo')).toEqual(['Sketch level 1']);
  });

  it('shows the star for the open task and reports which task is shown', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const shown: (string | undefined)[] = [];
    const element = document.createElement('button');
    const starFor: (string | undefined)[] = [];
    const t = setup([sketch], new Map(), {
      starButton: { element, show: (id) => starFor.push(id) },
      onTaskShown: (id) => shown.push(id),
    });
    await t.view.show(sketch.id);
    expect(t.root.querySelector('.task-detail-head')?.contains(element)).toBe(
      true,
    );
    t.view.hide();
    await t.settle();
    expect(shown).toEqual([sketch.id, undefined]);
    expect(starFor).toEqual([sketch.id, undefined]);
  });

  it('says when it renamed or deleted a task', async () => {
    const sketch = task('Sketch', 'todo', 0);
    let changed = 0;
    const t = setup([sketch], new Map(), {
      onTasksChanged: () => (changed += 1),
    });
    await t.view.show(sketch.id);
    const title = t.root.querySelector<HTMLInputElement>('.task-detail-title')!;
    title.focus();
    title.value = 'Sketch 2';
    title.dispatchEvent(new Event('input'));
    title.blur();
    await t.settle();
    expect(changed).toBe(1);
  });

  it('moves the open task with its status menu', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    const status = t.root.querySelector<HTMLSelectElement>(
      '.task-detail select',
    )!;
    status.value = 'doing';
    status.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.move',
      params: { id: sketch.id, status: 'doing', index: 0 },
    });
    expect(status.value).toBe('doing');
  });

  it('goes back to the list when the open task is deleted elsewhere', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    t.setTasks([]);
    await t.view.refresh();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );
    expect(t.mounted).toEqual([]);
  });

  it('closes the open task when the view is hidden', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    t.view.hide();
    await t.settle();
    expect(t.mounted).toEqual([]);
    await t.view.show();
    expect(t.root.querySelector<HTMLElement>('.task-list')!.hidden).toBe(false);
  });

  it('stores a title typed just before Escape', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    const title = t.root.querySelector<HTMLInputElement>('.task-detail-title')!;
    title.focus();
    title.value = 'Sketch it';
    title.dispatchEvent(new Event('input'));
    title.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );
    expect(t.calls).toContainEqual({
      method: 'tasks.rename',
      params: { id: sketch.id, title: 'Sketch it' },
    });
  });
});

describe('pages that mention a task', () => {
  const page = (n: number, title: string): PageRef => ({
    id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
    title,
  });

  it('lists them under the open task, opens one and follows changes', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch, task('Paint', 'todo', 1)]);
    t.mentioned.set(sketch.id, [page(1, 'Plan')]);
    await t.view.show(sketch.id);
    await t.settle();
    const section = t.root.querySelector<HTMLElement>('.task-mentions')!;
    const titles = () =>
      [...section.querySelectorAll('button')].map((b) => b.textContent);
    expect(section.hidden).toBe(false);
    expect(titles()).toEqual(['Plan']);
    section.querySelector('button')!.click();
    expect(t.openPage).toHaveBeenCalledWith(page(1, 'Plan').id);

    // Another page mentions it now.
    t.mentioned.set(sketch.id, [page(1, 'Plan'), page(2, '')]);
    t.emit({
      type: 'event',
      event: 'taskMentions.changed',
      data: { ids: [sketch.id] },
    });
    await t.settle();
    expect(titles()).toEqual(['Plan', 'Untitled']);

    // Back to the list: nothing shows for a task without pages.
    t.root.querySelector<HTMLButtonElement>('.task-back')!.click();
    expect(section.hidden).toBe(true);
  });

  it('passes every change of the tasks on', async () => {
    const t = setup([task('Sketch', 'todo', 0)]);
    await t.view.show();
    const box = t
      .rowOf('Sketch')
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    // At once, before the host answers.
    const last = t.onTasks.mock.calls.at(-1)![0] as Task[];
    expect(last.map((x) => x.status)).toEqual(['done']);
  });
});

describe('priority, due date and labels', () => {
  const TODAY = '2026-12-09';
  const withFields = (t: Task, fields: Partial<Task>): Task => ({
    ...t,
    ...fields,
  });
  const change = (
    element: HTMLInputElement | HTMLSelectElement,
    value: string,
  ) => {
    element.value = value;
    element.dispatchEvent(new Event('change'));
  };
  const label = (n: number, name: string): TaskLabel => ({
    id: `00000000-0000-4000-9000-${String(100 + n).padStart(12, '0')}`,
    name,
    color: 'red',
  });

  it('filters the board to high-priority tasks due this week, and remembers it', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(
      [
        withFields(task('Ship', 'todo', 0), {
          priority: 'urgent',
          dueDate: '2026-12-11',
        }),
        withFields(task('Later', 'todo', 1), {
          priority: 'high',
          dueDate: '2026-12-20',
        }),
        withFields(task('Small', 'doing', 0), {
          priority: 'low',
          dueDate: TODAY,
        }),
        withFields(task('Review', 'doing', 1), {
          priority: 'high',
          dueDate: '2026-12-07',
        }),
      ],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    const select = (name: string) =>
      t.root.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
    change(select('Filter by priority'), 'high');
    change(select('Filter by due date'), 'week');
    expect(t.cards('todo')).toEqual(['Ship']);
    expect(t.cards('doing')).toEqual(['Review']);
    expect(
      t.root.querySelector('.task-column[data-status="todo"] h2')!.textContent,
    ).toBe('To do (1 of 2)');
    expect(t.root.querySelector('.filter-summary')!.textContent).toBe(
      'Showing 2 of 4 tasks',
    );

    // The list shows the same tasks, and the choice survives a restart.
    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    expect(t.rows('todo')).toEqual(['Ship']);
    const again = setup([], stored, { today: () => TODAY });
    await again.view.show();
    expect(
      again.root.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by priority"]',
      )!.value,
    ).toBe('high');

    const clear = t.root.querySelector<HTMLButtonElement>('.clear-filters')!;
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(clear.hidden).toBe(true);
    expect(t.rows('todo')).toEqual(['Ship', 'Later']);
  });

  it('shows the fields on rows and cards and changes priority in place', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [
        withFields(task('Fix', 'todo', 0), {
          priority: 'medium',
          dueDate: '2026-12-01',
          labels: [bug.id],
        }),
      ],
      undefined,
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    const row = t.rowOf('Fix');
    const priority = row.querySelector<HTMLSelectElement>('.task-priority')!;
    expect(priority.value).toBe('medium');
    const due = row.querySelector<HTMLInputElement>('.task-due')!;
    expect(due.value).toBe('2026-12-01');
    expect(due.dataset.overdue).toBe('true');
    expect(due.getAttribute('aria-label')).toMatch(/overdue$/);
    expect(row.querySelector('.task-labels')!.textContent).toBe('Bug');

    change(priority, 'urgent');
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: row.dataset.id, priority: 'urgent' },
    });
    expect(
      t.rowOf('Fix').querySelector<HTMLSelectElement>('.task-priority')!.value,
    ).toBe('urgent');

    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    const card = t.cardOf('Fix');
    expect(card.querySelector<HTMLSelectElement>('.task-priority')!.value).toBe(
      'urgent',
    );
    expect(card.querySelector('.label-chip')!.textContent).toBe('Bug');
    expect(t.errors).toEqual([]);
  });

  it('stores a typed due date once it is whole, and clears it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('Plan', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    await t.view.show();
    const due = () =>
      t.rowOf('Plan').querySelector<HTMLInputElement>('.task-due')!;
    due().focus();
    // Typing the year digit by digit: each step is a valid date.
    for (const value of [
      '0002-12-11',
      '0020-12-11',
      '0202-12-11',
      '2026-12-11',
    ]) {
      due().value = value;
      due().dispatchEvent(new Event('input'));
      due().dispatchEvent(new Event('change'));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toEqual([]);
    await vi.advanceTimersByTimeAsync(800);
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toEqual([
      {
        method: 'tasks.setFields',
        params: { id: t.rowOf('Plan').dataset.id, dueDate: '2026-12-11' },
      },
    ]);
    expect(due().value).toBe('2026-12-11');
    expect(document.activeElement).toBe(due());

    // Emptied and left: cleared at once.
    due().value = '';
    due().dispatchEvent(new Event('input'));
    due().blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls.at(-1)).toMatchObject({ params: { dueDate: null } });
    expect(due().value).toBe('');
  });

  it('keeps a due date being typed over a refresh from elsewhere', async () => {
    const t = setup([task('Plan', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    await t.view.show();
    const due = () =>
      t.rowOf('Plan').querySelector<HTMLInputElement>('.task-due')!;
    due().focus();
    // Picked, but not stored yet.
    due().value = '2026-12-24';
    due().dispatchEvent(new Event('input'));
    await t.view.refresh();
    expect(due().value).toBe('2026-12-24');
    expect(document.activeElement).toBe(due());
    due().blur();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({ params: { dueDate: '2026-12-24' } });
  });

  it('puts labels on a task, makes new ones and keeps quick clicks', async () => {
    const bug = label(1, 'Bug');
    const ui = label(2, 'UI');
    const t = setup([task('Fix', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    t.setLabels([bug, ui]);
    await t.view.show();
    const button = t
      .rowOf('Fix')
      .querySelector<HTMLButtonElement>('.task-labels')!;
    expect(button.textContent).toBe('+ Label');
    button.click();
    const picker = t.root.querySelector<HTMLElement>('.label-picker')!;
    expect(picker.hidden).toBe(false);
    expect(document.activeElement).toBe(picker.querySelector('.label-search'));
    const box = (name: string) =>
      [...picker.querySelectorAll('li')]
        .find((li) => li.textContent?.startsWith(name))!
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!;

    // Two clicks before either answer: both stay.
    box('Bug').click();
    box('UI').click();
    await t.settle();
    await t.settle();
    const sent = t.calls
      .filter((c) => c.method === 'tasks.setFields')
      .map((c) => (c.params as { labels: string[] }).labels);
    expect(sent).toEqual([[bug.id], [bug.id, ui.id]]);
    expect(t.rowOf('Fix').querySelector('.task-labels')!.textContent).toBe(
      'BugUI',
    );

    // Typing a new name and Enter makes the label and adds it.
    const search = picker.querySelector<HTMLInputElement>('.label-search')!;
    search.value = 'Docs';
    search.dispatchEvent(new Event('input'));
    expect(
      picker.querySelector<HTMLButtonElement>('.label-create')!.textContent,
    ).toBe('Create “Docs”');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    for (let i = 0; i < 5; i++) await t.settle();
    expect(t.calls.some((c) => c.method === 'taskLabels.create')).toBe(true);
    expect(t.rowOf('Fix').querySelector('.task-labels')!.textContent).toBe(
      'BugUIDocs',
    );

    // Escape closes it and returns to the button.
    picker.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(picker.hidden).toBe(true);
    expect(document.activeElement).toBe(
      t.rowOf('Fix').querySelector('.task-labels'),
    );
    expect(t.errors).toEqual([]);
  });

  it('drops a label filter whose label was deleted', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [
        withFields(task('Fix', 'todo', 0), { labels: [bug.id] }),
        task('Other', 'todo', 1),
      ],
      new Map([['ariadne.tasks.filters', JSON.stringify({ label: bug.id })]]),
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    expect(t.rows('todo')).toEqual(['Fix']);
    t.setLabels([]);
    await t.view.refresh();
    expect(t.rows('todo')).toEqual(['Fix', 'Other']);
  });

  it('reorders only shown cards, and only by status when sorted', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(
      [
        withFields(task('A', 'todo', 0), { priority: 'high' }),
        task('hidden', 'todo', 1),
        withFields(task('B', 'todo', 2), { priority: 'urgent' }),
      ],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    change(
      t.root.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by priority"]',
      )!,
      'high',
    );
    const open = (title: string) =>
      t.cardOf(title).querySelector<HTMLButtonElement>('.task-card-open')!;
    open('A').focus();
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        altKey: true,
        bubbles: true,
      }),
    );
    // Past B, the next shown card, not just past the hidden one.
    expect(t.cards('todo')).toEqual(['B', 'A']);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'todo', index: 2 },
    });

    change(
      t.root.querySelector<HTMLSelectElement>('select[aria-label="Sort by"]')!,
      'priority',
    );
    open('A').focus();
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        altKey: true,
        bubbles: true,
      }),
    );
    expect(t.cards('todo')).toEqual(['B', 'A']);
    expect(
      t.root.querySelector('.visually-hidden[role="status"]')!.textContent,
    ).toMatch(/^Sorted by priority/);
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        altKey: true,
        bubbles: true,
      }),
    );
    expect(t.cards('doing')).toEqual(['A']);
    expect(t.errors).toEqual([]);
  });

  it('waits with a redraw while a button is held, so the click lands', async () => {
    const t = setup(
      [task('Plan', 'todo', 0)],
      new Map([[LAYOUT_KEY, 'board']]),
      {
        today: () => TODAY,
      },
    );
    await t.view.show();
    const open = t.cardOf('Plan').querySelector('.task-card-open')!;
    open.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    t.setTasks([task('Other', 'todo', 1)]);
    await t.view.refresh();
    // Still the card under the pointer.
    expect(open.isConnected).toBe(true);
    document.dispatchEvent(new Event('pointerup'));
    await t.settle();
    expect(t.cards('todo')).toEqual(['Other']);
  });

  it('keeps a task in view that an edit or a new task would hide', async () => {
    const stored = new Map([
      ['ariadne.tasks.filters', JSON.stringify({ priority: 'high' })],
    ]);
    const t = setup(
      [withFields(task('Big', 'todo', 0), { priority: 'high' })],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    change(
      t.rowOf('Big').querySelector<HTMLSelectElement>('.task-priority')!,
      'low',
    );
    await t.settle();
    expect(t.rows('todo')).toEqual(['Big']);
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    add.value = 'New one';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.rows('todo')).toEqual(['Big', 'New one']);
    // Changing the filters lets them go.
    change(
      t.root.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by due date"]',
      )!,
      'any',
    );
    expect(t.rows('todo')).toEqual([]);
  });

  it('takes only the fields from a field change, not an older status', async () => {
    const t = setup([task('A', 'todo', 0)], undefined, { today: () => TODAY });
    await t.view.show();
    const id = t.rowOf('A').dataset.id!;
    const realCall = t.api.call;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    t.api.call = async (method: string, params?: unknown) => {
      if (method !== 'tasks.setFields') return realCall(method, params);
      const answer = (await realCall(method, params)) as Task;
      await gate;
      return { ...answer, status: 'todo', position: 0 };
    };
    change(
      t.rowOf('A').querySelector<HTMLSelectElement>('.task-priority')!,
      'high',
    );
    const status = t
      .rowOf('A')
      .querySelector<HTMLSelectElement>('select.task-status-select')!;
    change(status, 'doing');
    await t.settle();
    release();
    await t.settle();
    await t.settle();
    expect(t.rows('doing')).toEqual(['A']);
    expect(
      t.rowOf('A').querySelector<HTMLSelectElement>('.task-priority')!.value,
    ).toBe('high');
    expect(id).toBeTruthy();
  });

  it('forgets a stored label filter once that label is gone', async () => {
    const stored = new Map([
      ['ariadne.tasks.filters', JSON.stringify({ label: label(9, 'X').id })],
    ]);
    const t = setup([task('A', 'todo', 0)], stored, { today: () => TODAY });
    await t.view.show();
    expect(t.rows('todo')).toEqual(['A']);
    expect(JSON.parse(stored.get('ariadne.tasks.filters')!).label).toBe('any');
  });

  it('keeps label changes for one task out of another opened meanwhile', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [task('A', 'todo', 0), withFields(task('B', 'todo', 1), { labels: [] })],
      undefined,
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    const realCall = t.api.call;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    t.api.call = async (method: string, params?: unknown) => {
      const answer = await realCall(method, params);
      if (method === 'tasks.setFields' && first) {
        first = false;
        await gate;
      }
      return answer;
    };
    const picker = t.root.querySelector<HTMLElement>('.label-picker')!;
    const box = () =>
      picker.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    t.rowOf('A').querySelector<HTMLButtonElement>('.task-labels')!.click();
    box().click();
    // Open B before A's answer arrives.
    t.rowOf('B').querySelector<HTMLButtonElement>('.task-labels')!.click();
    expect(box().checked).toBe(false);
    release();
    await t.settle();
    await t.settle();
    expect(t.rowOf('A').querySelector('.task-labels')!.textContent).toBe('Bug');
    // B still follows its own labels.
    expect(box().checked).toBe(false);
    box().click();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: t.rowOf('B').dataset.id, labels: [bug.id] },
    });
    expect(t.rowOf('B').querySelector('.task-labels')!.textContent).toBe('Bug');
  });
});

describe('epics and subtasks', () => {
  /** An epic with two tasks, one of them with a subtask, and a loose task. */
  function tree() {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const damage = { ...task('Damage', 'done', 0), parentId: epic.id };
    const draw = { ...task('Draw boxes', 'todo', 1), parentId: hit.id };
    const loose = task('Menu music', 'todo', 2);
    return {
      epic,
      hit,
      damage,
      draw,
      loose,
      all: [epic, hit, damage, draw, loose],
    };
  }
  const progress = (el: Element) =>
    el.querySelector('.task-progress')?.textContent ?? '';

  it('shows the epic badge, the parent and progress on rows and cards', async () => {
    const { all, hit } = tree();
    const t = setup(all);
    await t.view.show();
    const epicRow = t.rowOf('Combat');
    expect(epicRow.querySelector('.task-kind')!.textContent).toBe('Epic');
    expect(progress(epicRow)).toContain('1/2');
    expect(progress(epicRow)).toContain('1 of 2 tasks done');
    const hitRow = t.rowOf('Hit boxes');
    expect(progress(hitRow)).toContain('0 of 1 subtasks done');
    const parent = hitRow.querySelector<HTMLButtonElement>('.task-parent')!;
    expect(parent.getAttribute('aria-label')).toMatch(/^In epic T-\d+ Combat/);
    expect(
      t.rowOf('Draw boxes').querySelector('.task-parent')!.textContent,
    ).toBe(`${hit.key} Hit boxes`);
    expect(t.rowOf('Menu music').querySelector('.task-tree')).toBeNull();

    // The parent chip opens the parent.
    parent.click();
    await t.settle();
    expect(
      t.root.querySelector<HTMLInputElement>('.task-detail-title')!.value,
    ).toBe('Combat');

    t.view.hide();
    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(progress(t.cardOf('Combat'))).toContain('1/2');
    expect(t.cardOf('Hit boxes').querySelector('.task-parent')).not.toBeNull();
  });

  it('lists subtasks in the open task, adds one and fills the progress', async () => {
    const { all, epic } = tree();
    const t = setup(all);
    await t.view.show(epic.id);
    const section = t.root.querySelector<HTMLElement>('.task-subtasks')!;
    expect(section.hidden).toBe(false);
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (1 of 2 done)',
    );
    expect(
      [...section.querySelectorAll('li .task-subtask-open')].map(
        (b) => b.textContent,
      ),
    ).toEqual([
      expect.stringMatching(/Hit boxes$/),
      expect.stringMatching(/Damage$/),
    ]);

    const add = section.querySelector<HTMLInputElement>('.new-subtask')!;
    expect(add.placeholder).toMatch(/task to this epic/);
    add.value = 'Knockback';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.create',
      params: { title: 'Knockback', parentId: epic.id },
    });
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (1 of 3 done)',
    );

    // Finishing one from the list moves the bar.
    const box = [
      ...section.querySelectorAll<HTMLInputElement>('li input'),
    ].find((input) => input.closest('li')!.textContent!.includes('Knockback'))!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await t.settle();
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (2 of 3 done)',
    );
    expect(section.querySelector<HTMLProgressElement>('progress')!.value).toBe(
      2,
    );
  });

  it('hides the subtask field on a subtask, which cannot hold any', async () => {
    const { all, draw } = tree();
    const t = setup(all);
    await t.view.show(draw.id);
    expect(t.root.querySelector<HTMLElement>('.task-subtasks')!.hidden).toBe(
      true,
    );
  });

  it('asks what to do with open subtasks when a parent is finished', async () => {
    const { all, epic, hit, draw } = tree();
    const t = setup(all);
    await t.view.show();
    const finish = (title: string) => {
      const box = t
        .rowOf(title)
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      box.focus();
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    };
    const dialog = t.root.querySelector<HTMLElement>('.subtasks-confirm')!;
    const button = (text: string) =>
      [...dialog.querySelectorAll('button')].find(
        (b) => b.textContent === text,
      )!;

    // Cancel: nothing moves and the box is unticked again.
    finish('Hit boxes');
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain(
      `${hit.key} Hit boxes has 1 open subtask.`,
    );
    expect(
      t
        .rowOf('Hit boxes')
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked,
    ).toBe(false);
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await t.settle();
    expect(dialog.hidden).toBe(true);
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);
    expect(t.rows('done')).toEqual(['Damage']);

    // Leave them open.
    finish('Hit boxes');
    button('Leave it open').click();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { id: hit.id, status: 'done', subtasks: 'open' },
    });
    expect(t.rows('done')).toEqual(['Damage', 'Hit boxes']);
    expect(t.rows('todo')).toContain('Draw boxes');

    // Finish it too, from the epic: its open subtask goes with it.
    finish('Combat');
    expect(dialog.textContent).toContain('has 1 open task.');
    button('Finish it too').click();
    await t.settle();
    expect(t.rows('done')).toEqual([
      'Damage',
      'Hit boxes',
      'Combat',
      'Draw boxes',
    ]);
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { id: epic.id, status: 'done', subtasks: 'done' },
    });
    expect(t.rows('todo')).toEqual(['Menu music']);
    expect(t.rows('done')).toContain('Draw boxes');
    expect(draw.status).toBe('todo');
    expect(t.errors).toEqual([]);
  });

  it('makes a task an epic and moves a task into one from the open task', async () => {
    const { all, loose, epic } = tree();
    const t = setup(all);
    await t.view.show(loose.id);
    const parent = t.root.querySelector<HTMLSelectElement>(
      '.task-parent-select',
    )!;
    const options = [...parent.options].map((o) => o.textContent);
    // The epic and tasks at the top, but never a subtask.
    expect(options).toContain(`Epic ${epic.key} Combat`);
    expect(options.some((o) => o!.includes('Draw boxes'))).toBe(false);
    parent.value = epic.id;
    parent.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, parentId: epic.id },
    });
    expect(
      t.root.querySelector<HTMLSelectElement>('.task-parent-select')!.value,
    ).toBe(epic.id);

    const kind = t.root.querySelector<HTMLSelectElement>('.task-kind-select')!;
    kind.value = 'epic';
    kind.dispatchEvent(new Event('change'));
    await t.settle();
    // An epic sits at the top, so it leaves the epic it was in.
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, kind: 'epic', parentId: null },
    });
    expect(
      t.root.querySelector<HTMLSelectElement>('.task-parent-select')!.disabled,
    ).toBe(true);
  });

  it('refuses to make an epic a task while its tasks have subtasks', async () => {
    const { all, epic } = tree();
    const t = setup(all);
    await t.view.show(epic.id);
    const task = [
      ...t.root.querySelector<HTMLSelectElement>('.task-kind-select')!.options,
    ].find((o) => o.value === 'task')!;
    expect(task.disabled).toBe(true);
    expect(task.title).toMatch(/only an epic/);
  });

  it('filters by epic and groups the board by epic', async () => {
    const { all, epic } = tree();
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(all, stored);
    await t.view.show();
    const epicFilter = t.root.querySelector<HTMLSelectElement>(
      '[aria-label="Filter by epic"]',
    )!;
    epicFilter.value = epic.id;
    epicFilter.dispatchEvent(new Event('change'));
    expect([
      ...t.cards('todo'),
      ...t.cards('doing'),
      ...t.cards('done'),
    ]).toEqual(['Hit boxes', 'Draw boxes', 'Combat', 'Damage']);
    epicFilter.value = 'none';
    epicFilter.dispatchEvent(new Event('change'));
    expect(t.cards('todo')).toEqual(['Menu music']);
    epicFilter.value = 'any';
    epicFilter.dispatchEvent(new Event('change'));

    const group = t.root.querySelector<HTMLSelectElement>(
      '[aria-label="Group the board"]',
    )!;
    expect(group.hidden).toBe(false);
    group.value = 'epic';
    group.dispatchEvent(new Event('change'));
    const lanes = [...t.root.querySelectorAll<HTMLElement>('.task-lane')];
    expect(lanes.map((l) => l.querySelector('h2')!.textContent)).toEqual([
      `${epic.key}Combat`,
      'No epic',
    ]);
    const cardsIn = (lane: HTMLElement, status: TaskStatus) =>
      [
        ...lane.querySelectorAll(
          `.task-column[data-status="${status}"] .task-card-title`,
        ),
      ].map((el) => el.textContent);
    // The epic is the row, not a card in it.
    expect(cardsIn(lanes[0]!, 'todo')).toEqual(['Hit boxes', 'Draw boxes']);
    expect(cardsIn(lanes[0]!, 'doing')).toEqual([]);
    expect(cardsIn(lanes[1]!, 'todo')).toEqual(['Menu music']);
    expect(progress(lanes[0]!.querySelector('.task-lane-head')!)).toContain(
      '1/2',
    );
    expect(JSON.parse(t.stored.get('ariadne.tasks.filters')!)).toMatchObject({
      group: 'epic',
    });

    // A card only moves within its row.
    drag('dragstart', t.cardOf('Menu music'));
    const epicDone = lanes[0]!.querySelector(
      '.task-column[data-status="done"] ul',
    )!;
    expect(drag('dragover', epicDone, 5).defaultPrevented).toBe(false);
    const ownDoing = lanes[1]!.querySelector(
      '.task-column[data-status="doing"] ul',
    )!;
    expect(drag('dragover', ownDoing, 5).defaultPrevented).toBe(true);
    drag('drop', ownDoing, 5);
    drag('dragend', t.cardOf('Menu music'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'doing' },
    });
  });

  it('keeps the row of an epic the filters hide when its tasks still show', async () => {
    const { all, epic, hit } = tree();
    const t = setup(
      all.map((x) =>
        x.id === hit.id ? { ...x, priority: 'high' as const } : x,
      ),
      new Map([
        [LAYOUT_KEY, 'board'],
        [
          'ariadne.tasks.filters',
          JSON.stringify({ priority: 'high', group: 'epic' }),
        ],
      ]),
    );
    await t.view.show();
    const lanes = [...t.root.querySelectorAll<HTMLElement>('.task-lane')];
    expect(lanes.map((l) => l.dataset.lane)).toEqual([epic.id]);
    expect(t.cards('todo')).toEqual(['Hit boxes']);
  });

  it('lifts the tasks of a deleted parent to the top at once', async () => {
    const { all, hit, draw } = tree();
    const t = setup(all);
    await t.view.show();
    const del = t
      .rowOf('Hit boxes')
      .querySelector<HTMLButtonElement>(`[aria-label="Delete ${hit.key}"]`)!;
    del.click();
    del.click();
    await t.settle();
    expect(t.rowOf('Draw boxes').querySelector('.task-parent')).toBeNull();
    expect(t.errors).toEqual([]);
    expect(draw.parentId).toBe(hit.id);
  });

  it('drops the subtasks question when the view is hidden', async () => {
    const { all } = tree();
    const t = setup(all);
    await t.view.show();
    const box = t
      .rowOf('Hit boxes')
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    const dialog = t.root.querySelector<HTMLElement>('.subtasks-confirm')!;
    expect(dialog.hidden).toBe(false);
    expect(t.root.querySelector<HTMLElement>('.task-list')!.inert).toBe(true);
    t.view.hide();
    await t.settle();
    expect(dialog.hidden).toBe(true);
    expect(t.root.querySelector<HTMLElement>('.task-list')!.inert).toBe(false);
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);
  });
});

describe('table', () => {
  const TODAY = '2026-12-09';
  const tableSetup = (initial: Task[], stored = new Map<string, string>()) => {
    if (!stored.has(LAYOUT_KEY)) stored.set(LAYOUT_KEY, 'table');
    return setup(initial, stored, { today: () => TODAY });
  };
  const tableRows = (root: HTMLElement) =>
    [
      ...root.querySelectorAll<HTMLInputElement>(
        '.task-table tbody .task-title',
      ),
    ].map((input) => input.value);
  const headers = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLElement>('.task-table thead th')].map(
      (th) => th.dataset.column,
    );
  const sortButton = (root: HTMLElement, column: string) =>
    root.querySelector<HTMLButtonElement>(
      `.task-table th[data-column="${column}"] button`,
    )!;
  const rowOf = (root: HTMLElement, title: string) =>
    [
      ...root.querySelectorAll<HTMLTableRowElement>('.task-table tbody tr'),
    ].find(
      (tr) =>
        tr.querySelector<HTMLInputElement>('.task-title')!.value === title,
    )!;

  it('sorts by due date from a header and changes a status from a cell; the board shows it', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup(
      [
        { ...task('Undated', 'todo', 0) },
        { ...task('Late', 'todo', 1), dueDate: '2026-12-20' },
        { ...task('Soon', 'doing', 0), dueDate: '2026-12-10' },
      ],
      stored,
    );
    await t.view.show();
    expect(t.root.dataset.layout).toBe('table');
    expect(headers(t.root)).toEqual([
      'key',
      'title',
      'status',
      'priority',
      'due',
      'labels',
      'type',
      'parent',
      'progress',
    ]);
    // Board order until a header is clicked.
    expect(tableRows(t.root)).toEqual(['Undated', 'Late', 'Soon']);

    sortButton(t.root, 'due').click();
    expect(tableRows(t.root)).toEqual(['Soon', 'Late', 'Undated']);
    expect(
      t.root
        .querySelector('.task-table th[data-column="due"]')!
        .getAttribute('aria-sort'),
    ).toBe('ascending');
    sortButton(t.root, 'due').click();
    expect(tableRows(t.root)).toEqual(['Late', 'Soon', 'Undated']);

    const status = rowOf(t.root, 'Late').querySelector<HTMLSelectElement>(
      '.task-status-select',
    )!;
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'done' },
    });
    expect(rowOf(t.root, 'Late').dataset.status).toBe('done');

    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(t.cards('done')).toEqual(['Late']);
    expect(t.root.querySelector('.task-table tbody tr')).toBeNull();

    // The sort is remembered, and so is the table.
    t.root.querySelector<HTMLButtonElement>('[data-layout="table"]')!.click();
    const again = setup([], stored);
    await again.view.show();
    expect(again.root.dataset.layout).toBe('table');
    expect(
      again.root
        .querySelector('.task-table th[data-column="due"]')!
        .getAttribute('aria-sort'),
    ).toBe('descending');
  });

  it('a third click on a header goes back to board order', async () => {
    const t = tableSetup([task('B', 'todo', 0), task('A', 'todo', 1)]);
    await t.view.show();
    const title = () => sortButton(t.root, 'title');
    title().click();
    expect(tableRows(t.root)).toEqual(['A', 'B']);
    title().click();
    expect(tableRows(t.root)).toEqual(['B', 'A']);
    title().click();
    expect(tableRows(t.root)).toEqual(['B', 'A']);
    expect(
      t.root
        .querySelector('.task-table th[data-column="title"]')!
        .getAttribute('aria-sort'),
    ).toBe('none');
    // The board's own sort menu does not apply here.
    expect(
      t.root.querySelector<HTMLSelectElement>('select[aria-label="Sort by"]')!
        .hidden,
    ).toBe(true);
  });

  it('hides, shows and reorders columns, and remembers them', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup([task('A', 'todo', 0)], stored);
    await t.view.show();
    const menu = t.root.querySelector<HTMLDetailsElement>('.table-columns')!;
    expect(menu.hidden).toBe(false);
    const box = (column: string) =>
      menu.querySelector<HTMLInputElement>(
        `li[data-column="${column}"] input`,
      )!;
    expect(box('key').disabled).toBe(true);
    box('labels').checked = false;
    box('labels').dispatchEvent(new Event('change'));
    box('created').checked = true;
    box('created').dispatchEvent(new Event('change'));
    expect(headers(t.root)).not.toContain('labels');
    expect(headers(t.root).at(-1)).toBe('created');

    menu
      .querySelector<HTMLButtonElement>('[aria-label="Move Due up"]')!
      .click();
    expect(headers(t.root).slice(0, 5)).toEqual([
      'key',
      'title',
      'status',
      'due',
      'priority',
    ]);
    // Alt and an arrow on a header moves it too, past hidden columns.
    sortButton(t.root, 'type').focus();
    sortButton(t.root, 'type').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }),
    );
    expect(headers(t.root).slice(4, 6)).toEqual(['type', 'priority']);
    expect(document.activeElement).toBe(sortButton(t.root, 'type'));

    const again = setup([task('B', 'todo', 0)], stored);
    await again.view.show();
    expect(headers(again.root)).toEqual(headers(t.root));
    // Leaving the table hides the column menu.
    again.root
      .querySelector<HTMLButtonElement>('[data-layout="list"]')!
      .click();
    expect(
      again.root.querySelector<HTMLDetailsElement>('.table-columns')!.hidden,
    ).toBe(true);
  });

  it('edits titles, priority, due dates and parents in cells', async () => {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const loose = task('Menu music', 'todo', 1);
    const t = tableSetup([epic, hit, loose]);
    await t.view.show();

    const title = rowOf(t.root, 'Menu music').querySelector<HTMLInputElement>(
      '.task-title',
    )!;
    title.focus();
    title.value = 'Menu theme';
    title.dispatchEvent(new Event('input'));
    title.blur();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.rename',
      params: { id: loose.id, title: 'Menu theme' },
    });

    const priority = rowOf(
      t.root,
      'Menu theme',
    ).querySelector<HTMLSelectElement>('.task-priority')!;
    priority.value = 'high';
    priority.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, priority: 'high' },
    });

    const parent = rowOf(t.root, 'Menu theme').querySelector<HTMLSelectElement>(
      '.task-parent-select',
    )!;
    // Only the current parent is listed until the menu is used.
    expect(parent.options).toHaveLength(1);
    parent.focus();
    expect([...parent.options].map((o) => o.value)).toContain(epic.id);
    parent.value = epic.id;
    parent.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, parentId: epic.id },
    });
    // Redraws wait while the menu has focus; then the epic counts it.
    parent.blur();
    await t.settle();
    expect(
      rowOf(t.root, 'Combat').querySelector('.task-progress')!.textContent,
    ).toContain('0/2');

    // The key opens the task, and going back lands on it again.
    const key = rowOf(t.root, 'Hit boxes').querySelector<HTMLButtonElement>(
      '.task-open',
    )!;
    key.click();
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      false,
    );
    t.root.querySelector<HTMLButtonElement>('.task-back')!.click();
    expect(document.activeElement?.textContent).toBe(hit.key);
  });

  it('applies the filters and says when nothing matches', async () => {
    const t = tableSetup(
      [
        { ...task('High', 'todo', 0), priority: 'high' },
        task('Plain', 'todo', 1),
      ],
      new Map([
        ['ariadne.tasks.filters', JSON.stringify({ priority: 'urgent' })],
      ]),
    );
    await t.view.show();
    expect(tableRows(t.root)).toEqual([]);
    const empty = t.root.querySelector<HTMLElement>('.task-table-empty')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe('No tasks match the filters.');
    const filter = t.root.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter by priority"]',
    )!;
    filter.value = 'high';
    filter.dispatchEvent(new Event('change'));
    expect(tableRows(t.root)).toEqual(['High']);
    expect(empty.hidden).toBe(true);
  });
});

describe('tasks of one project', () => {
  const GAME = '00000000-0000-4000-a000-000000000001';
  const OTHER = '00000000-0000-4000-a000-000000000002';
  const inProject = (t: Task, projectId: string | null): Task => ({
    ...t,
    projectId,
  });

  it('shows only the chosen project’s tasks and adds new ones to it', async () => {
    const t = setup([
      inProject(task('Game 1', 'todo', 0), GAME),
      inProject(task('Other', 'todo', 1), OTHER),
      inProject(task('Loose', 'todo', 2), null),
      inProject(task('Game 2', 'done', 0), GAME),
    ]);
    t.view.setProject(GAME);
    await t.view.show();
    expect(t.rows('todo')).toEqual(['Game 1']);
    expect(t.rows('done')).toEqual(['Game 2']);
    expect(
      t.root.querySelector('[data-status="todo"] h2')?.textContent,
    ).toContain('(1)');

    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    add.value = 'Game 3';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.create',
      params: { title: 'Game 3', projectId: GAME },
    });
    expect(t.rows('todo')).toEqual(['Game 1', 'Game 3']);

    t.view.setProject(undefined);
    expect(t.rows('todo')).toEqual(['Game 1', 'Other', 'Loose', 'Game 3']);
  });

  it('numbers a move among every task, as the host does', async () => {
    const t = setup(
      [
        inProject(task('A', 'todo', 0), GAME),
        inProject(task('Other', 'todo', 1), OTHER),
        inProject(task('B', 'todo', 2), GAME),
      ],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    t.view.setProject(GAME);
    await t.view.show();
    expect(t.cards('todo')).toEqual(['A', 'B']);
    t.cardOf('A').querySelector<HTMLButtonElement>('button')!.focus();
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true }),
    );
    await t.settle();
    expect(t.cards('todo')).toEqual(['B', 'A']);
    const move = t.calls.find((c) => c.method === 'tasks.move');
    expect(move?.params).toMatchObject({ status: 'todo', index: 2 });
    t.view.setProject(undefined);
    expect(t.cards('todo')).toEqual(['Other', 'B', 'A']);
  });

  it('moves the open task to another project', async () => {
    const one = inProject(task('One', 'todo', 0), GAME);
    const t = setup([one], new Map(), {
      projects: () => [
        {
          id: GAME,
          name: 'Game',
          icon: '🎮',
          position: 0,
          folders: [],
          createdAt: '2026-12-09T00:00:00.000Z',
          updatedAt: '2026-12-09T00:00:00.000Z',
        },
        {
          id: OTHER,
          name: 'Other',
          icon: '',
          position: 1,
          folders: [],
          createdAt: '2026-12-09T00:00:00.000Z',
          updatedAt: '2026-12-09T00:00:00.000Z',
        },
      ],
    });
    await t.view.show(one.id);
    const select = t.root.querySelector<HTMLSelectElement>(
      '.task-project-select',
    )!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'No project',
      '🎮 Game',
      'Other',
    ]);
    expect(select.value).toBe(GAME);
    select.value = OTHER;
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.setFields')?.params).toEqual(
      { id: one.id, projectId: OTHER },
    );
    expect(t.errors).toEqual([]);
  });
});
