// @vitest-environment happy-dom
import type { PageRef, Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import type { Picker } from '../picker/picker.ts';
import { LAYOUT_KEY } from './tasks-context.ts';
import { setup, task } from './tasks-test-setup.ts';

afterEach(() => vi.useRealTimers());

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
    expect(t.root.querySelector('h2')!.textContent).toBe('To do 1');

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

  it('shows the empty state in place of the list and board until the first task', async () => {
    const t = setup([]);
    const showing = t.view.show();
    const empty = t.root.querySelector<HTMLElement>('.empty-state')!;
    // Not before the list has arrived: there may well be tasks.
    expect(empty.hidden).toBe(true);
    await showing;
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain('No tasks yet.');
    expect(document.activeElement).toBe(add);
    // No status sections, columns or table with nothing in them.
    expect(t.root.querySelector<HTMLElement>('.task-sections')!.hidden).toBe(
      true,
    );
    t.root
      .querySelector<HTMLButtonElement>('button[data-layout="board"]')!
      .click();
    expect(t.root.querySelector<HTMLElement>('.task-board')!.hidden).toBe(true);

    add.value = 'Playtest';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(empty.hidden).toBe(true);
  });

  it('keeps the keyboard in the view when the last task goes', async () => {
    const t = setup([task('Ship', 'todo', 0)]);
    await t.view.show();
    const del = t.root.querySelector<HTMLButtonElement>('.task button.icon')!;
    del.focus();
    del.click();
    del.click();
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.empty-state')!.hidden).toBe(
      false,
    );
    expect(document.activeElement).toBe(t.root.querySelector('.new-task'));
  });

  it('finishes and reopens a task with Space on its status circle', async () => {
    const t = setup([task('Sketch', 'todo', 0)]);
    await t.view.show();
    const mark = t.rowOf('Sketch').querySelector<Picker>('.task-status-mark')!;
    expect(mark.getAttribute('aria-label')).toMatch(/^T-\d+ status$/);
    expect(mark.textContent).toBe('To do');
    // Pressed, so it has focus: the redraw must not treat it as a text field.
    mark.focus();
    mark.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
    );
    await t.settle();
    expect(t.rows('done')).toEqual(['Sketch']);
    expect(mark.open).toBe(false);
    // The focus follows the task to its new row's circle.
    expect(document.activeElement).toBe(
      t.rowOf('Sketch').querySelector('.task-status-mark'),
    );

    const again = t.rowOf('Sketch').querySelector<Picker>('.task-status-mark')!;
    expect(again.textContent).toBe('Done');
    expect(again.querySelector('[data-icon="statusDone"]')).not.toBeNull();
    again.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
    );
    await t.settle();
    expect(t.rows('todo')).toEqual(['Sketch']);
  });

  it('adds a task to a status from its group’s +', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    const plus = t.root.querySelector<HTMLButtonElement>(
      '[data-status="doing"] .task-group-add',
    )!;
    expect(plus.getAttribute('aria-label')).toBe('Add a task to Doing');
    plus.click();
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    expect(document.activeElement).toBe(add);
    expect(add.getAttribute('aria-label')).toBe('New task in Doing');
    add.value = 'Paint';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.create')).toMatchObject({
      params: { title: 'Paint', status: 'doing' },
    });
    // Left empty, it adds to To do again.
    add.blur();
    expect(add.getAttribute('aria-label')).toBe('New task');
  });

  it('renames in place and keeps what is being typed over a refresh', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('Old', 'todo', 0), task('Other', 'doing', 0)]);
    await t.view.show();
    const title = t
      .rowOf('Old')
      .querySelector<HTMLTextAreaElement>('.task-title')!;
    title.focus();
    title.value = 'New na';
    title.dispatchEvent(new Event('input'));
    title.setSelectionRange(3, 3);

    // Someone else changes another task meanwhile.
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await vi.advanceTimersByTimeAsync(150);
    const typed = t
      .rowOf('New na')
      .querySelector<HTMLTextAreaElement>('.task-title')!;
    expect(document.activeElement).toBe(typed);
    // The redrawn title keeps the caret where it was.
    expect([typed.selectionStart, typed.selectionEnd]).toEqual([3, 3]);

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

  it('draws changes made while hidden when shown again, not before', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const old = task('Old', 'todo', 0);
    const t = setup([old]);
    await t.view.show();
    t.view.hide();
    const before = t.root.querySelector('.task-title');
    const renamed = { ...old, title: 'Renamed' };
    t.setTasks([renamed]);
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: {
        version: 1,
        trash: false,
        rows: { changed: [renamed], removed: [] },
      },
    });
    await vi.advanceTimersByTimeAsync(150);
    // An agent's changes don't redraw a hidden view under the user (#799).
    expect(t.root.querySelector('.task-title')).toBe(before);
    const shown = t.view.show();
    expect(t.rows('todo')).toEqual(['Renamed']);
    await shown;
  });

  it('keeps a row title on one line and saves it on Enter', async () => {
    const t = setup([task('Old', 'todo', 0)]);
    await t.view.show();
    const title = t
      .rowOf('Old')
      .querySelector<HTMLTextAreaElement>('.task-title')!;
    expect(title.tagName).toBe('TEXTAREA');
    title.focus();
    // A pasted line break becomes a space.
    title.value = 'Two\nlines';
    title.dispatchEvent(new Event('input'));
    expect(title.value).toBe('Two lines');
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
    });
    title.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.rename',
      params: { title: 'Two lines' },
    });
    expect(t.rows('todo')).toEqual(['Two lines']);
  });

  it('puts the trash icon back when Delete? is not pressed again', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    vi.useFakeTimers();
    const del = t.rowOf('A').querySelector<HTMLButtonElement>('button.icon')!;
    del.click();
    expect(del.textContent).toBe('Delete?');
    expect(del.title).toMatch(/^Press again to delete T-\d+$/);
    vi.advanceTimersByTime(3000);
    expect(del.dataset.armed).toBe('false');
    expect(del.querySelector('[data-icon="trash"]')).not.toBeNull();
    expect(del.getAttribute('aria-label')).toMatch(/^Delete T-\d+$/);
    expect(t.calls.some((c) => c.method === 'tasks.delete')).toBe(false);
  });

  it('changes status from the menu and deletes after a second press', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    const select = t.rowOf('A').querySelector<Picker>('.task-status-mark')!;
    select.value = 'doing';
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'doing', index: 0 },
    });
    expect(t.rows('doing')).toEqual(['A']);

    const del = t.rowOf('B').querySelector<HTMLButtonElement>('button.icon')!;
    expect(del.querySelector('[data-icon="trash"]')).not.toBeNull();
    expect(del.getAttribute('aria-label')).toMatch(/^Delete T-\d+$/);
    del.click();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.delete')).toBe(false);
    expect(del.textContent).toBe('Delete?');
    del.click();
    await t.settle();
    expect(t.rows('todo')).toEqual([]);
    // Focus goes to the next row shown, here in the next group.
    expect(document.activeElement).toBe(
      t.rowOf('A').querySelector('.task-key'),
    );
    expect(t.errors).toEqual([]);
  });

  it('offers Undo after a delete, which brings the task back in place', async () => {
    const notify = vi.fn();
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)], undefined, {
      trash: { notify, changed: vi.fn() },
    });
    await t.view.show();
    const del = t.rowOf('A').querySelector<HTMLButtonElement>('button.icon')!;
    const key = del.getAttribute('aria-label')!.replace('Delete ', '');
    del.click();
    del.click();
    await t.settle();
    expect(t.rows('todo')).toEqual(['B']);
    const [text, action] = notify.mock.calls[0] as [string, NoticeAction];
    expect(text).toBe(`Moved ${key} to the trash.`);
    expect(action.label).toBe('Undo');
    action.run();
    await t.settle();
    await t.settle();
    expect(t.rows('todo')).toEqual(['A', 'B']);
    expect(t.errors).toEqual([]);
  });

  it('brings a deleted row back with Ctrl+Z from the row that took its place', async () => {
    const notify = vi.fn();
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)], undefined, {
      trash: { notify, changed: vi.fn() },
    });
    await t.view.show();
    const del = t.rowOf('A').querySelector<HTMLButtonElement>('button.icon')!;
    del.click();
    del.click();
    await t.settle();
    // Focus lands on B's key, outside any text field.
    expect(document.activeElement?.closest('li')).toBe(t.rowOf('B'));
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await t.settle();
    await t.settle();
    expect(t.rows('todo')).toEqual(['A', 'B']);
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
      .querySelector<HTMLTextAreaElement>('.task-title')!;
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
      t.emit({
        type: 'event',
        event: 'tasks.changed',
        data: { version: 1, trash: false },
      });
    }
    await vi.advanceTimersByTimeAsync(150);
    expect(t.calls.filter((c) => c.method === 'tasks.list')).toHaveLength(2);
    expect(t.rows('todo')).toEqual(['From another window']);
  });

  it('applies the tasks a change elsewhere touched, without listing them all', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const kept = task('Kept', 'todo', 0);
    const moved = task('Moved', 'todo', 1);
    const gone = task('Gone', 'todo', 2);
    const t = setup([kept, moved, gone]);
    await t.view.show();
    const listed = t.calls.filter((c) => c.method === 'tasks.list').length;
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: {
        version: 1,
        rows: { changed: [{ ...moved, status: 'doing' }], removed: [] },
        trash: false,
      },
    });
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: {
        version: 2,
        rows: { changed: [], removed: [gone.id] },
        trash: true,
      },
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(t.calls.filter((c) => c.method === 'tasks.list')).toHaveLength(
      listed,
    );
    expect(t.rows('todo')).toEqual(['Kept']);
    expect(t.rows('doing')).toEqual(['Moved']);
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
      detail.querySelector<HTMLTextAreaElement>('.task-detail-title')!.value,
    ).toBe('Sketch');
    expect(detail.querySelector<Picker>('.picker')!.value).toBe('todo');
    // The description, and the box to comment on the task.
    expect(t.mounted).toEqual(['task-comment-editor', 'task-description']);
    expect(t.editorLabels).toEqual([
      expect.stringMatching(/^Comment on T-\d+$/),
      expect.stringMatching(/^Description of T-\d+$/),
    ]);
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
    const title =
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!;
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

  it('opens a new task with its title focused for typing', async () => {
    const fresh = task('', 'todo', 0);
    const t = setup([fresh]);
    await t.view.show(fresh.id, 'title');
    expect(document.activeElement).toBe(
      t.root.querySelector('.task-detail-title'),
    );
  });

  it('keeps a wrapping task title on one line', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const t = setup([sketch]);
    await t.view.show(sketch.id);
    const title =
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!;
    title.focus();
    // A paste with line breaks, then Enter to move on to the description.
    title.value = 'Sketch\nlevel 1';
    title.dispatchEvent(new Event('input'));
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
    });
    title.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    title.blur();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.rename',
      params: { id: sketch.id, title: 'Sketch level 1' },
    });
  });

  it('goes from the open task to the list when shown without one', async () => {
    const sketch = task('Sketch', 'todo', 0);
    const shown: (string | undefined)[] = [];
    const t = setup([sketch], new Map(), {
      onTaskShown: (id) => shown.push(id),
    });
    await t.view.show(sketch.id);
    await t.view.show();
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );
    // A slower earlier show gives way to the one after it.
    await Promise.all([t.view.show(sketch.id), t.view.show()]);
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );
    expect(t.root.querySelector<HTMLElement>('.task-list')!.hidden).toBe(false);
    expect(shown).toEqual([sketch.id, undefined]);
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
    expect(
      t.root.querySelector('.task-detail .view-head')?.contains(element),
    ).toBe(true);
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
    const title =
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!;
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
    const status = t.root.querySelector<Picker>('.task-detail .picker')!;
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
    const title =
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!;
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

