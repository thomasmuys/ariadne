// @vitest-environment happy-dom
import type { TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';
import { setup, task } from '../tasks/tasks-test-setup.ts';

type Harness = ReturnType<typeof setup>;

const press = (key: string, init: KeyboardEventInit = {}) => {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

/** The title of the task whose key or card has focus. */
const focusedTitle = (t: Harness) => {
  const row = document.activeElement?.closest<HTMLElement>('[data-id]');
  return t.view && row
    ? (row.querySelector<HTMLTextAreaElement>('.task-title')?.value ??
        row.querySelector('.task-card-title')?.textContent ??
        row.dataset.id)
    : undefined;
};

const menu = (t: Harness) =>
  t.root.querySelector<HTMLElement>('.task-key-menu')!;
const search = (t: Harness) =>
  menu(t).querySelector<HTMLInputElement>('input')!;
const options = (t: Harness) =>
  [...menu(t).querySelectorAll('[role="option"]')].map(
    (o) => o.textContent ?? '',
  );

/** Types `text` into the open menu's search field. */
function type(t: Harness, text: string): void {
  search(t).value = text;
  search(t).dispatchEvent(new Event('input'));
}

const keyOf = (t: Harness, title: string) =>
  t.rowOf(title).querySelector<HTMLElement>('.task-open')!;

const label = (id: string, name: string): TaskLabel => ({
  id,
  name,
  color: 'blue',
});

describe('moving through tasks from the keyboard', () => {
  it('moves the focus with J and K, and the arrows on a task key', async () => {
    const t = setup([
      task('A', 'todo', 0),
      task('B', 'todo', 1),
      task('C', 'doing', 0),
    ]);
    await t.view.show();
    (document.activeElement as HTMLElement | null)?.blur();

    // From nowhere in the list, J goes to the first task.
    expect(press('j').defaultPrevented).toBe(true);
    expect(focusedTitle(t)).toBe('A');
    press('j');
    expect(focusedTitle(t)).toBe('B');
    // On to the next status.
    press('ArrowDown');
    expect(focusedTitle(t)).toBe('C');
    // The last task stays put.
    press('J');
    expect(focusedTitle(t)).toBe('C');
    press('k');
    press('ArrowUp');
    expect(focusedTitle(t)).toBe('A');
  });

  it('leaves letters alone in a field and with Ctrl', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    const title = t.rowOf('A').querySelector<HTMLElement>('.task-title')!;
    title.focus();
    expect(press('j').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(title);

    keyOf(t, 'A').focus();
    expect(press('j', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press('s', { altKey: true }).defaultPrevented).toBe(false);
    expect(menu(t).hidden).toBe(true);
  });

  it('moves on with J and K from a task’s status circle', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    t.rowOf('A').querySelector<HTMLElement>('.task-status-mark')!.focus();
    expect(press('j').defaultPrevented).toBe(true);
    expect(focusedTitle(t)).toBe('B');
  });

  it('opens the status menu with S, and selects with X, on a status circle', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    t.rowOf('A').querySelector<HTMLElement>('.task-status-mark')!.focus();
    expect(press('s').defaultPrevented).toBe(true);
    expect(menu(t).hidden).toBe(false);
    press('Escape');
    t.rowOf('A').querySelector<HTMLElement>('.task-status-mark')!.focus();
    press('x');
    expect(t.rowOf('A').dataset.selected).toBe('true');
  });

  it('moves down the table in the order it shows', async () => {
    const stored = new Map([[LAYOUT_KEY, 'table']]);
    const t = setup(
      [task('A', 'todo', 0), task('B', 'done', 0), task('C', 'todo', 1)],
      stored,
    );
    await t.view.show();
    const keyIn = (title: string) =>
      [...t.root.querySelectorAll<HTMLElement>('.task-table tbody tr')]
        .find(
          (tr) =>
            tr.querySelector<HTMLTextAreaElement>('.task-title')?.value ===
            title,
        )!
        .querySelector<HTMLElement>('.task-open')!;
    keyIn('A').focus();
    press('j');
    expect(document.activeElement).toBe(keyIn('C'));
    press('ArrowDown');
    expect(document.activeElement).toBe(keyIn('B'));
  });

  it('moves between board cards with J and K as with the arrows', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)], stored);
    await t.view.show();
    t.cardOf('A').querySelector<HTMLElement>('.task-card-open')!.focus();
    press('j');
    expect(focusedTitle(t)).toBe('B');
    press('k');
    expect(focusedTitle(t)).toBe('A');
  });

  it('opens the task on its title with Enter, and Escape comes back to it', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    // Enter on a button is a click with no pointer (detail 0).
    keyOf(t, 'B').dispatchEvent(new MouseEvent('click', { detail: 0 }));
    await t.settle();
    await t.settle();
    const title =
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!;
    expect(document.activeElement).toBe(title);
    press('Escape');
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );
    expect(focusedTitle(t)).toBe('B');
  });

  it('keeps the focus on the task through a refresh', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    keyOf(t, 'B').focus();
    await t.view.refresh();
    expect(focusedTitle(t)).toBe('B');
  });
});

