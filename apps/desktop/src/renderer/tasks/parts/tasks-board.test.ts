// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { createTasksView } from '../tasks-view.ts';
import { drag, setup, stackCards, task } from '../tasks-test-setup.ts';

afterEach(() => vi.useRealTimers());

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
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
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
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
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

  it("marks a card's unset fields empty for the card to hide", async () => {
    const set: Task = {
      ...task('B', 'todo', 1),
      priority: 'high',
      dueDate: '2026-12-24',
    };
    const t = setup(
      [task('A', 'todo', 0), set],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    const empty = (title: string) =>
      [
        ...t
          .cardOf(title)
          .querySelectorAll<HTMLElement>('.task-card-fields > *'),
      ].map((field) => [field.className, field.dataset.empty]);
    expect(empty('A')).toEqual([
      ['picker task-priority', 'true'],
      ['picker date-picker task-due', 'true'],
      ['task-labels', 'true'],
    ]);
    expect(empty('B')).toEqual([
      ['picker task-priority', 'false'],
      ['picker date-picker task-due', 'false'],
      ['task-labels', 'true'],
    ]);
    // Empty fields stay in the tab order, so the keyboard can reach them.
    const priority = t.cardOf('A').querySelector<Picker>('.task-priority')!;
    expect(priority.tabIndex).toBe(0);
    // Picking a priority shows it at once, before the host answers.
    priority.value = 'low';
    priority.dispatchEvent(new Event('change'));
    expect(priority.dataset.empty).toBe('false');
  });

  it('shows changes from another window on the board', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const a = task('A', 'todo', 0);
    const t = setup([a], new Map([[LAYOUT_KEY, 'board']]));
    await t.view.show();
    t.setTasks([{ ...a, status: 'done' }]);
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(t.cards('todo')).toEqual([]);
    expect(t.cards('done')).toEqual(['A']);
  });
});

describe('a long board column', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, at) => task(`Task ${at}`, 'todo', at));
  const board = new Map([[LAYOUT_KEY, 'board']]);

  it('draws only the cards near the view', async () => {
    const t = setup(many(1000), board);
    await t.view.show();
    const drawn = t.cards('todo');
    expect(drawn[0]).toBe('Task 0');
    expect(drawn.length).toBeGreaterThan(5);
    expect(drawn.length).toBeLessThan(200);
    expect(t.root.querySelector('.task-column h2')!.textContent).toBe(
      'To do 1000',
    );
    const first = t.root.querySelector('li.task-card')!;
    expect(first.getAttribute('aria-posinset')).toBe('1');
    expect(first.getAttribute('aria-setsize')).toBe('1000');
  });

  it('draws the next card when the arrow key goes past the drawn ones', async () => {
    const tasks = many(1000);
    const t = setup(tasks, board);
    await t.view.show();
    const drawn = t.cards('todo');
    const last = tasks.find((one) => one.title === drawn.at(-1))!;
    const next = tasks[tasks.indexOf(last) + 1]!;
    expect(drawn).not.toContain(next.title);
    const open = t.root.querySelector<HTMLElement>(
      `[data-focus-key="${last.id}:open"]`,
    )!;
    open.focus();
    open.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(document.activeElement).toBe(
      t.root.querySelector(`[data-focus-key="${next.id}:open"]`),
    );
  });

  it('keeps its columns, and the cards drawn, when a task changes', async () => {
    const tasks = many(1000);
    const t = setup(tasks, board);
    await t.view.show();
    const column = t.root.querySelector('.task-column[data-status="todo"]');
    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(t.root.querySelector('.task-column[data-status="todo"]')).not.toBe(
      column,
    );
    const shown = t.root.querySelector('.task-column[data-status="todo"]');
    await t.view.refresh();
    expect(t.root.querySelector('.task-column[data-status="todo"]')).toBe(
      shown,
    );
    expect(t.cards('todo')[0]).toBe('Task 0');
  });
});