describe('a long list of tasks', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, at) => task(`Task ${at}`, 'todo', at));

  it('draws only the rows near the view', async () => {
    const t = setup(many(1000));
    await t.view.show();
    const drawn = t.rows('todo');
    expect(drawn[0]).toBe('Task 0');
    expect(drawn.length).toBeGreaterThan(10);
    expect(drawn.length).toBeLessThan(200);
    expect(t.root.querySelector('h2')!.textContent).toBe('To do 1000');
  });

  it('brings a closed task back into view with focus on its row', async () => {
    const tasks = many(1000);
    const last = tasks.at(-1)!;
    const t = setup(tasks);
    await t.view.show(last.id);
    expect(t.rows('todo')).not.toContain('Task 999');
    t.root
      .querySelector<HTMLElement>('.task-detail-title')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    await t.settle();
    expect(t.rows('todo')).toContain('Task 999');
    expect(document.activeElement).toBe(
      t.root.querySelector(`[data-focus-key="${last.id}:open"]`),
    );
  });

  it('tells screen readers where each row stands in the list', async () => {
    const t = setup(many(1000));
    await t.view.show();
    const first = t.root.querySelector('li.task')!;
    expect(first.getAttribute('aria-posinset')).toBe('1');
    expect(first.getAttribute('aria-setsize')).toBe('1000');
  });

  it('moves focus to a neighbour that was not drawn after a delete', async () => {
    const tasks = many(1000);
    const t = setup(tasks);
    await t.view.show();
    const drawn = t.rows('todo');
    const last = tasks.find((task) => task.title === drawn.at(-1))!;
    const next = tasks[tasks.indexOf(last) + 1]!;
    expect(drawn).not.toContain(next.title);
    const del = t.root.querySelector<HTMLButtonElement>(
      `[data-focus-key="${last.id}:delete"]`,
    )!;
    del.focus();
    del.click();
    del.click();
    await t.settle();
    expect(document.activeElement).toBe(
      t.root.querySelector(`[data-focus-key="${next.id}:open"]`),
    );
  });

  it('tells screen readers how long the table is', async () => {
    const stored = new Map([[LAYOUT_KEY, 'table']]);
    const t = setup(many(1000), stored);
    await t.view.show();
    const table = t.root.querySelector('.task-db-table table')!;
    expect(table.getAttribute('aria-rowcount')).toBe('1001');
    const rows = table.querySelectorAll('tbody tr[data-id]');
    expect(rows.length).toBeLessThan(200);
    expect(rows[1]!.getAttribute('aria-rowindex')).toBe('3');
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
    const mark = t.rowOf('Sketch').querySelector<Picker>('.task-status-mark')!;
    mark.value = 'done';
    mark.dispatchEvent(new Event('change'));
    // At once, before the host answers.
    const last = t.onTasks.mock.calls.at(-1)![0] as Task[];
    expect(last.map((x) => x.status)).toEqual(['done']);
  });
});