describe('changing a task with a letter key', () => {
  it('sets the priority of the focused task from a menu found by typing', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    keyOf(t, 'B').focus();

    press('p');
    expect(menu(t).hidden).toBe(false);
    expect(document.activeElement).toBe(search(t));
    expect(menu(t).getAttribute('aria-label')).toBe(
      `Set the priority of ${keyOf(t, 'B').textContent}`,
    );
    // Its priority now carries a check.
    expect(
      menu(t).querySelector('[data-current="true"]')?.textContent,
    ).toContain('No priority');

    type(t, 'hi');
    expect(options(t)).toEqual(['High']);
    press('Enter');
    await t.settle();

    expect(menu(t).hidden).toBe(true);
    expect(focusedTitle(t)).toBe('B');
    const id = t.rowOf('B').dataset.id;
    expect(t.calls.filter((c) => c.method === 'tasks.changeMany')).toEqual([
      {
        method: 'tasks.changeMany',
        params: { ids: [id], change: { field: 'priority', priority: 'high' } },
      },
    ]);
    expect(
      t.rowOf('B').querySelector<HTMLElement>('.task-priority')?.dataset
        .priority,
    ).toBe('high');

    // Ctrl+Z on the task takes it back.
    press('z', { ctrlKey: true });
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.undoMany')).toBe(true);
    expect(
      t.rowOf('B').querySelector<HTMLElement>('.task-priority')?.dataset
        .priority,
    ).toBe('none');
  });

  it('opens the task’s date picker with D, and comes back to the task', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('d');
    const due = t.rowOf('A').querySelector<HTMLElement>('.date-picker')!;
    expect(due.getAttribute('aria-expanded')).toBe('true');
    const words =
      document.querySelector<HTMLInputElement>('.date-picker-input')!;
    expect(document.activeElement).toBe(words);
    words.value = '2027-03-04';
    words.dispatchEvent(new Event('input'));
    words.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await t.settle();
    await t.settle();
    expect(due.getAttribute('aria-expanded')).toBe('false');
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(true);
    expect(focusedTitle(t)).toBe('A');
  });

  it('moves the task to another status, and the focus goes with it', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('s');
    type(t, 'done');
    press('Enter');
    await t.settle();
    expect(t.rowOf('A').closest('section')?.dataset.status).toBe('done');
    expect(focusedTitle(t)).toBe('A');
  });

  it('closes the menu with Escape and changes nothing', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('m');
    expect(options(t)).toContain('No project');
    press('Escape');
    expect(menu(t).hidden).toBe(true);
    expect(focusedTitle(t)).toBe('A');
    expect(t.calls.some((c) => c.method === 'tasks.changeMany')).toBe(false);
  });

  it('toggles a label of one task, and offers labels for several', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    t.setLabels([label('l1', 'Bug'), label('l2', 'Docs')]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('l');
    expect(options(t)).toEqual(['Bug', 'Docs']);
    type(t, 'do');
    press('Enter');
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'tasks.changeMany')?.params,
    ).toMatchObject({ change: { field: 'label', labelId: 'l2', on: true } });

    // X selects, and the keys then change every selected task.
    press('x');
    keyOf(t, 'B').focus();
    press('x');
    expect(t.root.querySelectorAll('[data-selected="true"]').length).toBe(2);
    press('l');
    expect(menu(t).getAttribute('aria-label')).toBe(
      'Add or take off a label on 2 tasks',
    );
    expect(
      [...menu(t).querySelectorAll('[role="group"]')].map((g) =>
        g.getAttribute('aria-labelledby')
          ? document.getElementById(g.getAttribute('aria-labelledby')!)
              ?.textContent
          : undefined,
      ),
    ).toEqual(['Add', 'Take off']);
    // Escape closes only the menu: the tasks stay selected.
    press('Escape');
    expect(menu(t).hidden).toBe(true);
    expect(t.root.querySelectorAll('[data-selected="true"]').length).toBe(2);
  });

  it('says so when there are no labels to put on', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    expect(press('l').defaultPrevented).toBe(true);
    expect(menu(t).hidden).toBe(true);
    expect(t.root.textContent).toContain('There are no labels yet');
  });

  it('sets the status of a board card, and the focus stays on it', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)], stored);
    await t.view.show();
    t.cardOf('B').querySelector<HTMLElement>('.task-card-open')!.focus();
    press('s');
    type(t, 'doing');
    press('Enter');
    await t.settle();
    expect(
      t.cardOf('B').closest('[data-status]')?.getAttribute('data-status'),
    ).toBe('doing');
    expect(focusedTitle(t)).toBe('B');
  });

  it('undoes a delete made after a key change, not the key change', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)], new Map(), {
      trash: { notify: () => {}, changed: () => {} },
    });
    await t.view.show();
    keyOf(t, 'A').focus();
    press('p');
    type(t, 'high');
    press('Enter');
    await t.settle();
    const del = t
      .rowOf('B')
      .querySelector<HTMLElement>('[data-focus-key$=":delete"]')!;
    del.click();
    del.click(); // The second press deletes.
    await t.settle();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.delete')).toBe(true);
    keyOf(t, 'A').focus();
    press('z', { ctrlKey: true });
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.undoMany')).toBe(false);
  });

  it('leaves the focus where it went when the menu loses it', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('p');
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(menu(t).hidden).toBe(true);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('does nothing while another view shows', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    t.view.hide();
    expect(press('p').defaultPrevented).toBe(false);
    expect(press('j').defaultPrevented).toBe(false);
  });

  it('closes the menu when the view hides', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    keyOf(t, 'A').focus();
    press('p');
    t.view.hide();
    expect(menu(t).hidden).toBe(true);
  });
});

