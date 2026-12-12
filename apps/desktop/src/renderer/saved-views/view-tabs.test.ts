// @vitest-environment happy-dom
import type { SavedView, SavedViewSettings, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { FILTERS_KEY } from '../tasks/task-fields.ts';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';
import { setup, task } from '../tasks/tasks-test-setup.ts';
import { SHOWN_VIEWS_KEY } from './view-settings.ts';

const GAME = '00000000-0000-4000-a000-000000000001';
const FIELD = '00000000-0000-4000-b000-000000000001';
const SPRINT = '00000000-0000-4000-c000-000000000001';

const urgent = (t: Task): Task => ({ ...t, priority: 'urgent' });

const BUGS: SavedViewSettings = {
  layout: 'board',
  filters: {
    priority: 'urgent',
    due: 'any',
    label: 'any',
    epic: 'any',
    sprint: 'any',
    field: 'any',
    sort: 'priority',
    group: 'none',
  },
  table: { order: ['key', 'title'], hidden: [] },
};

const WRITING: SavedViewSettings = {
  ...BUGS,
  layout: 'table',
  filters: { ...BUGS.filters, priority: 'any', sort: 'manual' },
  table: {
    order: ['title', 'key', 'status', `field:${FIELD}`],
    hidden: ['created'],
    sort: { column: 'title', direction: 'asc' },
  },
};

const view = (
  n: number,
  name: string,
  settings: SavedViewSettings,
  projectId: string | null = null,
): SavedView => ({
  id: `00000000-0000-4000-e000-00000000000${n}`,
  projectId,
  name,
  settings,
});

function tabs(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[role="tab"]')].map(
    (tab) =>
      `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? ' *' : ''}`,
  );
}

function tab(root: HTMLElement, name: string): HTMLButtonElement {
  return [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (button) => button.textContent.startsWith(name),
  )!;
}

function action(root: HTMLElement, text: string): HTMLButtonElement {
  return [
    ...root.querySelectorAll<HTMLButtonElement>('.saved-views button'),
  ].find((button) => button.textContent === text)!;
}

function typeName(root: HTMLElement, name: string): void {
  const field = root.querySelector<HTMLInputElement>('.saved-view-name input')!;
  field.value = name;
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
}

