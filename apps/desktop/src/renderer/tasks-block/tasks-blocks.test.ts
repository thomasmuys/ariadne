// @vitest-environment happy-dom
import {
  ALL_TASKS_BLOCK,
  type Task,
  type TaskLabel,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { task } from '../tasks-test-setup.ts';
import { createTasksBlocks, type TasksBlocksOptions } from './tasks-blocks.ts';
import type { Picker } from '../picker/picker.ts';

const LABEL: TaskLabel = {
  id: '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d',
  name: 'Art',
  color: 'blue',
};

afterEach(() => {
  document.body.replaceChildren();
});

/** A deferred answer the test settles when it wants. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(list: Task[], filter: Partial<TasksBlockFilter> = {}) {
  const state = { tasks: list as readonly Task[], ready: true };
  const moves: {
    params: unknown;
    answer: ReturnType<typeof deferred<Task[]>>;
  }[] = [];
  const call = vi.fn((method: string, params?: unknown) => {
    if (method === 'taskLabels.list') return Promise.resolve([LABEL]);
    if (method === 'tasks.move') {
      const answer = deferred<Task[]>();
      moves.push({ params, answer });
      return answer.promise;
    }
    return Promise.reject(new Error(`unexpected ${method}`));
  });
  const options: TasksBlocksOptions = {
    api: { call } as unknown as TasksBlocksOptions['api'],
    tasks: () => state.tasks,
    ready: () => state.ready,
    projects: () => [],
    pageProject: () => null,
    takeTasks: vi.fn((next: readonly Task[]) => {
      state.tasks = next;
      blocks.refresh();
    }),
    loadTasks: vi.fn(() => Promise.resolve()),
    openTask: vi.fn(),
    run: (work) => void work,
    showError: vi.fn(),
  };
  const blocks = createTasksBlocks(options);
  const dom = document.createElement('div');
  document.body.append(dom);
  const setFilter = vi.fn();
  const view = blocks.editor.mount(
    dom,
    { ...ALL_TASKS_BLOCK, ...filter },
    setFilter,
  );
  const titles = () =>
    [...dom.querySelectorAll('.tasks-block-title')].map((e) => e.textContent);
  const box = (t: Task) =>
    dom.querySelector<HTMLButtonElement>(`[data-focus-key="${t.id}:done"]`)!;
  const tick = (t: Task) => box(t).click();
  return {
    dom,
    state,
    blocks,
    view,
    options,
    moves,
    setFilter,
    titles,
    box,
    tick,
  };
}

describe('a tasks block', () => {
  it('says it is loading until tasks have loaded, then lists the matches', () => {
    const a = task('Slots', 'todo', 0);
    const b = task('Icons', 'done', 0);
    const { dom, state, blocks, titles } = setup([a, b], { status: 'open' });
    expect(titles()).toEqual(['Slots']);
    state.ready = false;
    blocks.refresh();
    expect(dom.textContent).toContain('Loading tasks…');
  });

  it('says when nothing matches', () => {
    const { dom } = setup([task('Icons', 'done', 0)], { status: 'open' });
    expect(dom.querySelector('.tasks-block-note')?.textContent).toBe(
      'No tasks match these filters.',
    );
  });

  it('ticks a task off at once, keeps it in place, and takes the host’s answer', async () => {
    const a = task('Slots', 'todo', 0);
    const b = task('Drag', 'todo', 1);
    const old = task('Icons', 'done', 0);
    const s = setup([a, b, old], { status: 'open' });
    s.tick(a);
    expect(s.moves[0]?.params).toEqual({ id: a.id, status: 'done', index: 1 });
    expect(s.titles()).toEqual(['Slots', 'Drag']);
    expect(s.box(a).getAttribute('aria-pressed') === 'true').toBe(true);
    // An older list lands meanwhile: the tick stays on top of it.
    s.blocks.refresh();
    expect(s.box(a).getAttribute('aria-pressed') === 'true').toBe(true);
    const moved = { ...a, status: 'done' as const, position: 1 };
    s.moves[0]!.answer.resolve([moved]);
    await flush();
    expect(s.options.takeTasks).toHaveBeenCalledWith([moved, b, old]);
    expect(s.titles()).toEqual(['Slots', 'Drag']);
    expect(s.box(a).getAttribute('aria-pressed') === 'true').toBe(true);
  });

  it('adds the next copy of a repeating task it ticks off', async () => {
    const repeat = { rule: 'daily', from: 'due' } as const;
    const a = { ...task('Water plants', 'todo', 0), repeat };
    const s = setup([a], { status: 'open' });
    s.tick(a);
    const done = { ...a, status: 'done' as const, repeat: null };
    const copy = { ...task('Water plants', 'todo', 0), repeat };
    s.moves[0]!.answer.resolve([done, copy]);
    await flush();
    expect(s.options.takeTasks).toHaveBeenCalledWith([done, copy]);
    // The ticked one stays in place, the copy follows it unticked.
    expect(s.titles()).toEqual(['Water plants', 'Water plants']);
    expect(s.box(copy).getAttribute('aria-pressed') === 'true').toBe(false);
  });

  it('keeps focus on the box through a redraw', () => {
    const a = task('Slots', 'todo', 0);
    const s = setup([a]);
    s.box(a).focus();
    s.blocks.refresh();
    expect(document.activeElement).toBe(s.box(a));
  });

  it('waits to redraw while a pointer is down in it', () => {
    const a = task('Slots', 'todo', 0);
    const s = setup([a]);
    s.box(a).dispatchEvent(new Event('pointerdown', { bubbles: true }));
    s.state.tasks = [{ ...a, title: 'Renamed' }];
    s.blocks.refresh();
    expect(s.titles()).toEqual(['Slots']);
    document.dispatchEvent(new Event('pointerup'));
    expect(s.titles()).toEqual(['Renamed']);
  });

  it('puts the box back and reloads when the host refuses', async () => {
    const a = task('Slots', 'todo', 0);
    const s = setup([a]);
    s.tick(a);
    s.moves[0]!.answer.reject(new Error('gone'));
    await flush();
    expect(s.box(a).getAttribute('aria-pressed') === 'true').toBe(false);
    expect(s.options.showError).toHaveBeenCalled();
    expect(s.options.loadTasks).toHaveBeenCalled();
  });

  it('asks about open subtasks first, and a closed page cancels the question', async () => {
    const parent = task('Inventory', 'todo', 0);
    const child = { ...task('Slots', 'todo', 1), parentId: parent.id };
    const s = setup([parent, child]);
    s.tick(parent);
    const question = document.querySelector<HTMLElement>('.subtasks-confirm')!;
    expect(question.hidden).toBe(false);
    expect(s.box(parent).getAttribute('aria-pressed') === 'true').toBe(false);
    expect(s.moves).toEqual([]);
    s.view.destroy();
    await flush();
    expect(question.hidden).toBe(true);
    expect(s.moves).toEqual([]);
  });

  it('waits for no pointerup from a filter, whose menu may take it', () => {
    const a = task('Slots', 'todo', 0);
    const s = setup([a]);
    s.dom
      .querySelector('.tasks-block-filter')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    s.state.tasks = [{ ...a, title: 'Renamed' }];
    s.blocks.refresh();
    expect(s.titles()).toEqual(['Renamed']);
  });

  it('keeps an open filter menu as it is through a refresh, and fills it once closed', async () => {
    const epic = { ...task('Combat', 'todo', 0), kind: 'epic' as const };
    const s = setup([task('Slots', 'todo', 0)]);
    const filter = s.dom.querySelector<Picker>('[aria-label="Epic"]')!;
    filter.focus();
    filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    const keysOn = filter.getAttribute('aria-activedescendant');
    expect(filter.open).toBe(true);
    s.state.tasks = [...s.state.tasks, epic];
    s.blocks.refresh();
    expect(filter.open).toBe(true);
    expect(filter.getAttribute('aria-activedescendant')).toBe(keysOn);
    expect(filter.choices.map((c) => c.text)).not.toContain(
      `${epic.key} Combat`,
    );
    filter.close();
    await flush();
    expect(filter.choices.map((c) => c.text)).toContain(`${epic.key} Combat`);
  });

  it('shows the saved filter again when a change is not taken', () => {
    const s = setup([task('Slots', 'todo', 0)]);
    const status = s.dom.querySelector<Picker>('[aria-label="Status"]')!;
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    expect(status.value).toBe('any');
  });

  it('sends the answer about subtasks with the move', async () => {
    const parent = task('Inventory', 'todo', 0);
    const child = { ...task('Slots', 'todo', 1), parentId: parent.id };
    const s = setup([parent, child]);
    s.tick(parent);
    const finish = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.subtasks-confirm button',
      ),
    ].find((b) => b.textContent === 'Finish it too')!;
    finish.click();
    await flush();
    expect(s.moves[0]?.params).toMatchObject({
      id: parent.id,
      status: 'done',
      subtasks: 'done',
    });
    expect(document.activeElement).toBe(s.box(parent));
    // Both show as done while the move is on its way.
    expect(s.box(parent).getAttribute('aria-pressed') === 'true').toBe(true);
    expect(s.box(child).getAttribute('aria-pressed') === 'true').toBe(true);
  });

  it('opens a task from its title', () => {
    const a = task('Slots', 'todo', 0);
    const s = setup([a]);
    s.dom.querySelector<HTMLButtonElement>('.tasks-block-open')!.click();
    expect(s.options.openTask).toHaveBeenCalledWith(a.id);
  });

  it('saves a changed filter, and names a chosen label once labels load', async () => {
    const s = setup([task('Slots', 'todo', 0)], {
      label: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    });
    const selects = [...s.dom.querySelectorAll<Picker>('.tasks-block-filter')];
    const label = selects.find(
      (e) => e.getAttribute('aria-label') === 'Label',
    )!;
    expect(label.textContent).toBe('Loading…');
    await flush();
    expect(label.textContent).toBe('Deleted');
    expect(label.choices.map((c) => c.text)).toContain('Art');
    const status = selects.find(
      (e) => e.getAttribute('aria-label') === 'Status',
    )!;
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    expect(s.setFilter).toHaveBeenCalledWith({
      ...ALL_TASKS_BLOCK,
      label: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      status: 'done',
    });
  });

  it('draws a board with a column per status', () => {
    const s = setup([task('Slots', 'todo', 0), task('Drag', 'doing', 0)], {
      layout: 'board',
      status: 'open',
    });
    expect(
      [...s.dom.querySelectorAll('.tasks-block-status')].map(
        (e) => e.textContent,
      ),
    ).toEqual(['To do 1', 'Doing 1']);
  });

  it('draws again only when its filter changed', () => {
    const s = setup([task('Slots', 'todo', 0), task('Icons', 'done', 0)]);
    const list = s.dom.querySelector('.tasks-block-list');
    s.view.update({ ...ALL_TASKS_BLOCK });
    expect(s.dom.querySelector('.tasks-block-list')).toBe(list);
    s.view.update({ ...ALL_TASKS_BLOCK, status: 'done' });
    expect(s.titles()).toEqual(['Icons']);
  });
});