describe('tasks of one project', () => {
  const GAME = '00000000-0000-4000-a000-000000000001';
  const OTHER = '00000000-0000-4000-a000-000000000002';
  const inProject = (t: Task, projectId: string | null): Task => ({
    ...t,
    projectId,
  });
  const project = (
    id: string,
    name: string,
    icon: string,
    position: number,
  ) => ({
    id,
    name,
    icon,
    color: null,
    pinned: false,
    position,
    folders: [],
    ai: null,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  });
  const PROJECTS = [
    project(GAME, 'Game', '🎮', 0),
    project(OTHER, 'Other', '', 1),
  ];

  it('adds a task with the date, project and priority its words set', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0));
    const t = setup([], new Map(), { projects: () => PROJECTS });
    t.view.setProject(GAME);
    await t.view.show();
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    add.value = 'Draw the map tomorrow #other !high';
    add.dispatchEvent(new Event('input'));
    const chips = () =>
      [...t.root.querySelectorAll('.task-word-chip')].map((c) => c.textContent);
    expect(chips()).toEqual(['Due tomorrow', 'Other', 'High priority']);
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.create',
      params: {
        title: 'Draw the map',
        dueDate: '2026-12-11',
        projectId: OTHER,
        priority: 'high',
      },
    });
    expect(chips()).toEqual([]);
    expect(t.root.querySelector('[role="status"]')?.textContent).toContain(
      'added to another project',
    );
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
    expect(t.root.querySelector('[data-status="todo"] h2')?.textContent).toBe(
      'To do 1',
    );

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

  it('leaves an archived project’s tasks out of All projects only', async () => {
    const archived = {
      ...project(OTHER, 'Other', '', 1),
      archivedAt: '2026-12-11T10:00:00.000Z',
    };
    const t = setup(
      [
        inProject(task('Game 1', 'todo', 0), GAME),
        inProject(task('Old', 'todo', 1), OTHER),
        inProject(task('Loose', 'todo', 2), null),
      ],
      new Map(),
      {
        projects: () => [PROJECTS[0]!],
        archivedProjects: () => [archived],
      },
    );
    await t.view.show();
    expect(t.rows('todo')).toEqual(['Game 1', 'Loose']);
    // Chosen from Archived projects, it shows to be read.
    t.view.setProject(OTHER);
    expect(t.rows('todo')).toEqual(['Old']);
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
    const t = setup([one], new Map(), { projects: () => PROJECTS });
    await t.view.show(one.id);
    const select = t.root.querySelector<Picker>('.task-project-select')!;
    expect([...select.choices].map((o) => o.text)).toEqual([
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