function setPriority(root: HTMLElement, value: string): void {
  const select = root.querySelector<Picker>(
    '[aria-label="Filter by priority"]',
  )!;
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

describe('saved views', () => {
  it('saves what shows as a named view and shows it as a tab', async () => {
    const t = setup([
      urgent(task('Crash', 'todo', 0)),
      task('Typo', 'todo', 1),
    ]);
    await t.view.show();
    expect(tabs(t.root)).toEqual(['All tasks *']);
    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    setPriority(t.root, 'urgent');

    action(t.root, 'Save view').click();
    const field = t.root.querySelector<HTMLInputElement>(
      '.saved-view-name input',
    )!;
    expect(document.activeElement).toBe(field);
    typeName(t.root, '  Bugs   this sprint ');
    await t.settle();

    expect(t.calls.find((c) => c.method === 'savedViews.create')).toEqual({
      method: 'savedViews.create',
      params: {
        projectId: null,
        name: 'Bugs this sprint',
        settings: {
          layout: 'board',
          filters: expect.objectContaining({ priority: 'urgent' }),
          table: expect.objectContaining({
            order: expect.any(Array),
            hidden: ['sprint', 'created', 'updated'],
            sorts: [],
          }),
        },
      },
    });
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs this sprint *']);
    expect(document.activeElement).toBe(tab(t.root, 'Bugs this sprint'));
    expect(t.root.querySelector<HTMLElement>('.saved-view-name')!.hidden).toBe(
      true,
    );
  });

  it('switches layout, filters, sort and columns with one click', async () => {
    const t = setup([
      urgent(task('Crash', 'todo', 0)),
      task('Typo', 'todo', 1),
    ]);
    t.setSavedViews([view(1, 'Bugs', BUGS), view(2, 'Writing', WRITING)]);
    await t.view.show();
    expect(tabs(t.root)).toEqual(['All tasks *', 'Bugs', 'Writing']);
    expect(t.root.dataset.layout).toBe('list');

    tab(t.root, 'Bugs').click();
    expect(t.root.dataset.layout).toBe('board');
    expect(t.cards('todo')).toEqual(['Crash']);
    expect(document.activeElement).toBe(tab(t.root, 'Bugs'));

    tab(t.root, 'Writing').click();
    expect(t.root.dataset.layout).toBe('table');
    // The sorted column says so, with an arrow after its name.
    const headings = [
      ...t.root.querySelectorAll<HTMLElement>(
        '.task-db-table thead th[data-column]',
      ),
    ].map(
      (th) =>
        `${th.textContent}${th.getAttribute('aria-sort') === 'ascending' ? '↑' : ''}`,
    );
    expect(headings.slice(0, 3)).toEqual(['Title↑', 'Key', 'Status']);
    expect(
      t.root.querySelectorAll('.task-db-table tbody tr[data-id]'),
    ).toHaveLength(2);

    // The keyboard moves between tabs too.
    tab(t.root, 'Writing').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    expect(tabs(t.root)).toEqual(['All tasks *', 'Bugs', 'Writing']);
    tab(t.root, 'All tasks').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs *', 'Writing']);
    expect(document.activeElement).toBe(tab(t.root, 'Bugs'));
    tab(t.root, 'Bugs').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true }),
    );
    expect(tabs(t.root)).toEqual(['All tasks *', 'Bugs', 'Writing']);
    expect(t.root.dataset.layout).toBe('list');
    // Showing saved views never wrote over the view's own settings.
    expect(t.stored.get(LAYOUT_KEY)).toBeUndefined();
  });

  it('names an edited tab by the text it shows', async () => {
    const t = setup([urgent(task('Crash', 'todo', 0))]);
    t.setSavedViews([view(1, 'Urgent bugs', BUGS)]);
    await t.view.show();
    const saved = () => tab(t.root, 'Urgent bugs');
    saved().click();
    expect(saved().hasAttribute('aria-label')).toBe(false);
    expect(saved().textContent).toBe('Urgent bugs');

    setPriority(t.root, 'any');
    // The name comes from the content: the visible name, a comma only screen
    // readers get, then the badge, so it reads "Urgent bugs, Edited".
    expect(saved().hasAttribute('aria-label')).toBe(false);
    expect(saved().getAttribute('aria-selected')).toBe('true');
    expect(
      [...saved().childNodes].map((node) =>
        node instanceof HTMLElement
          ? `${node.className}:${node.textContent}`
          : node.textContent,
      ),
    ).toEqual(['Urgent bugs', 'visually-hidden:,', 'saved-view-edited:Edited']);
  });

  it('keeps changes to a saved view apart until they are saved or reverted', async () => {
    const t = setup([
      urgent(task('Crash', 'todo', 0)),
      task('Typo', 'todo', 1),
    ]);
    t.setSavedViews([view(1, 'Bugs', BUGS)]);
    await t.view.show();
    tab(t.root, 'Bugs').click();
    setPriority(t.root, 'any');
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs,Edited *']);
    expect(t.cards('todo')).toEqual(['Crash', 'Typo']);
    expect(t.stored.get(FILTERS_KEY)).toBeUndefined();

    // Leaving and coming back keeps the changes.
    tab(t.root, 'All tasks').click();
    tab(t.root, 'Bugs').click();
    expect(t.cards('todo')).toEqual(['Crash', 'Typo']);

    action(t.root, 'Revert').click();
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs *']);
    expect(t.cards('todo')).toEqual(['Crash']);

    setPriority(t.root, 'any');
    action(t.root, 'Save changes').click();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'savedViews.update',
      params: {
        id: view(1, '', BUGS).id,
        settings: { filters: { priority: 'any' } },
      },
    });
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs *']);
  });

  it('renames and deletes the view shown', async () => {
    const t = setup([task('Typo', 'todo', 0)]);
    t.setSavedViews([view(1, 'Bugs', BUGS), view(2, 'Writing', WRITING)]);
    await t.view.show();
    tab(t.root, 'Bugs').click();

    action(t.root, 'Rename').click();
    const field = t.root.querySelector<HTMLInputElement>(
      '.saved-view-name input',
    )!;
    expect(field.value).toBe('Bugs');
    typeName(t.root, 'Writing');
    await t.settle();
    // The fake host refuses a name in use, as the real one does.
    expect(t.root.querySelector('.saved-view-problem')!.textContent).toBe(
      'There is already a view named Writing.',
    );
    expect(document.activeElement).toBe(field);
    typeName(t.root, 'Crashes');
    await t.settle();
    expect(tabs(t.root)).toEqual(['All tasks', 'Crashes *', 'Writing']);

    const remove = t.root.querySelector<HTMLButtonElement>(
      'button[aria-label="Delete Crashes"]',
    )!;
    remove.click();
    expect(t.savedViews()).toHaveLength(2);
    remove.click();
    await t.settle();
    expect(t.savedViews().map((v) => v.name)).toEqual(['Writing']);
    expect(tabs(t.root)).toEqual(['All tasks *', 'Writing']);
    expect(t.root.dataset.layout).toBe('list');
    expect(document.activeElement).toBe(tab(t.root, 'All tasks'));
  });

  it('closes the name field with Escape and refuses an empty name', async () => {
    const t = setup([task('Typo', 'todo', 0)]);
    await t.view.show();
    action(t.root, 'Save view').click();
    typeName(t.root, '   ');
    expect(t.root.querySelector('.saved-view-problem')!.textContent).toBe(
      'Give the view a name.',
    );
    expect(t.calls.some((c) => c.method === 'savedViews.create')).toBe(false);
    t.root
      .querySelector('.saved-view-name input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.root.querySelector<HTMLElement>('.saved-view-name')!.hidden).toBe(
      true,
    );
    expect(document.activeElement).toBe(action(t.root, 'Save view'));
  });

  it('keeps views per project and shows the one each project showed last', async () => {
    const game = view(1, 'Game bugs', BUGS, GAME);
    const t = setup([{ ...task('Crash', 'todo', 0), projectId: GAME }]);
    t.setSavedViews([game, view(2, 'Everything', WRITING)]);
    t.view.setProject(GAME);
    await t.view.show();
    expect(tabs(t.root)).toEqual(['All tasks *', 'Game bugs']);
    tab(t.root, 'Game bugs').click();

    t.view.setProject(undefined);
    expect(tabs(t.root)).toEqual(['All tasks *', 'Everything']);
    expect(t.root.dataset.layout).toBe('list');
    t.view.setProject(GAME);
    expect(tabs(t.root)).toEqual(['All tasks', 'Game bugs *']);
    expect(t.root.dataset.layout).toBe('board');
    expect(JSON.parse(t.stored.get(SHOWN_VIEWS_KEY)!)).toEqual({
      [GAME]: game.id,
    });

    // The next start shows it straight away.
    const again = setup([], new Map(t.stored));
    again.setSavedViews([game]);
    again.view.setProject(GAME);
    await again.view.show();
    expect(tabs(again.root)).toEqual(['All tasks', 'Game bugs *']);
    expect(again.root.dataset.layout).toBe('board');
  });

  it('keeps custom field and sprint choices in what it saves', async () => {
    const settings: SavedViewSettings = {
      ...WRITING,
      filters: {
        ...WRITING.filters,
        sprint: SPRINT,
        sort: `field:${FIELD}`,
      },
    };
    const t = setup([{ ...task('Typo', 'todo', 0), projectId: GAME }]);
    // A sprint after the current one, so the filter names it by id.
    t.setSprints([
      {
        id: '00000000-0000-4000-c000-000000000009',
        name: 'Sprint 6',
        startDate: '2026-11-23',
        endDate: '2026-12-06',
        closedAt: null,
      },
      {
        id: SPRINT,
        name: 'Sprint 7',
        startDate: '2026-12-07',
        endDate: '2026-12-20',
        closedAt: null,
      },
    ]);
    t.setFields([
      { id: FIELD, projectId: GAME, name: 'Engine', type: 'text', choices: [] },
    ]);
    t.setSavedViews([view(1, 'Writing', settings, GAME)]);
    t.view.setProject(GAME);
    await t.view.show();
    tab(t.root, 'Writing').click();
    action(t.root, 'Save view').click();
    typeName(t.root, 'Copy');
    await t.settle();
    const sent = t.calls.find((c) => c.method === 'savedViews.create')!
      .params as { settings: SavedViewSettings };
    expect(sent.settings.table.order).toContain(FIELD);
    expect(sent.settings.filters).toMatchObject({
      sprint: SPRINT,
      sort: `field:${FIELD}`,
    });
  });

  it('goes back to the own settings when another window deletes the view shown', async () => {
    const t = setup([task('Typo', 'todo', 0)]);
    t.setSavedViews([view(1, 'Bugs', BUGS)]);
    await t.view.show();
    tab(t.root, 'Bugs').click();
    t.setSavedViews([]);
    t.emit({ type: 'event', event: 'savedViews.changed', data: {} });
    await t.settle();
    expect(tabs(t.root)).toEqual(['All tasks *']);
    expect(t.root.dataset.layout).toBe('list');
    expect(t.root.querySelector('[role="status"]')!.textContent).toBe(
      'The saved view was deleted.',
    );
  });

  it('keeps what shows when another window saves into the view shown', async () => {
    const t = setup([
      urgent(task('Crash', 'todo', 0)),
      task('Typo', 'todo', 1),
    ]);
    t.setSavedViews([view(1, 'Bugs', BUGS)]);
    await t.view.show();
    tab(t.root, 'Bugs').click();
    t.setSavedViews([
      view(1, 'Bugs', {
        ...BUGS,
        layout: 'list',
        filters: { ...BUGS.filters, priority: 'any' },
      }),
    ]);
    t.emit({ type: 'event', event: 'savedViews.changed', data: {} });
    await t.settle();
    // Nothing moved under the user; Revert takes the new settings.
    expect(t.root.dataset.layout).toBe('board');
    expect(tabs(t.root)).toEqual(['All tasks', 'Bugs,Edited *']);
    action(t.root, 'Revert').click();
    expect(t.root.dataset.layout).toBe('list');
    expect(t.rows('todo')).toEqual(['Crash', 'Typo']);
  });

  it('asks for the views again when a change dropped a list on its way', async () => {
    const t = setup([task('Typo', 'todo', 0)]);
    await t.view.show();
    const call = t.api.call;
    let release: () => void = () => {};
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'savedViews.list') {
        await new Promise<void>((resolve) => (release = resolve));
      }
      return call(method, params);
    };
    // Another window saved a view; its list is still on its way.
    t.setSavedViews([view(1, 'Elsewhere', BUGS)]);
    t.emit({ type: 'event', event: 'savedViews.changed', data: {} });
    action(t.root, 'Save view').click();
    typeName(t.root, 'Mine');
    await t.settle();
    release();
    await t.settle();
    t.api.call = call;
    release();
    await t.settle();
    await t.settle();
    expect(tabs(t.root)).toEqual(['All tasks', 'Elsewhere', 'Mine *']);
  });
});