describe('the palette on a task', () => {
  /** The commands on the task, not the Display menu's. */
  const onTask = (t: Harness) =>
    t.view.commands().filter((c) => c.id.startsWith('tasks.key.'));
  it('lists the actions on the task with focus, and runs them', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    expect(onTask(t)).toEqual([]);
    const key = keyOf(t, 'A');
    key.focus();
    const commands = onTask(t);
    expect(commands.map((c) => [c.title, c.letter])).toEqual([
      [`Set the status of ${key.textContent}`, 's'],
      [`Set the priority of ${key.textContent}`, 'p'],
      [`Set the due date of ${key.textContent}`, 'd'],
      [`Add or take off a label on ${key.textContent}`, 'l'],
      [`Move ${key.textContent} to a project`, 'm'],
      [`Select ${key.textContent}`, 'x'],
    ]);

    // The palette, a modal, takes the focus: the task stays the one.
    const palette = document.createElement('div');
    palette.setAttribute('aria-modal', 'true');
    const input = document.createElement('input');
    palette.append(input);
    document.body.append(palette);
    input.focus();
    expect(onTask(t)).toHaveLength(6);
    // It gives the focus back before a command runs.
    key.focus();
    onTask(t)[1]!.run();
    expect(menu(t).hidden).toBe(false);
    press('Escape');

    // Focus elsewhere in the window: no task to act on.
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    expect(onTask(t)).toEqual([]);
  });
});
