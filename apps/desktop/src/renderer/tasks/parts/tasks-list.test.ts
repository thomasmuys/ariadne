// @vitest-environment happy-dom
import type { Task, TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import { FOLDED_KEY } from '../folded-groups.ts';
import { FILTERS_KEY } from '../task-fields.ts';
import { drag, setup, task } from '../tasks-test-setup.ts';

const BUG: TaskLabel = {
  id: '00000000-0000-4000-9000-000000000201',
  name: 'Bug',
  color: 'red',
};

const tasks = (): Task[] => [
  { ...task('Crash', 'todo', 0), priority: 'urgent', labels: [BUG.id] },
  { ...task('Typo', 'doing', 0), priority: 'low' },
  { ...task('Docs', 'done', 0), priority: 'urgent' },
];

type Harness = ReturnType<typeof setup>;

function pick(t: Harness, name: string, value: string): void {
  const picker = t.root.querySelector<Picker>(`[aria-label="${name}"]`)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
}

/** Each group's heading and the titles of the rows drawn under it. */
const groups = (t: Harness) =>
  [...t.root.querySelectorAll<HTMLElement>('.task-sections > section')].map(
    (section): [string, string[]] => [
      section.querySelector('h2')!.textContent,
      [...section.querySelectorAll<HTMLTextAreaElement>('.task-title')].map(
        (title) => title.value,
      ),
    ],
  );

const section = (t: Harness, name: string) =>
  [...t.root.querySelectorAll<HTMLElement>('.task-sections > section')].find(
    (s) => s.querySelector('.task-group-name')!.textContent === name,
  )!;

const foldButton = (t: Harness, name: string) =>
  section(t, name).querySelector<HTMLButtonElement>('.task-group-fold')!;

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

async function shown(t: Harness): Promise<Harness> {
  t.setLabels([BUG]);
  await t.view.show();
  return t;
}

describe('grouping the list', () => {
  it('groups by priority from Display, and keeps it for the next start', async () => {
    const t = await shown(setup(tasks()));
    const display = t.root.querySelector<HTMLButtonElement>(
      '.task-display > button',
    )!;
    expect(display.textContent).toBe('Display');
    display.click();
    expect(
      t.root.querySelector<HTMLElement>('#task-display-panel')!.hidden,
    ).toBe(false);
    pick(t, 'Grouping', 'priority');
    expect(groups(t)).toEqual([
      ['Urgent 2', ['Crash', 'Docs']],
      ['High 0', []],
      ['Medium 0', []],
      ['Low 1', ['Typo']],
      ['No priority 0', []],
    ]);
    expect(JSON.parse(t.stored.get(FILTERS_KEY)!)).toMatchObject({
      listGroup: 'priority',
    });

    const again = await shown(setup(tasks(), t.stored));
    expect(groups(again).map(([name]) => name)).toEqual([
      'Urgent 2',
      'High 0',
      'Medium 0',
      'Low 1',
      'No priority 0',
    ]);
    expect(again.errors).toEqual([]);
  });

  it('hides empty groups, and lists every task without grouping', async () => {
    const t = await shown(setup(tasks()));
    pick(t, 'Grouping', 'label');
    expect(groups(t)).toEqual([
      ['Bug 1', ['Crash']],
      ['No labels 2', ['Typo', 'Docs']],
    ]);
    pick(t, 'Grouping', 'priority');
    const empty = t.root.querySelector<HTMLInputElement>(
      '.task-display-check input',
    )!;
    empty.checked = false;
    empty.dispatchEvent(new Event('change'));
    expect(groups(t).map(([name]) => name)).toEqual(['Urgent 2', 'Low 1']);

    pick(t, 'Grouping', 'none');
    expect(groups(t)).toEqual([['All tasks 3', ['Crash', 'Typo', 'Docs']]]);
    // One plain list: no head to fold.
    expect(
      t.root.querySelector<HTMLElement>('.task-sections .task-group-head')!
        .hidden,
    ).toBe(true);
    expect(
      t.root.querySelector<HTMLElement>('.task-display-check')!.hidden,
    ).toBe(true);
  });

  it('orders each group, by updated too', async () => {
    const list = tasks().map((one, at) => ({
      ...one,
      priority: 'none' as const,
      updatedAt: `2026-12-0${at + 1}T00:00:00.000Z`,
    }));
    const t = await shown(setup(list));
    pick(t, 'Grouping', 'priority');
    pick(t, 'Ordering', 'updated');
    expect(groups(t).at(-1)).toEqual([
      'No priority 3',
      ['Docs', 'Typo', 'Crash'],
    ]);
  });
});

describe('folding groups', () => {
  it('folds a group from its head, skips it with J, and keeps it', async () => {
    const t = await shown(setup(tasks()));
    const fold = foldButton(t, 'Doing');
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    fold.click();
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(groups(t)).toEqual([
      ['To do 1', ['Crash']],
      ['Doing 1', []],
      ['Done 1', ['Docs']],
    ]);
    expect(t.stored.get(FOLDED_KEY)).toBe(
      JSON.stringify({ 'own:*|status': ['doing'] }),
    );

    // J steps from Crash straight to Docs.
    t.rowOf('Crash').querySelector<HTMLElement>('.task-key')!.focus();
    press('j');
    expect(document.activeElement).toBe(
      t.rowOf('Docs').querySelector('.task-key'),
    );

    // Another grouping folds on its own.
    pick(t, 'Grouping', 'priority');
    expect(foldButton(t, 'Low').getAttribute('aria-expanded')).toBe('true');
    pick(t, 'Grouping', 'status');

    const again = await shown(setup(tasks(), t.stored));
    expect(foldButton(again, 'Doing').getAttribute('aria-expanded')).toBe(
      'false',
    );
    foldButton(again, 'Doing').click();
    expect(groups(again)[1]).toEqual(['Doing 1', ['Typo']]);
  });

  it('folds and shows every group from Ctrl+K', async () => {
    const t = await shown(setup(tasks()));
    const run = (title: string) =>
      t.view
        .commands()
        .find((c) => c.title === title)!
        .run();
    run('Fold every group');
    expect(groups(t).every(([, rows]) => rows.length === 0)).toBe(true);
    run('Show every group');
    expect(groups(t)[0]).toEqual(['To do 1', ['Crash']]);
    run('Group tasks by Priority');
    expect(groups(t)[0]?.[0]).toBe('Urgent 2');
    run('Order tasks by Title');
    expect(groups(t)[0]).toEqual(['Urgent 2', ['Crash', 'Docs']]);
    run('Hide empty groups');
    expect(groups(t).map(([name]) => name)).toEqual(['Urgent 2', 'Low 1']);
  });
});

describe('dragging between groups', () => {
  it('sets the priority of the group a task is dropped on, with Undo', async () => {
    const t = await shown(setup(tasks()));
    pick(t, 'Grouping', 'priority');
    const key = t.rowOf('Typo').querySelector('.task-key')!;
    drag('dragstart', key);
    const high = section(t, 'High');
    const over = drag('dragover', high);
    expect(over.defaultPrevented).toBe(true);
    expect(high.classList.contains('drop-target')).toBe(true);
    drag('drop', high);
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.changeMany')).toMatchObject({
      params: { change: { field: 'priority', priority: 'high' } },
    });
    expect(groups(t)[1]).toEqual(['High 1', ['Typo']]);
    expect(high.classList.contains('drop-target')).toBe(false);
    expect(t.errors).toEqual([]);
  });

  it("gives a task's copy in a second label group keys of its own", async () => {
    const design: TaskLabel = {
      ...BUG,
      id: BUG.id.replace(/1$/, '2'),
      name: 'Design',
    };
    const t = setup([
      { ...task('Both', 'todo', 0), labels: [BUG.id, design.id] },
    ]);
    t.setLabels([BUG, design]);
    await t.view.show();
    pick(t, 'Grouping', 'label');
    const keys = [
      ...t.root.querySelectorAll<HTMLElement>('li.task .task-key'),
    ].map((key) => key.dataset.focusKey);
    const id = t.rowOf('Both').dataset.id!;
    expect(keys).toEqual([`${id}:open`, `${id}~${design.id}:open`]);
    // The copy keeps the keyboard through a redraw.
    const copy = t.root.querySelectorAll<HTMLElement>('li.task .task-key')[1]!;
    copy.focus();
    pick(t, 'Ordering', 'title');
    expect(document.activeElement?.getAttribute('data-focus-key')).toBe(
      `${id}~${design.id}:open`,
    );
  });

  it('swaps labels, and refuses a group that names no date', async () => {
    const t = await shown(setup(tasks()));
    pick(t, 'Grouping', 'label');
    drag('dragstart', t.rowOf('Crash').querySelector('.task-key')!);
    drag('drop', section(t, 'No labels'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { labels: [] },
    });

    pick(t, 'Grouping', 'due');
    drag('dragstart', t.rowOf('Docs').querySelector('.task-key')!);
    expect(drag('dragover', section(t, 'Overdue')).defaultPrevented).toBe(
      false,
    );
    // Within its own group, sorted by something other than status, nothing moves.
    expect(drag('dragover', section(t, 'No due date')).defaultPrevented).toBe(
      false,
    );
    drag('dragend', t.rowOf('Docs').querySelector('.task-key')!);
  });

  it('places a task within its status in manual order', async () => {
    const t = await shown(
      setup([task('A', 'todo', 0), task('B', 'todo', 1), task('C', 'todo', 2)]),
    );
    const todo = section(t, 'To do');
    [...todo.querySelectorAll<HTMLElement>('li.task')].forEach((li, i) => {
      li.getBoundingClientRect = () =>
        ({ top: i * 40, height: 40, bottom: i * 40 + 40 }) as DOMRect;
    });
    drag('dragstart', t.rowOf('C').querySelector('.task-key')!);
    drag('dragover', todo, 10);
    expect(todo.querySelector('li.drop-marker')).not.toBeNull();
    drag('drop', todo, 10);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'todo', index: 0 },
    });
    expect(t.rows('todo')).toEqual(['C', 'A', 'B']);
  });
});

describe("a group's +", () => {
  it('adds a task to a label group by setting the label', async () => {
    const t = await shown(setup(tasks()));
    pick(t, 'Grouping', 'label');
    section(t, 'Bug')
      .querySelector<HTMLButtonElement>('.task-group-add')!
      .click();
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    expect(document.activeElement).toBe(add);
    expect(add.placeholder).toBe('Add a task to Bug and press Enter');
    add.value = 'Flicker';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    await t.settle();
    expect(t.calls.slice(-2).map((c) => c.method)).toEqual([
      'tasks.create',
      'tasks.setFields',
    ]);
    expect(t.calls.at(-1)).toMatchObject({ params: { labels: [BUG.id] } });
    expect(groups(t)[0]).toEqual(['Bug 2', ['Crash', 'Flicker']]);
  });
});
