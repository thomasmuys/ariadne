// @vitest-environment happy-dom
import type { HostEvent, Task, TaskStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTasksView, groupByStatus } from './tasks-view.ts';

let next = 1;
function task(title: string, status: TaskStatus, position: number): Task {
  const n = next++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
    status,
    position,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

/** A fake host that keeps tasks the way the real one does. */
function setup(initial: Task[]) {
  document.body.innerHTML = '<section id="tasks" hidden></section>';
  let tasks = [...initial];
  const calls: { method: string; params: unknown }[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const errors: unknown[] = [];
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const p = params as {
        id: string;
        title: string;
        status: TaskStatus;
        index: number;
      };
      switch (method) {
        case 'tasks.list':
          return tasks;
        case 'tasks.create': {
          const created = task(p.title, 'todo', 99);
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
          tasks = tasks.map((t) =>
            t.id === p.id ? { ...t, status: p.status, position: p.index } : t,
          );
          return tasks.filter((t) => t.id === p.id);
        }
        case 'tasks.delete':
          tasks = tasks.filter((t) => t.id !== p.id);
          return { deleted: p.id };
      }
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (l: (event: HostEvent) => void) => {
      listener = l;
      return () => {};
    },
  };
  const root = document.querySelector<HTMLElement>('#tasks')!;
  const view = createTasksView({
    root,
    api: api as never,
    onError: (error) => errors.push(error),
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
  return {
    api,
    root,
    view,
    calls,
    errors,
    rows,
    rowOf,
    settle,
    emit: (event: HostEvent) => listener(event),
    setTasks: (list: Task[]) => (tasks = list),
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
    const select = t.rowOf('A').querySelector<HTMLSelectElement>('select')!;
    select.value = 'doing';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'doing', index: 0 },
    });
    expect(t.rows('doing')).toEqual(['A']);

    const del = t.rowOf('B').querySelector<HTMLButtonElement>('button')!;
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
});
